// How a space's Operator tells its person something away from the page. What
// it tells them is a notification in their Updates (@yaks/operator/operator-updates
// `notification`), and each one the Operator writes a person is also told to
// them the way they chose (`operator_alerts{channel}`, on their directory
// row): a notification on each browser they allowed (@yaks/push); a text to
// the number they agreed to, paid from the space's budget like every text; an
// email from the Operator's address, counted against the space's mail; or
// nothing more than Updates. Someone on Discord and away from yaks.app is
// written to there directly instead, by the bot that speaks for the space,
// when their Discord account is linked. A reply to a text or an email reaches the
// Operator as any text or email from them does. What a person writes, and
// what is told to everyone in a space, stays in Updates. Where an alert goes
// and what it tells are @yaks/notify/alerts'; this sends it.
import { reachBy } from '@yaks/notify/whereabouts'
import {
  delivered,
  type Note,
  openAt,
  routeFor,
  subjectOf,
  type Teller,
  type Told,
  toldOf,
} from '@yaks/notify/alerts'
import { type Bundle, type Comp, mint } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import { Unreachable } from '@yaks/chat'
import { Blocked } from '@yaks/phone'
import { Unsent } from '@yaks/mail'
import {
  isDevice,
  type LostSubscription,
  pushAll,
  receipts,
  type Target,
  targetEid,
  type Ticket,
  Unpushed,
  type Vapid,
} from '@yaks/push'
import {
  closing,
  declared,
  noticeOf,
  quietly,
  refreshed,
  said,
} from '@yaks/push/notice'
import { pushAddress } from '@yaks/serving/open-script'
import { resolve } from '@yaks/render'
import { createElement as h } from 'react'
import { pushViews, type Telling } from '@yaks/operator/operator-push'
import type { Tool } from '@yaks/session'
import {
  answerPage,
  notificationSend as told,
  type NotifyingFor,
  updatesDismiss as dismissing,
} from '@yaks/operator/operator-alerts'
import { writes } from '@yaks/member'
import { type Directory, directoryOf, url as appUrl } from './directory.ts'
import { type Space } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import { url } from '@yaks/platform/host'
import { alerted, signed } from '@yaks/mail/letters'
import { chatShowing } from '@yaks/operator/operator-panel'
import { chatPath, logoPath, managePath, talkPath } from '@yaks/platform/routes'
import { listsOf, needCount, updateAnchor } from './operator-lists.ts'
import { caught, observer } from '@yaks/workerd/defects'
import { type Ctx } from './tool.ts'
import { refuse } from '@yaks/tools/arguments'
import type { Direct } from './chat.ts'
import type { OperatorStore } from '@yaks/operator/operator-store'
import { rootAt, spaceOf } from '@yaks/operator/operator-root'
import { KERNEL } from '@yaks/store/meta'
import { letterRows as platformLetter } from './mail-host.ts'

type Store = OperatorStore

/** yaks.app's VAPID identity, kept as the JWK in `PUSH_VAPID_KEY`, or null
 * when push is not switched on. */
export let vapidOf = (env: Env): Vapid | null =>
  env.PUSH_VAPID_KEY
    ? { key: JSON.parse(env.PUSH_VAPID_KEY), subject: 'mailto:hello@yaks.app' }
    : null

let part = (row: Bundle, name: string) => row[name] as Comp | undefined

let checkAt = (env: Env, space: Space) =>
  url(env, `${managePath('operator', space.slug)}?handled=1`)

// Decisions belong to the Updates store that asks them. App workflows and
// draft merges can ask through that store without writing as its Operator.
let spaceFor = async (store: Store, row: Bundle) =>
  (row.decision ? await spaceOf(store) : undefined) ??
    String(part(row, 'created')?.by ?? '')

// Only writers can open this space's chat and Updates. Anyone else is sent
// to the app a notice is `about`, its chat showing, through the app's usual
// access checks.
let customerAt = async (
  env: Env,
  space: Space,
  person: string,
  about?: string,
) => {
  if (!about) return
  let { app, role } = await directoryOf(env.STORE).target(
    space.eid,
    person,
    about,
  )
  if (!app || app.trashed || writes(role)) return
  return {
    url: chatShowing(appUrl(space, app, env)),
    title: app.title || app.slug,
  }
}

// A customer can follow the question's link to the app that asked it.
let reviewAt = async (env: Env, space: Space, person: string, row: Bundle) => {
  let from = part(row, 'app_decision')?.app
  if (!from || person != assignee(row)) return
  let { app, role } = await directoryOf(env.STORE).target(
    space.eid,
    person,
    String(from),
  )
  if (!app || app.trashed || writes(role)) return
  return answerPage(
    appUrl(space, app, env),
    String(part(row, 'decision')?.question),
  )
}

/**
 * The `operator_alert` effect: notification or decision `eid` (`toldOf`),
 * told to the person it is for the way they chose. A notice comes from the
 * space's Operator (its `by` is the space) and addresses one person.
 * A decision, an approval among them, comes from its store and opens at itself in their
 * Updates, where it is answered in place. Told by a browser or a
 * text, it is stamped `delivered`, or `bounced` with why: a carrier's block
 * or a spent budget. Told by email, it is carried by a letter of its own
 * (operator-channels.ts `letterFor`), whose outcome is the letter's to keep.
 * A push refusal falls back to the next channel; an outage with no fallback
 * stays owed for the pool to retry. Anything unexpected is reported too.
 */
export let alert = async (
  env: Env,
  store: Store,
  eid: string,
  defer?: (ms: number) => Promise<void>,
) => {
  let { letterFor } = await import('./operator-channels.ts')
  let [row, letter] = await store.g.get([eid, letterFor(eid)])
  if (!row || row.delivered || row.bounced || letter?.mail) return
  let { waitingContact } = await import('./operator-contacts.ts')
  let waiting = await waitingContact(store, row)
  if (waiting) {
    if (waiting == 'tool') await defer?.(10)
    return
  }
  let told = toldOf(row)
  if (!told) return
  let { to, words, asks } = told
  let by = await spaceFor(store, row)
  let dir = directoryOf(env.STORE)
  let space = by ? await dir.at(by) : null
  if (!space || space.trashed || !to || to == space.eid || !words) return
  let written = String(part(row, 'created')?.at ?? '') || undefined
  // Where they are now: in the tab, it is there already; with the tab in the
  // background, a notification; on Discord alone, a message there
  // (whereabouts.ts).
  let { seen } = await import('./whereabouts.ts')
  let now = await seen(env, to, space.eid)
  let reach = now ? reachBy(now) : undefined
  let { directTo } = await import('./chat.ts')
  let direct = reach == 'discord'
    ? await directTo(env, 'discord', space.eid, to)
    : undefined
  let route = await routeFor(dir, to, written, undefined, reach, direct)
  if (!route) return
  let updates = url(env, talkPath('updates', space.slug))
  // The app's review link is already in the question itself.
  let page = asks ? await reviewAt(env, space, to, row) : undefined
  let answer = asks && !page ? `${updates}#${updateAnchor(eid)}` : undefined
  let app = asks ? undefined : await customerAt(env, space, to, told.about)
  let note: Note = {
    ...told,
    id: eid,
    row,
    at: written,
    updates,
    open: page ?? answer ?? app?.url ??
      openAt(url(env, chatPath(space.slug)), updates, told.about),
    ...answer ? { answer } : {},
  }
  let host = senders(env, store, dir, space, to, written, app)
  await store.g.apply(await delivered(host, route, note), { trusted: true })
}

// How yaks.app sends `space`'s alerts to `person` each way: a notification
// on each browser allowed, a message on Discord, a text from the platform's
// number paid by the space, or a letter with a link to their Updates, given
// back as the rows that write it for @yaks/mail to send.
let senders = (
  env: Env,
  store: Store,
  dir: Directory,
  space: Space,
  person: string,
  at?: string,
  app?: { url: string; title: string },
): Teller<Direct> => ({
  next: (except) => routeFor(dir, person, at, except),
  owed: (error) => error instanceof Unsent,
  report: (error, way) => {
    if (!(error instanceof Blocked)) {
      caught(error, { request: 'operator alert', channel: way })
    }
  },
  push: async (to, note) => {
    let notice = await noticeFor(env, store, space, person, note.row, note)
    if (!notice) return false
    let { count } = await waitingOn(env, store, person, space.eid)
    let check = checkAt(env, space)
    let usual = said(notice, count), safari = said(notice, count, check)
    let fallback = notice.url
      ? declared({ ...notice, url: notice.url }, count, check)
      : safari
    return await pushed(
      env,
      dir,
      to,
      (b) =>
        isDevice(b)
          ? usual
          : b.declarative
          ? fallback
          : quietly(b.endpoint)
          ? usual
          : safari,
      { person, space },
    )
  },
  chat: async (to, words) => {
    let { sayDirect } = await import('./chat.ts')
    try {
      await sayDirect(env, to, words)
      return true
    } catch (error) {
      if (error instanceof Unsent) throw error
      if (!(error instanceof Unreachable)) {
        caught(error, { request: 'operator alert', channel: 'discord' })
      }
      return false
    }
  },
  // A phone still waiting for its credentials (staging holds no Telnyx
  // keys) texts nobody, and the alert goes the next way.
  text: async (to, words) => {
    let { phoneAt } = await import('./phones.ts')
    let phone = await phoneAt(env, space.sender)
    if (!phone || phone.waiting?.()) return false
    let { textPerson } = await import('./operator-texts.ts')
    await textPerson(env, space, to, words, person, store)
    return true
  },
  email: async (to, { id, row, words, subject, answer, updates, asks }) => {
    let { letterFor, letterRows } = await import('./operator-channels.ts')
    let title = row.app_decision && part(row, 'doc')?.title
    let [recipient, letter] = await letterRows(env, space, {
      eid: letterFor(id),
      to,
      title: subjectOf(String(subject ?? title ?? words)),
      body: asks && !answer ? `${words}\n\n${signed(space)}` : alerted(
        space,
        words,
        answer ?? app?.url ?? updates,
        asks,
        app?.title,
      ),
      target: id,
    })
    // Written for the person it alerts, so a reply finds it from any address
    // (@yaks/operator/operator-letters), not only the one a member writes from.
    return [recipient, { ...letter, operator_letter: { person } }]
  },
})

// The installed icon's count and the next unread browser notification.
let waitingOn = async (
  env: Env,
  store: Store,
  person: string,
  space: string,
) => {
  try {
    let { alertUpdatesOf } = await import('@yaks/operator/operator-updates')
    let [listed, read] = await Promise.all([
      listsOf(env, person, space),
      alertUpdatesOf(store, person, space),
    ])
    return {
      count: needCount(listed.lists, read.updates),
      next: read.next,
    }
  } catch (e) {
    caught(e, { request: 'alert count' })
    return {}
  }
}

/** What a notification of `space`'s Operator needs beside its row
 * (operator-push.tsx): its name, the space's icon, yaks.app's badge, where
 * pressing it opens, and where an answer from its buttons goes. */
export let tellingOf = (env: Env, space: Space, open: string): Telling => ({
  operator: space.operator,
  open,
  icon: url(env, logoPath(space, 'icon') ?? '/icon-192.png'),
  badge: url(env, '/badge-96.png'),
  answer: url(env, talkPath('updates', space.slug)),
})

/** Row `row` as a notification (operator-push.tsx `Push`), or null for a
 * row no notification draws. */
export let noticeIn = (store: Store, row: Bundle, telling: Telling) => {
  let view = resolve(pushViews, row, 'Push', store.vocab)
  return view ? noticeOf(h(view.Render, { e: row, ctx: telling })) : null
}

// The same notification and tap destination for a new alert and a refresh.
let noticeFor = async (
  env: Env,
  store: Store,
  space: Space,
  person: string,
  row: Bundle,
  note: (Pick<Told, 'asks' | 'about'> & { open?: string }) | null = toldOf(row),
) => {
  if (!note) return null
  let updates = url(env, talkPath('updates', space.slug))
  let open = note.asks
    ? note.open ?? await reviewAt(env, space, person, row) ??
      `${updates}#${updateAnchor(row.entity.eid)}`
    : await replyAt(env, store, space, person, row) ??
      (await customerAt(env, space, person, note.about))?.url ??
      openAt(url(env, chatPath(space.slug)), updates, note.about)
  return noticeIn(store, row, tellingOf(env, space, pushAddress(open)))
}

// Where a reply opens: the conversation at the words it answers, drawn
// from just before them (@yaks/dashboard/update-cards `chatAt`); none for another row.
let replyAt = async (
  env: Env,
  store: Store,
  space: Space,
  person: string,
  row: Bundle,
) => {
  let to = part(row, 'reply')?.to
  if (!to) return undefined
  let { placed } = await import('@yaks/operator/operator-updates')
  let { chatAt } = await import('@yaks/dashboard/update-cards')
  let [words] = await store.g.get([String(to)])
  let from = await placed(store, words)
  if (!from) return
  // The push worker keeps the address it can open offline. The root's
  // session address redirects to the space's conversation page.
  if (from.chat == await rootAt(store, space.eid, person)) from.chat = 'new'
  return url(env, chatAt(space, { from }))
}

// The recovery notice uses an address the person already gave us. An
// Updates-only choice still lets Settings show which browser stopped.
let lossNotice = async (
  env: Env,
  dir: Directory,
  person: string,
  space: Space,
  at: string,
  browser: string,
  phone: boolean,
): Promise<Bundle[]> => {
  if (await dir.alerts(person) == 'updates') return []
  let settings = url(env, `${managePath('operator', space.slug)}#alerts`)
  let subject = phone
    ? 'Notifications stopped on one phone'
    : 'Browser notifications stopped on one device'
  let body = phone
    ? `Your phone stopped taking notifications from ${space.operator}: the app was removed, or its notifications were turned off in the phone's Settings. Open the app on that phone to turn them back on.`
    : `Your browser's push service ended its subscription on one device. To turn notifications back on, open Settings on that device: ${settings}`
  let to = await dir.emailAt(person)
  if (to) return platformLetter({ to, subject, body, about: browser }, env, at)
  let texting = await dir.texting(person)
  return texting
    ? [{
      entity: { eid: mint() },
      text: { to: texting.number },
      doc: { body: `yaks.app: ${body}` },
      deliver: { to: person },
    }]
    : []
}

// Commit the loss with its queued email or text. The subscription's keys,
// or the phone's token, and person identify what we sent to. A concurrent
// loss or a replacement subscription makes this write stale before it can
// queue another notice.
let lost = async (
  env: Env,
  dir: Directory,
  person: string,
  space: Space,
  { subscription, status }: LostSubscription,
) => {
  let browser = targetEid(subscription)
  let phone = isDevice(subscription)
  let at = new Date().toISOString()
  let notice = await lossNotice(env, dir, person, space, at, browser, phone)
  try {
    await dir.apply({
      entities: [{
        entity: { eid: browser },
        ...isDevice(subscription)
          ? {
            push_device: null,
            $was: {
              push_device: {
                token: token(subscription.token),
                person: token(person),
              },
            },
          }
          : {
            push_subscription: null,
            $was: {
              push_subscription: {
                p256dh: token(subscription.keys.p256dh),
                auth: token(subscription.keys.auth),
                person: token(person),
              },
            },
          },
        push_loss: { person, at, status },
      }, ...notice],
    }, KERNEL)
  } catch (error) {
    if (!(error instanceof Stale) || error.eid != browser) throw error
  }
}

/** A phone message Expo took, kept on the directory until its receipt is
 * read (`receipted`). */
export type PushTicket = {
  person: string
  sender: string
  token: string
  id: string
  at: string
}

let ticketed = (person: string, sender: string) => (t: Ticket): Bundle => ({
  entity: { eid: mint() },
  push_ticket: { person, sender, ...t, at: new Date().toISOString() },
})

let watch = () => ({ observe: observer() })

/** How long after Expo took a message its receipt is read, and read again
 * while Expo has none yet; Expo keeps a receipt for a day. */
export let RECEIPT = 15 * 60_000
let KEPT = 24 * 60 * 60_000

/**
 * The `push_receipts` effect: what Apple or Google said of a message Expo
 * took. A phone without the app's token is gone, its person told as a
 * browser's loss is (`lost`); any other refusal is reported. Answers how long
 * to wait before reading it again while it is too soon or Expo has no receipt
 * yet, and nothing once it is read.
 */
export let receipted = async (
  env: Env,
  dir: Directory,
  ticket: PushTicket,
  now = Date.now(),
  send?: (request: Request) => Promise<Response>,
): Promise<number | undefined> => {
  let age = now - Date.parse(ticket.at)
  if (age < RECEIPT) return RECEIPT - age
  let receipt = (await receipts([ticket.id], send, watch())).get(ticket.id)
  if (receipt == 'ok') return
  if (receipt == undefined) {
    if (age < KEPT) return RECEIPT
    caught(new Error(`Expo kept no receipt for push ticket ${ticket.id}`), {
      request: 'push receipt',
    })
    return
  }
  if (receipt instanceof Unpushed) {
    caught(receipt, { request: 'push receipt' })
    return
  }
  let space = await dir.at(ticket.sender)
  if (!space) return
  await lost(env, dir, ticket.person, space, {
    subscription: { token: ticket.token },
    status: receipt,
  })
}

/** Whether `payload` reached any of `browsers`, phone apps among them.
 * Record a subscription's permanent loss and keep one the service refused
 * temporarily. Refusals come back when none took it, or when refreshing
 * every browser. */
export let pushed = async (
  env: Env,
  dir: Directory,
  browsers: Target[],
  payload: Parameters<typeof pushAll>[1],
  { person, space, every = false }: {
    person: string
    space: Space
    every?: boolean
  },
) => {
  let vapid = vapidOf(env)
  if (!vapid) throw refuse('push', 'Browser notifications are not switched on.')
  let { sent, losses = [], refused, tickets = [] } = await pushAll(
    browsers,
    payload,
    vapid,
    undefined,
    watch(),
  )
  await Promise.all([
    ...losses.map((b) =>
      lost(env, dir, person, space, b).catch((error) =>
        caught(error, { request: 'recording a push subscription loss' })
      )
    ),
    tickets.length &&
    dir.apply({ entities: tickets.map(ticketed(person, space.eid)) }, KERNEL)
      .catch((error) => caught(error, { request: 'keeping push tickets' })),
  ])
  if (refused && (every || !sent.length)) throw refused
  return sent.length > 0
}

/**
 * The `operator_alert_read` and `operator_alert_answered` effects: row `eid`,
 * a notification or question the Operator told a person, was read,
 * dismissed or answered in the app, by `person` or by whoever answered it.
 * Its notification is taken away by tag, or by a visible replacement on
 * Safari. The installed icon's count is refreshed on both paths.
 */
export let unalert = async (
  env: Env,
  store: Store,
  person: string | undefined,
  eid: string,
) => {
  let [row] = await store.g.get([eid])
  if (!row?.delivered) return
  let told = toldOf(row) ?? (row.decision ? { to: assignee(row) } : null)
  let to = person ?? told?.to
  if (!to || (told && told.to != to)) return
  let dir = directoryOf(env.STORE)
  let by = await spaceFor(store, row)
  let [space, browsers] = await Promise.all([
    by ? dir.at(by) : null,
    dir.pushes(to),
  ])
  if (!space || !browsers.length || !vapidOf(env)) return
  let notice = noticeIn(store, row, tellingOf(env, space, ''))
  if (!notice) return
  let at = String(part(row, 'created')?.at ?? '')
  let channel = part(row, 'delivered')?.channel
  // A phone app is told the icon's count alone: it cannot be told to take a
  // notification away.
  let quiet = browsers.filter((b) => isDevice(b) || quietly(b.endpoint))
  let safari = browsers.filter((b) =>
    !isDevice(b) && !quietly(b.endpoint) && (!b.since || b.since <= at)
  )
  if (safari.length && (channel ?? await dir.alerts(to)) != 'push') safari = []
  if (!quiet.length && !safari.length) return
  let { count, next } = await waitingOn(env, store, to, space.eid)
  let open = url(env, talkPath('updates', space.slug))
  let { operator, icon, badge } = tellingOf(env, space, open)
  let close = closing([notice.tag], count)
  let nextNotice = safari.length && next
    ? await noticeFor(env, store, space, to, next)
    : null
  let empty = !next && count != null
  let refresh = refreshed(
    nextNotice?.url ? { ...nextNotice, url: nextNotice.url } : {
      title: empty ? '1 dismissed' : `${operator}: Updates`,
      body: '',
      icon,
      badge,
      url: pushAddress(open),
    },
    notice.tag,
    empty,
    count,
    checkAt(env, space),
  )
  try {
    await pushed(
      env,
      dir,
      [...quiet, ...safari],
      (b) => isDevice(b) || quietly(b.endpoint) ? close : refresh,
      { person: to, space, every: true },
    )
  } catch (error) {
    if (error instanceof Unpushed && error.retry) {
      throw Object.assign(refuse('push', error.message), { retry: error.retry })
    }
    if (!(error instanceof Unpushed)) throw error
    caught(error, { request: 'dismiss operator alert' })
  }
}

// Whom a question was put to.
let assignee = (row: Bundle) => String(part(row, 'filed')?.assignee ?? '')

/** The Operator's `notification_send` (@yaks/operator/operator-alerts):
 * words for the person it works for, in their Updates and told to them the
 * way they chose (`alert`). */
export let notificationSend = (
  ctx: Ctx,
  space: Space,
  store: Store,
  only?: NotifyingFor,
): Tool =>
  told(async ({ words, subject, about: named, via, from, key }) => {
    // Told from an app's chat, it is about that app, which its link opens.
    let about = ctx.contentApp ?? named
    let { notification } = await import('@yaks/operator/operator-updates')
    let row = notification({
      to: ctx.person,
      words,
      ...subject ? { subject } : {},
      by: space.eid,
      ...via ? { via } : {},
      ...from ? { from } : {},
      ...about ? { about } : {},
      ...key ? { id: `${ctx.person}|${key}` } : {},
    })
    if (key && (await store.g.get([row.entity.eid]))[0]) {
      return {
        notification: row.entity.eid,
        reaches: 'already sent',
        already: true as const,
      }
    }
    await store.g.apply([row], { trusted: true })
    let [kept] = await store.g.get([row.entity.eid])
    let { waitingContact } = await import('./operator-contacts.ts')
    if (kept && await waitingContact(store, kept)) {
      return {
        notification: row.entity.eid,
        reaches: 'pending contact confirmation',
      }
    }
    // Looking at this conversation, they are sent nothing (`alert`), and the
    // answer says so rather than naming the way they would have been told.
    let { seen } = await import('./whereabouts.ts')
    let now = await seen(ctx.env, ctx.person!, space.eid)
    if (now && reachBy(now) == 'tab') {
      return {
        notification: row.entity.eid,
        reaches: 'not sent: they are looking at this conversation',
      }
    }
    let route = await routeFor(ctx.dir, ctx.person)
    return { notification: row.entity.eid, reaches: route?.by ?? 'updates' }
  }, only)

/** The Operator's `updates_dismiss` (@yaks/operator/operator-alerts): the
 * archive mark the person's own Dismiss writes (operator-updates.ts
 * `updating`), written as the space's. A question is left to its answer. */
export let updatesDismiss = (ctx: Ctx, space: Space, store: Store): Tool =>
  dismissing(async (eids) => {
    let [{ theirs }, { markAttention }] = await Promise.all([
      import('@yaks/operator/operator-updates'),
      import('@yaks/notify/attention'),
    ])
    let person = ctx.person!
    let dismissed: string[] = []
    let left: { update: string; why: string }[] = []
    for (let eid of eids) {
      let found = await theirs(store, person, space.eid, eid).catch(() => null)
      if (!found) {
        left.push({ update: eid, why: 'It is not in their Updates.' })
      } else if (found.lane == 'Needs you') {
        left.push({ update: eid, why: 'It waits on their answer.' })
      } else {
        await store.g.apply(
          (await markAttention(store.g, person, found.eid, 'archived'))
            .map((b) => ({ ...b, $actor: { by: space.eid } })),
        )
        dismissed.push(found.eid)
      }
    }
    return { dismissed, left }
  })
