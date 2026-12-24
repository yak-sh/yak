// What becomes of a draft as it is sent, refused, or typed in another tab.

import { test, until } from '@yaks/testing'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { parseHTML } from 'linkedom'
import { chatPage } from './operator-page.ts'
import { operatorPages } from './operator-draft-probe.ts'

let { who, p, space, base, serve, storage, load, net, stored, begun } =
  await operatorPages('operator-draft-send')
let park = await begun('Book the park pavilion for June')

test('words sent show at once; those the door does not take come off and are back in the box, and it says so', async () => {
  let page = await load(storage(), false, park)
  await page.heard()
  let said = () =>
    [...page.document.querySelectorAll('.Transcript_Bubble')]
      .filter((b) => b.textContent == 'Ask for the pavilion keys').length
  page.type('Ask for the pavilion keys')
  let error = () =>
    page.document.querySelector('#ask [role=alert]')!.textContent
  let reported: string[] = []
  let report = globalThis.reportError
  globalThis.reportError = (error) => void reported.push(String(error))
  net.refused = true
  try {
    page.send()
    assertEquals(said(), 1)
    await until(() => error().includes('Your draft is kept.'))
  } finally {
    net.refused = false
    globalThis.reportError = report
  }
  assert(reported.some((error) => error.includes('Sending a message failed')))
  assertEquals([said(), page.say.value], [0, 'Ask for the pavilion keys'])
  assertStringIncludes(error(), 'The message could not be sent.')
  page.leave()
})

test('sending before the draft save lands spends the words in every tab', async () => {
  let stash = storage()
  let here = await load(stash, false, park)
  let there = await load(storage(), false, park)
  await Promise.all([here.heard(), there.heard()])
  try {
    let delayed: NonNullable<typeof net.delayDraft> = net.delayDraft = {
      release: Promise.withResolvers<void>(),
    }
    here.type('Ask about the park entrance')
    await until(() => delayed.started, { label: 'an in-flight autosave' })
    here.type('Ask about the park entrance and parking')
    here.enter()
    let sent = await until(() => delayed.sent, {
      label: 'the message receipt',
    })
    assertEquals(sent.status, 200)
    await until(() => !here.status().includes('Sending'))
    delayed.release.resolve()
    let landed = await until(() => delayed.landed, {
      label: 'the late autosave receipt',
    })
    assertEquals(landed.status, 200)
    let reloaded = await load(stash, false, park)
    await reloaded.heard()
    assertEquals(
      [
        await stored('operator:' + park),
        here.say.value,
        there.say.value,
        reloaded.say.value,
      ],
      ['', '', '', ''],
      here.status(),
    )
    let { request } = await sent.json() as { request: string }
    let query = new URLSearchParams({ q: `.entity.eid=${request}&*` })
    let [row] = await (await serve(`${base}/query?${query}`)).json()
    assertEquals(row?.doc.body, 'Ask about the park entrance and parking')
    reloaded.leave()
  } finally {
    net.delayDraft?.release.resolve()
    net.delayDraft = undefined
    here.leave()
    there.leave()
  }
})

test('words typed on one page show on the person’s other open page as its socket brings them', async () => {
  let here = await load(storage(), false, park),
    there = await load(storage(), false, park)
  await Promise.all([here.heard(), there.heard()])
  here.type('Ask for the south shelter instead')
  let shown = await until(() =>
    there.say.value == 'Ask for the south shelter instead'
  )
  here.leave()
  there.leave()
  assertEquals(shown, true)
})

// Drafts are read only as the store's socket answers: one it cannot open is
// tried again, and a page is never asked to read them on a timer.
test('a page whose store cannot be reached says its draft is kept, and asks for it no other way', async () => {
  let page = await load(storage(), false, 'new', {}, undefined, 'down')
  // until the page says so, within a minute, then a hundred seconds more
  let said = await page.pass(60_000, () => page.status() != '')
  await page.pass(100_000)
  assertEquals(said, true)
  assertEquals(
    page.status(),
    'Your draft is kept on this device until syncing returns.',
  )
  assertEquals(page.asked(), 0)
  assert(page.probes() > 0, 'HTTP could not reach its store either')
  assert(page.handshakes() > 2, 'its socket was tried again')
  page.leave()
})

test('a line’s menu copies its words and link, and attaches a separate editable reply to the draft', async () => {
  let entryActions = await load(storage(), false, park)
  await entryActions.heard()
  entryActions.type('Keep this draft')
  let menus = () => [
    ...entryActions.document.querySelectorAll<HTMLElement>(
      '.Transcript_Entry [role="menu"]',
    ),
  ]
  let item = (menu: HTMLElement, which: string) =>
    menu.querySelector<HTMLElement>(`[role="menuitem"]${which}`)!
  let first = menus()[0]
  // The overlays open it (@yaks/ux/context-menu-browser).
  assert(entryActions.document.querySelector('script[src*="_overlays"]'))
  assertEquals(
    entryActions.document.querySelector(`[data-context-menu="${first.id}"]`)
      ?.matches('.Transcript_Entry > .Transcript_Subject'),
    true,
  )
  // Copy is the menu's own (@yaks/ux/context-menu-browser): it holds the
  // line's words.
  let copiedText = item(first, '[data-copy]').dataset.copy!
  assert(copiedText)
  entryActions.press(item(first, '[data-entry-link]'))
  await until(() => entryActions.copied.length == 1)
  let reply = item(first, '[data-entry-quote]')
  let id = reply.dataset.entryQuote!
  let quote = () =>
    entryActions.document.querySelector<HTMLTextAreaElement>('.Composer_Quote')
  entryActions.press(reply)
  assertEquals(quote()?.value, copiedText)
  assertEquals(entryActions.say.value, 'Keep this draft')
  entryActions.press(
    entryActions.document.querySelector('.Composer_Reply .Pills_Remove')!,
  )
  assertEquals(quote(), null)
  entryActions.press(reply)
  let edited = 'Just this part.'
  let editor = quote()!
  let { Event } = entryActions.document.defaultView!
  let enter = new Event('keydown', { bubbles: true, cancelable: true })
  editor.dispatchEvent(Object.assign(enter, { key: 'Enter' }))
  assert(!enter.defaultPrevented)
  for (let value of ['', edited]) {
    editor.value = value
    editor.dispatchEvent(new Event('input', { bubbles: true }))
    assert(quote() === editor)
  }
  let field = entryActions.document.querySelector<HTMLInputElement>(
    '#ask [name=replyTo]',
  )!
  assertEquals(JSON.parse(field.value), { id, text: edited })
  let place = 'operator:' + park
  await until(async () => await stored(place) == 'Keep this draft')
  await until(async () => await stored(place + ':reply:' + id) == edited)
  entryActions.leave()

  assertStringIncludes(entryActions.copied[0], '/' + park + '#row-')
  let copiedLink = new URL(entryActions.copied[0])
  let linkedPage = parseHTML(
    await (await chatPage(
      p.env,
      space,
      who,
      copiedLink.pathname.split('/').at(-1)!,
    )).text(),
  ).document
  assert(!!linkedPage.getElementById(copiedLink.hash.slice(1)))
  let reloaded = await load(storage(), false, park)
  await reloaded.heard()
  assertEquals(
    reloaded.document.querySelector<HTMLTextAreaElement>('.Composer_Quote')
      ?.value,
    edited,
  )
  assertEquals(reloaded.say.value, 'Keep this draft')
  let request =
    reloaded.document.querySelector<HTMLInputElement>('#ask [name=request]')!
      .value
  reloaded.enter()
  await until(async () =>
    await stored(place) == '' && await stored(place + ':reply:' + id) == ''
  )
  let query = new URLSearchParams({ q: `.entity.eid=${request}&*` })
  let [sent] = await (await serve(`${base}/query?${query}`)).json()
  assertEquals(sent.doc.body, 'Keep this draft')
  assertEquals(sent.operator_reply, { to: id, quote: edited })
  reloaded.leave()
})
