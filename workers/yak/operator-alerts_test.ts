import { markOf } from '@yaks/mail/sent'
import { receive } from '@yaks/operator/operator-receive'
import { test } from '@yaks/testing'
import { assertEquals, assertMatch, assertStringIncludes } from '@std/assert'
import { parseHTML } from 'linkedom'
import type { Binding } from '@yaks/cloudflare-mail'
import type { Item } from '@yaks/model'
import type { Bundle, Comp } from '@yaks/graph'
import { line } from '@yaks/query'
import { preparedPlatform as platform } from './testing.ts'
import { directoryOf, stamp } from './directory.ts'
import { operatorModel } from '@yaks/operator/operator-in-memory'
import { hostedOperatorService, updating } from './testing.ts'
import { operatorContext } from './operator-lent.ts'
import { letterFor } from '@yaks/operator/operator-letters'
import { textSigned } from '@yaks/operator/operator-text-words'
import { notification, updatesOf } from '@yaks/operator/operator-updates'
import {
  notificationSend,
  pushed,
  receipted,
  updatesDismiss,
} from './operator-alerts.ts'
import { alertsRow, pushRow, routeFor } from '@yaks/notify/alerts'
import { consentEid } from '@yaks/phone'
import { rootAt } from '@yaks/operator/operator-root'
import { chatPage, operatorAnswer, operatorBody } from './operator-page.ts'
import { reachedApply } from './reached-writes.ts'
import { endpoints } from './endpoints.ts'
import { PER_SEGMENT } from '@yaks/billing/text-spend'
import {
  EXPO,
  RECEIPTS,
  subscriptionEid,
  targetEid,
  vapidKey,
} from '@yaks/push'
import { type PushTicket, RECEIPT } from '@yaks/push/delivery'
import { browser } from '@yaks/push/testing'
import { chatPath } from '@yaks/platform/routes'

let operatorService = await hostedOperatorService()

// A space's Operator tells its person something away from the page, the way
// they chose to be alerted (T-145056).
let p = platform('operator-alerts')
let { env } = p
let dir = directoryOf(env.STORE)
let person = crypto.randomUUID(), eid = crypto.randomUUID()
let owner = { 'x-yak-person': person, 'x-yak-role': 'owner' }
let ADDRESS = 'ana@bot.yak.sh', ANA = '+12695550142'
await dir.apply({
  entities: [
    { entity: { eid: person }, person: {}, email: { address: ADDRESS } },
    { entity: { eid }, space: { slug: 'ana', store: 'ana' } },
    {
      entity: { eid: crypto.randomUUID() },
      member: { person, space: eid, role: 'owner' },
    },
  ],
}, owner)
let space = (await dir.at(eid))!
let held = { person, role: 'owner' as const, space: eid }

let letters: Parameters<Binding['send']>[0][] = []
env.MAIL = {
  send: (letter) => {
    letters.push(letter)
    return Promise.resolve({ messageId: `sent-${letters.length}` })
  },
} satisfies Binding
// Telnyx at its HTTP boundary, every text posted to it kept.
let texted: { to: string; text: string }[] = []
let telnyx = endpoints(globalThis).open(async (req) => {
  let path = new URL(req.url).pathname
  if (path == '/messaging_profiles') {
    return Response.json({ data: [{ id: 'profile-1' }] })
  }
  if (path.endsWith('/phone_numbers')) {
    return Response.json({ data: [{ phone_number: '+18885550100' }] })
  }
  let { to, text } = await req.json()
  texted.push({ to, text })
  return Response.json({ data: { id: `msg-${texted.length}` } })
})
Object.assign(env, {
  PHONE_SENDER: { via: 'telnyx' },
  TELNYX_API: telnyx.url,
  TELNYX_API_KEY: 'a-key',
})

let service = operatorService(
  env,
  held,
  operatorModel((req) =>
    Promise.resolve({
      id: crypto.randomUUID(),
      model: req.model,
      items: [{
        kind: 'assistant',
        text: 'Your weekly report is ready.',
      }] as Item[],
      cost: 0.001,
    })
  ),
)
env.BUILDER = service.binding
let { store } = service
let ctx = await operatorContext(env, held, space, () => dir)
let notify = notificationSend(ctx, space, store)
// As its writer sends one: shown what they were sent, it calls again with the
// history's seen mark.
let notified = async (args: Record<string, unknown>) => {
  let first = await notify.run(args)
  let seen = markOf(first)
  return JSON.parse(String(seen ? await notify.run({ ...args, seen }) : first))
}
let told = async (text: string, about?: string, subject?: string) => {
  let args = {
    text,
    ...about ? { about } : {},
    ...subject ? { subject } : {},
  }
  let said = await notified(args) as {
    notification: string
    reaches: string
  }
  await service.drain()
  let [row, letter] = await store.g.get([
    said.notification,
    letterFor(said.notification),
  ])
  return { ...said, row, letter }
}
let page = async (view: string, fields: Record<string, string> | object) => {
  let body: BodyInit = JSON.stringify(fields)
  if (view != 'push' && !Array.isArray(fields)) {
    body = new FormData()
    for (let [k, v] of Object.entries(fields)) body.set(k, String(v))
  }
  let response = (await operatorAnswer(
    new Request(`https://yaks.app/manage/ana/operator?${view}=1`, {
      method: 'POST',
      body,
    }),
    env,
    space,
    held,
  ))!
  return { status: response.status, said: await response.json() }
}
let take = <T>(list: T[]) => list.splice(0)

// Not chosen, with only an address: by email.
let byMail = await told(
  'Open it from your Updates.',
  undefined,
  'Notes: the build finished',
)
let mailed = take(letters)
// What everyone in the space is told, and what a person writes, stay in
// Updates.
await store.g.apply([
  notification({ to: eid, words: 'Ana changed Notes.', by: person }),
  notification({ to: eid, words: 'Fixed a break.', by: eid }),
  notification({ to: person, words: 'From Bo.', by: crypto.randomUUID() }),
], { trusted: true })
await service.drain()
let unsent = [take(letters), take(texted)]
test('an alert to a person who chose nothing and has an address is an email from the Operator', () => {
  assertEquals(byMail.reaches, 'email')
  assertEquals(mailed.length, 1)
  let [letter] = mailed
  assertEquals(letter.to, ADDRESS)
  assertEquals(letter.subject, 'Notes: the build finished')
  assertStringIncludes(String(letter.text), 'Open it from your Updates.')
  assertStringIncludes(String(letter.text), '/ana/updates')
  // The letter is a row of its own, carrying the notification, and keeps
  // what became of it; the notification is no letter.
  let envelope = byMail.letter!.mail as Comp
  assertEquals(envelope.from, 'ana@yaks.app')
  assertEquals(envelope.to, ADDRESS)
  assertEquals(envelope.target, byMail.notification)
  assertEquals(envelope.message_id, 'sent-1')
  assertEquals(
    typeof (byMail.letter!.delivered as { at: string }).at,
    'string',
  )
  assertEquals([byMail.row.mail, byMail.row.delivered], [undefined, undefined])
})
test('what everyone in a space is told, or a person wrote, is sent to nobody', () => {
  assertEquals(unsent, [[], []])
})

test('a space-wide Update appears in the inbox without owing a personal alert', async () => {
  let words = 'A collaborator deployed Notes.'
  let note = notification({ to: eid, words, by: crypto.randomUUID() }, eid)
  await store.g.apply([note], { trusted: true })
  let owed = await store.g.read(
    line`.effect.handler=operator_alert .effect.target=${note.entity.eid}`,
  )
  assertEquals(owed, [])
  let { updates } = await updatesOf(store, person, eid)
  assertEquals(
    updates.find((update) => update.eid == note.entity.eid)?.words,
    words,
  )
})

// What the Operator asks them, a question or an approval, is alerted too,
// opening at itself in their Updates where it is answered; an answered one
// is sent to nobody.
let asking = (question: string, more: Bundle = { entity: { eid: '' } }) => ({
  ...more,
  entity: { eid: crypto.randomUUID() },
  task: {},
  doc: { title: question },
  decision: {
    question,
    choices: [
      { label: 'Approve', description: 'Do it now.' },
      { label: 'Decline', description: "Don't do it." },
    ],
  },
  filed: { assignee: person, project: eid },
  $actor: { by: eid },
})
let question = asking('Email bo@x.com?')
await store.g.apply([
  question,
  asking('Answered already?', {
    entity: { eid: '' },
    decided: { choice: 'Approve' },
  }),
], { trusted: true })
await service.drain()
let asked = take(letters)
// Answered, so it waits on them no more for the counts below.
await store.g.apply([{
  entity: question.entity,
  decided: { choice: 'Decline' },
  $actor: { by: person },
}], { trusted: true })
await service.drain()
take(letters)
test('what the Operator asks a person is alerted, opening at it in their Updates', () => {
  assertEquals(asked.map((l) => l.subject), ['Email bo@x.com?'])
  assertStringIncludes(
    String(asked[0].text),
    `Answer it in your Updates: https://yaks.app/ana/updates#u-${question.entity.eid}`,
  )
})

// Once they agree to texts, an alert is a text, paid from the space's budget.
// They prove the number with the code texted to it, as the settings page's
// Save bar writes it through its door (reached-writes.ts).
let agree = (code = '') =>
  reachedApply(
    [{
      entity: { eid: crypto.randomUUID() },
      agreeTexts: { space: eid, number: ANA, agreed: true, code },
    }],
    env,
    dir,
    held,
    person,
  )
// Saving a number first texts a code, which the page says.
assertStringIncludes(
  await agree().then(() => '', (e: Error) => e.message),
  'We texted a six-digit code.',
)
let code = take(texted).at(-1)!.text.match(/\d{6}/)![0]
await agree(code)
take(texted)
let before = (await dir.at(eid))!.meter?.texts ?? 0
let byText = await told(
  'Open it from your Updates.',
  undefined,
  'Report ready',
)
let textedAlert = take(texted)
let spent = (await dir.at(eid))!.meter!.texts! - before
let several = 'The alert is off, since nothing caps visits now. '.repeat(8)
  .trim()
await told(several)
let textedWhole = take(texted)
test('a text says all of an alert of several sentences', () => {
  assertStringIncludes(textedWhole[0].text, several)
})
test('an alert to a person who agreed to texts is a text to their number, signed and paid for', () => {
  assertEquals(byText.reaches, 'text')
  assertEquals(textedAlert, [{
    to: ANA,
    text: `Report ready\n\nOpen it from your Updates.\n\n${textSigned(space)}`,
  }])
  assertEquals(Number(spent.toFixed(6)), PER_SEGMENT)
})

// Their choice wins: email, or Updates alone; nothing else is a choice.
let wrong = await page('alerts', { channel: 'pigeon' })
let chose = await page('alerts', { channel: 'email' })
let html = await operatorBody(env, space, held)
await told('Chose email.')
let afterEmail = [take(letters).map((l) => l.to), take(texted)]
await page('alerts', { channel: 'updates' })
let quiet = await told('Chose Updates.')
let afterUpdates = [take(letters), take(texted)]
test('a person chooses how they are alerted on the Operator page', () => {
  assertEquals(wrong.status, 400)
  assertEquals(chose.said, { channel: 'email' })
  assertEquals(
    parseHTML(html).document.querySelector('input[name=channel][checked]')
      ?.getAttribute('value'),
    'email',
  )
  assertEquals(afterEmail, [[ADDRESS], []])
  assertEquals(quiet.reaches, 'updates')
  assertEquals(afterUpdates, [[], []])
  assertEquals(quiet.row.delivered, undefined)
})

// A wake-up's last words stay in its chat: only what it sends with
// notification_send reaches them.
await page('alerts', { channel: 'text' })
await receive(
  store,
  { space: eid, person, channel: 'wake' },
  'Tell me when the weekly report is ready.',
)
await service.drain()
let woke = take(texted)
test("a wake-up's own words reach nobody", () => {
  assertEquals(woke, [])
})

// A browser notification, on each browser the person allowed (T-147488):
// two browsers at a push service in this process, each opening what it is
// handed with its own keys.
let pushes: Record<string, number> = {}
env.MAIL_VIA = 'binding'
let heard: { at: string; request: Request }[] = [], refused: string[] = []
let receivePush = (req: Request) => {
  let at = new URL(req.url).pathname, status = pushes[at] ?? 201
  if (status == 201) heard.push({ at, request: req })
  else refused.push(at)
  return new Response(null, { status })
}
let pushService = endpoints(globalThis).open(receivePush)
let applePush = endpoints(globalThis).open(receivePush, 'push.apple.com')
let [laptop, phone] = await Promise.all([
  browser(`${pushService.url}/laptop`),
  browser(`${applePush.url}/phone`),
])
await updating(store, held, { seen: true })
await service.drain()
let chatted = async () => await (await chatPage(env, space, held, 'new')).text()
let offerless = await operatorBody(env, space, held)
let chatOfferless = await chatted()
env.PUSH_VAPID_KEY = JSON.stringify(await vapidKey())
let offered = await operatorBody(env, space, held)
let chatOffered = await chatted()
let notAllowed = await page('push', { endpoint: 'http://push.invalid' })
let allowed = [
  await page('push', laptop.subscription),
  await page('push', phone.subscription),
  await page('push', phone.subscription),
]
await page('alerts', { channel: 'push' })
let chosePush = await operatorBody(env, space, held)
let chatOn = await chatted()
// Not now, said to the offer, is kept on the person and keeps their choice.
let declined = await page('alerts', { declined: '1' })
let chatDeclined = await chatted()
let choiceKept = await dir.alerts(person)
// What was written before a browser was allowed is not pushed to it.
let owed = await routeFor(dir, person, '2000-01-01T00:00:00.000Z')
let since = await routeFor(dir, person, new Date().toISOString())
let opened = async () =>
  Object.fromEntries(
    await Promise.all(
      take(heard).map(async ({ at, request }) => {
        let tab = at.endsWith('laptop') ? laptop : phone
        return [at.slice(1), JSON.parse((await tab.opened(request)).payload)]
      }),
    ),
  )
let about = crypto.randomUUID()
let byPush = await told('Your report is ready.\nIt has three charts.', about)
let onBoth = await opened()
// Read in the app, it is taken away from every browser, and a device still
// showing it hears it was handled.
await told('Your second report is ready.')
let third = await told('Your third report is ready.')
let thirdPush = (await opened()).phone
let unhandled = await page('handled', [byPush.notification])
await updating(store, held, { open: byPush.notification })
await service.drain()
let closedOnBoth = await opened()
let handled = await page('handled', [byPush.notification, eid])
await updating(store, held, { seen: true })
await service.drain()
let urgency = heard.filter(({ at }) => at == '/phone')
  .map(({ request }) => request.headers.get('urgency'))
let allHandled = await opened()
await page('alerts', { channel: 'text' })
let byTextWithSafari = await told('Reach me by text.')
await updating(store, held, { open: byTextWithSafari.notification })
await service.drain()
let afterText = await opened()
take(texted)
await page('alerts', { channel: 'push' })
pushes['/laptop'] = 530
let partial = await told('One push service is down.')
let partialPush = await opened()
let partialRefused = take(refused)
pushes['/phone'] = 530
let outage = await told('Both push services are down.')
let outageText = take(texted)
let outageRefused = take(refused)
pushes['/phone'] = 201
pushes['/laptop'] = 410
let owedBeforeGone = take(letters)
let afterGone = await told('The laptop is gone.')
let onPhone = await opened()
let goneOnce = take(refused)
let left = await dir.pushes(person)
let lostLaptop = (await dir.pushLosses(person))[0]
let laptopLossNotice = take(letters)
await pushed(env, dir, [laptop.subscription], '{}', { person, space })
let repeatedLossNotices = take(letters)
let lossWriteFailed = await pushed(
  env,
  { ...dir, apply: () => Promise.reject(new Error('directory write failed')) },
  [laptop.subscription],
  '{}',
  { person, space },
)
take(refused)
let root = await rootAt(store, eid, person)
let replyLine = crypto.randomUUID()
await store.g.apply([{
  entity: { eid: replyLine },
  entry: { session: root },
  content: { body: 'Did the report go out?' },
}])
let [repliedTo] = await store.g.get([replyLine])
await store.g.apply([
  notification({
    to: person,
    words: 'Yes, it went out.',
    by: eid,
    replies: replyLine,
  }),
], { trusted: true })
await service.drain()
let replyPush = (await opened()).phone
pushes['/phone'] = 404
take(texted)
let fellBack = await told('Every browser is gone.')
let fallen = [take(heard), take(refused), take(texted).map((t) => t.to)]
let phoneLossNotice = take(letters)
let modernPhone = await browser(`${applePush.url}/declarative`)
await page('push', { ...modernPhone.subscription, declarative: true })
let modern = await told('You can open this Update from your phone.')
let [modernPush] = take(heard)
let declarative = JSON.parse(
  (await modernPhone.opened(modernPush.request)).payload,
)
await dir.apply({
  entities: [{
    entity: { eid: subscriptionEid(modernPhone.subscription.endpoint) },
    $delete: true,
  }],
})
let phoneOnly = crypto.randomUUID()
let phoneOnlyNumber = '+12695550143'
let phoneOnlyBrowser = await browser(`${applePush.url}/phone-only`)
await dir.apply({
  entities: [
    {
      entity: { eid: phoneOnly },
      person: {},
      phone: { number: phoneOnlyNumber },
    },
    {
      entity: { eid: consentEid(phoneOnly) },
      sms_consent: {
        person: phoneOnly,
        consent: 'Text me alerts.',
        at: new Date().toISOString(),
      },
    },
    alertsRow(phoneOnly, 'push'),
    pushRow(phoneOnly, phoneOnlyBrowser.subscription),
  ],
})
pushes['/phone-only'] = 410
await pushed(env, dir, [phoneOnlyBrowser.subscription], '{}', {
  person: phoneOnly,
  space,
})
// The loss is texted by the effect its write leaves.
await p.settled()
let lossTexts = take(texted)
await pushService.stop()
await applePush.stop()
test('a person allows browser notifications on the Operator page, one subscription per browser', () => {
  assertEquals(offerless.includes('value="push"'), false)
  assertStringIncludes(offered, 'value="push"')
  assertStringIncludes(offered, 'data-push-connect')
  assertEquals(notAllowed.status, 400)
  assertEquals(allowed.map((a) => a.said), [{ browsers: 1 }, { browsers: 2 }, {
    browsers: 2,
  }])
  assertEquals(
    parseHTML(chosePush).document.querySelector('input[name=channel][checked]')
      ?.getAttribute('value'),
    'push',
  )
  assertStringIncludes(chosePush, 'on the 2 browsers you allowed')
})
test('a notification for a reply in the main conversation opens its canonical page at that line', () => {
  let at = new URL(replyPush.url)
  assertEquals(at.pathname, chatPath('ana'))
  assertEquals(
    at.searchParams.get('from'),
    String(Number((repliedTo.entry as Comp).seq) - 1),
  )
  assertEquals(at.hash, `#row-${replyLine}`)
})
test('the conversation offers alerts on this device in one press, once yaks.app can push', () => {
  assertEquals(/<div[^>]*data-alerts-offer/.test(chatOfferless), false)
  assertStringIncludes(chatOffered, 'data-alerts-offer')
  assertStringIncludes(chatOffered, 'data-at="/manage/ana/operator"')
  assertStringIncludes(chatOffered, '_alerts')
  assertStringIncludes(chatOffered, 'tap Share, then Add to Home Screen')
  assertEquals(chatOffered.includes('data-on'), false)
  assertStringIncludes(chatOn, 'data-on')
  assertMatch(chatOn, /data-badge="0"/)
})
test('Not now puts the offer away for good, pointing at the Alerts setting', () => {
  assertStringIncludes(chatOffered, 'data-not-now')
  assertStringIncludes(chatOffered, 'href="/manage/ana/operator#alerts"')
  assertMatch(declined.said.declined, /^\d{4}-/)
  assertEquals(/data-shows="(offer|install)"/.test(chatDeclined), false)
  assertMatch(chatDeclined, /data-alerts-offer[^>]*data-badge="0"/)
  assertEquals(choiceKept, 'push')
})
test('a browser allowed after an alert was written is not told it', () => {
  assertEquals(owed?.by, 'text')
  assertEquals(since?.by == 'push' && since.to.length, 2)
})
test('an alert to a person who chose push is a notification on each browser they allowed', () => {
  assertEquals(byPush.reaches, 'push')
  assertEquals(Object.keys(onBoth).sort(), ['laptop', 'phone'])
  let shown = onBoth.phone
  // What happened and its words, opening their Updates at what it is
  // about, wearing yaks.app's icon for a space with no logo, and how many
  // things need them for the installed icon.
  assertEquals([shown.title, shown.body], [
    `${space.operator} sent a note`,
    'Your report is ready.\nIt has three charts.',
  ])
  assertEquals(new URL(shown.icon).pathname, '/icon-192.png')
  assertEquals(new URL(shown.badge).pathname, '/badge-96.png')
  assertEquals(new URL(shown.url).pathname, '/ana/updates')
  assertEquals(new URL(shown.url).hash, `#ask-${about}`)
  assertEquals(shown.tag, byPush.notification)
  assertEquals(new URL(shown.check).search, '?handled=1')
  assertEquals(onBoth.laptop.check, undefined)
  assertEquals(shown.count, 0)
  assertEquals(typeof (byPush.row.delivered as { at: string }).at, 'string')
})
test('reading an Update silently dismisses it on desktop and shows what is still waiting on Safari', () => {
  let closing = { close: [byPush.notification], count: 0 }
  assertEquals(closedOnBoth.laptop, closing)
  let { web_push, mutable, notification } = closedOnBoth.phone
  assertEquals([web_push, mutable], [8030, true])
  assertEquals([notification.title, notification.body, notification.tag], [
    thirdPush.title,
    thirdPush.body,
    third.notification,
  ])
  assertEquals(notification.navigate, thirdPush.url)
  assertEquals([notification.data.handled, notification.data.empty], [
    byPush.notification,
    false,
  ])
  assertEquals([unhandled.said, handled.said], [{ handled: [] }, {
    handled: [byPush.notification],
  }])
})
test('after the last Updates are read, Safari receives a visible dismissal without urgent delivery', () => {
  let { title, data, navigate, silent, renotify } =
    allHandled.phone.notification
  assertEquals([title, data.empty, data.count], ['1 dismissed', true, 0])
  assertEquals([silent, renotify], [true, false])
  assertEquals(new URL(navigate).pathname, '/ana/updates')
  assertEquals(urgency, [null, null])
  assertEquals(afterText.phone, undefined)
})
test('a browser that took back its subscription is dropped, and the rest still hear', () => {
  assertEquals([goneOnce, Object.keys(onPhone)], [['/laptop'], ['phone']])
  assertEquals(left.map(targetEid), [targetEid(phone.subscription)])
  assertEquals(typeof (afterGone.row.delivered as { at: string }).at, 'string')
})
test('a permanent push loss leaves its status and one recovery email even when another device takes the Update', () => {
  assertEquals(owedBeforeGone, [])
  assertEquals(
    lostLaptop.browser,
    subscriptionEid(laptop.subscription.endpoint),
  )
  assertEquals(lostLaptop.status, 410)
  assertEquals(repeatedLossNotices, [])
  assertEquals(laptopLossNotice.map((letter) => letter.to), [ADDRESS])
  assertStringIncludes(
    String(laptopLossNotice[0].text),
    '/manage/ana/operator#alerts',
  )
  assertEquals(
    String(laptopLossNotice[0].text).includes(laptop.subscription.endpoint),
    false,
  )
})
test('one refused push still reaches other browsers, and all refused pushes fall back to text', () => {
  assertEquals([Object.keys(partialPush), partialRefused], [['phone'], [
    '/laptop',
  ]])
  assertEquals(!!partial.row.delivered, true)
  assertEquals(outageRefused.sort(), ['/laptop', '/phone'])
  // Ana's first text, the report alert, was signed; this later one is not.
  assertEquals(outageText, [{ to: ANA, text: 'Both push services are down.' }])
  assertEquals([!!outage.row.delivered, outage.row.bounced], [true, undefined])
})
test('an outage recording a push loss still lets the Update fall back', () => {
  assertEquals(lossWriteFailed, false)
})
test('when every browser allowed is gone, the alert goes the next way, as for a stopped number', async () => {
  assertEquals(fallen, [[], ['/phone'], [ANA]])
  assertEquals(await dir.pushes(person), [])
  assertEquals(typeof (fellBack.row.delivered as { at: string }).at, 'string')
  let loss = (await dir.pushLosses(person)).find((row) =>
    row.browser == subscriptionEid(phone.subscription.endpoint)
  )
  assertEquals(loss?.status, 404)
  assertEquals(phoneLossNotice.map((letter) => letter.to), [ADDRESS])
  assertEquals(await dir.alerts(person), 'push')
})
test('push loss is texted to a consenting person with no email address', () => {
  assertEquals(lossTexts.map((text) => text.to), [phoneOnlyNumber])
  assertStringIncludes(lossTexts[0].text, '/manage/ana/operator#alerts')
})
test('an Apple browser that supports declarative push receives a visible notification payload', () => {
  assertEquals(declarative.web_push, 8030)
  assertEquals(declarative.notification.tag, modern.notification)
  assertEquals(
    declarative.notification.body,
    'You can open this Update from your phone.',
  )
  assertEquals(
    new URL(declarative.notification.navigate).pathname,
    chatPath('ana'),
  )
  assertEquals(
    new URL(declarative.notification.data.check).search,
    '?handled=1',
  )
})

// A spent budget sends nothing and says why on the notification.
let budgetOf = (dollars: number | null) =>
  stamp(env, {
    entities: [{
      entity: { eid },
      budget: dollars == null ? null : { dollars },
      starter: dollars == null ? null : { dollars },
    }],
  })
await budgetOf(0)
let unpaid = await told('Over budget.')
let unpaidTexts = take(texted)
await budgetOf(null)
await telnyx.stop()
test('an alert the space cannot pay for is bounced with the reason, and nothing is sent', () => {
  assertEquals(unpaidTexts, [])
  assertStringIncludes(
    String(
      (unpaid.row.bounced as Bundle['bounced'] & { reason: string })
        .reason,
    ),
    'texts go again',
  )
})

// On Discord and away from yaks.app (whereabouts.ts `reachBy`), an alert is
// a message there when their account is reached, else goes their usual way.
test('someone on Discord alone is written to there, else reached the usual way', async () => {
  let direct = { via: 'discord', connection: 'c', account: 'ann' }
  let usual = await routeFor(dir, person)
  assertEquals(
    await routeFor(dir, person, undefined, undefined, 'discord', direct),
    { by: 'discord', to: direct },
  )
  assertEquals(
    await routeFor(dir, person, undefined, undefined, 'discord'),
    usual,
  )
  assertEquals(
    await routeFor(dir, person, undefined, 'discord', 'discord', direct),
    usual,
  )
})

// A phone app the person allowed (the iOS shell, native/push.ts) is pushed
// through Expo, beside their browsers, and dropped once Expo, or the receipt
// of a message it took, says the phone no longer has it. Every other push
// service here takes what it is sent.
test('a phone app is pushed what the Operator tells them, and its loss is told', async () => {
  let token = 'ExponentPushToken[ana-phone]'
  let expo: Record<string, unknown>[] = []
  let ticket: object = { status: 'ok', id: 'r1' }
  let was = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    let request = new Request(input, init)
    if (request.url != EXPO) return new Response(null, { status: 201 })
    expo.push(await request.json())
    return Response.json({ data: ticket })
  }
  try {
    assertEquals((await page('push', { token: 'not a token' })).status, 400)
    await page('push', { token, app: 'yaks-app 1.0.0' })
    await page('push', { token, app: 'yaks-app 1.0.0' })
    await page('alerts', { channel: 'push' })
    let phones = async () =>
      (await dir.pushes(person)).filter((t) => 'token' in t)
    assertEquals((await phones()).length, 1)
    let sent = await told('Shep finished the build.', undefined, 'Build')
    assertEquals(sent.reaches, 'push')
    let [message] = expo.splice(0)
    assertEquals(message.to, token)
    assertEquals(message.title, 'Build')
    assertStringIncludes(String(message.body), 'Shep finished the build.')
    assertStringIncludes(String((message.data as { url: string }).url), '/ana')
    take(letters)
    // Expo took it, and Apple's answer is in its receipt, read a little on.
    let [kept] = await dir.read(line`.push_ticket.person=${person}`)
    let taken = kept.push_ticket as PushTicket
    assertEquals([taken.token, taken.id, taken.sender], [token, 'r1', eid])
    let receipt: object | undefined
    let asked: unknown[] = []
    let expoReceipts = async (request: Request) => {
      assertEquals(request.url, RECEIPTS)
      asked.push(await request.json())
      return Response.json({ data: receipt ? { r1: receipt } : {} })
    }
    let read = (after: number) =>
      receipted(env, dir, taken, Date.parse(taken.at) + after, expoReceipts)
    assertEquals(await read(RECEIPT - 1000), 1000)
    assertEquals([await read(RECEIPT), asked], [RECEIPT, [{ ids: ['r1'] }]])
    receipt = { status: 'ok' }
    assertEquals([await read(RECEIPT), (await phones()).length], [undefined, 1])
    receipt = { status: 'error', details: { error: 'DeviceNotRegistered' } }
    assertEquals(await read(RECEIPT), undefined)
    assertEquals(await phones(), [])
    assertEquals(
      take(letters).map((l) => l.subject),
      ['Notifications stopped on one phone'],
    )
    await page('push', { token, app: 'yaks-app 1.0.0' })
    ticket = { status: 'error', details: { error: 'DeviceNotRegistered' } }
    await told('The phone is gone.')
    assertEquals(await phones(), [])
    assertEquals(
      take(letters).map((l) => l.subject),
      ['Notifications stopped on one phone'],
    )
  } finally {
    globalThis.fetch = was
  }
})

let keyed = async (key: string, text: string) =>
  await notified({ text, subject: 'Feedback', key }) as {
    notification: string
    reaches: string
    already?: true
  }
let firstKeyed = await keyed('feedback-1', 'New feedback.')
let againKeyed = await keyed('feedback-1', 'New feedback.')
let otherKeyed = await keyed('feedback-2', 'More feedback.')
test('a notice with a key already sent is the same notification, not sent again', () => {
  assertEquals(firstKeyed.already, undefined)
  assertEquals(againKeyed.already, true)
  assertEquals(againKeyed.notification, firstKeyed.notification)
  assertEquals(otherKeyed.already, undefined)
  assertEquals(otherKeyed.notification == firstKeyed.notification, false)
})

test('the Operator dismisses an Update it told them, which stays in their archive, and leaves a question', async () => {
  let { notification: told } = await notified({
    subject: 'Tidy',
    text: 'An old notice.',
  }) as { notification: string }
  let asked = crypto.randomUUID(), missing = crypto.randomUUID()
  await store.g.apply([{
    entity: { eid: asked },
    task: {},
    filed: { assignee: person },
    decision: {
      question: 'Keep the old theme?',
      choices: [{ label: 'Yes' }, { label: 'No' }],
    },
    doc: { title: 'Theme' },
  }], { trusted: true })
  let answer = JSON.parse(
    String(
      await updatesDismiss(ctx, space, store).run({
        updates: [told, asked, missing],
      }),
    ),
  )
  assertEquals(answer, {
    dismissed: [told],
    left: [
      { update: asked, why: 'It waits on their answer.' },
      { update: missing, why: 'It is not in their Updates.' },
    ],
  })
  let has = (r: { updates: { eid: string }[] }, eid: string) =>
    r.updates.some((u) => u.eid == eid)
  let inbox = await updatesOf(store, person, eid)
  assertEquals([has(inbox, told), has(inbox, asked)], [false, true])
  assertEquals(
    has(await updatesOf(store, person, eid, 50, { archived: true }), told),
    true,
  )
})

// Someone who only opens one app talks with the Operator beside it, and the
// space's chat and Updates don't open for them.
let [viewer, hall] = [crypto.randomUUID(), crypto.randomUUID()]
await dir.apply({
  entities: [
    {
      entity: { eid: viewer },
      person: {},
      email: { address: 'vi@bot.yak.sh' },
    },
    {
      entity: { eid: hall },
      app: { slug: 'hall', version: 1, space: eid, access: 'private' },
      doc: { title: 'Hall' },
    },
    {
      entity: { eid: crypto.randomUUID() },
      grant: { app: hall, person: viewer, access: 'viewer' },
    },
  ],
}, owner)
take(letters)
await notificationSend(
  { ...ctx, person: viewer, contentApp: hall },
  space,
  store,
).run({ text: 'Your room is booked.' })
await service.drain()
let toViewer = take(letters)
test('a notice from an app’s chat links someone who only opens that app to it', () => {
  assertEquals(toViewer.map((l) => l.to), ['vi@bot.yak.sh'])
  assertStringIncludes(String(toViewer[0].text), 'open Hall: ')
  assertStringIncludes(String(toViewer[0].text), '/hall/')
  assertEquals(String(toViewer[0].text).includes('/ana/updates'), false)
})
