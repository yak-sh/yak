// How a space's Operator tells its person something away from the page. What
// it tells them is a notification in their Updates (operator-updates.ts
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
  openAt,
  type Route,
  routeFor,
  subjectOf,
  type Told,
  toldOf,
  type Way,
} from '@yaks/notify/alerts'
import type { Bundle, Comp } from '@yaks/graph'
import { Unreachable } from '@yaks/chat'
import { Blocked } from '@yaks/phone'
import { Unsent } from '@yaks/mail'
import {
  pushAll,
  type Subscription,
  subscriptionEid,
  Unpushed,
  type Vapid,
} from '@yaks/push'
import { closing, noticeOf, quietly, refreshed, said } from '@yaks/push/notice'
import { pushAddress } from '@yaks/platform/open-script'
import { resolve } from '@yaks/render'
import { createElement as h } from 'react'
import { pushViews, type Telling } from '@yaks/platform/operator-push'
import type { Tool } from '@yaks/session'
import { CallError } from '@yaks/tools/errors'
import { type Directory, directoryOf, type Space } from './directory.ts'
import type { Env } from './env.ts'
import { url } from '@yaks/platform/host'
import { alerted } from '@yaks/platform/letters'
import { chatPath, logoPath, managePath, talkPath } from '@yaks/platform/routes'
import { listsOf, needCount, updateAnchor } from './operator-lists.ts'
import { caught } from '@yaks/workerd/defects'
import { type Ctx, refuse } from './tool.ts'
import type { Direct } from './chat.ts'
import type { OperatorStore } from './operator-store.ts'
import { rootAt } from '@yaks/platform/operator-root'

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

/**
 * The `operator_alert` effect: notification or decision `eid` (`toldOf`),
 * told to the person it is for the way they chose, when the space's
 * Operator wrote it (its `by` is the space) to someone other than the whole
 * space. A decision, an approval among them, opens at itself in their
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
  let { to, words, subject, asks } = told
  let by = String(part(row, 'created')?.by ?? '')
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
  let note = {
    words,
    subject,
    id: eid,
    about: told.about,
    asks,
    at: written,
    row,
  }
  let outcome: Bundle[]
  try {
    let reached = await sent(env, store, dir, space, to, route, note)
    outcome = typeof reached != 'string' ? reached : [{
      entity: row.entity,
      delivered: { at: new Date().toISOString(), channel: reached },
    }]
  } catch (error) {
    if (error instanceof Unsent) throw error
    if (error instanceof Unpushed && error.retry) {
      throw Object.assign(refuse('push', error.message), { retry: error.retry })
    }
    if (
      !(error instanceof Blocked) && !(error instanceof CallError) &&
      !(error instanceof Unpushed)
    ) {
      caught(error, { request: 'operator alert', channel: route.by })
    }
    let reason = error instanceof Error ? error.message : String(error)
    outcome = [{ entity: row.entity, bounced: { reason } }]
  }
  await store.g.apply(outcome, { trusted: true })
}

// One alert: its words and subject, its notification's eid, what it is
// about, when it was written, and the row it is.
type Note = {
  words: string
  subject?: string
  id: string
  about?: string
  asks?: boolean
  at?: string
  row: Bundle
}

// An alert on its way: a notification on each browser allowed, a message on
// Discord, a text, or a letter with a link to their Updates, given back as
// the rows that write it for @yaks/mail to send. When every browser allowed
// is gone, or Discord will not take it, it goes the way they are reached
// next.
let sent = async (
  env: Env,
  store: Store,
  dir: Directory,
  space: Space,
  person: string,
  route: Route<Direct>,
  note: Note,
): Promise<Bundle[] | Way> => {
  let { words, subject, id } = note
  let updates = url(env, talkPath('updates', space.slug))
  // What asks them opens at itself in their Updates, answered there.
  let answer = note.asks ? `${updates}#${updateAnchor(id)}` : undefined
  if (route.by == 'push') {
    let notice = await noticeFor(env, store, space, person, note.row, note)
    let { count } = await waitingOn(env, store, person, space.eid)
    let refused: Unpushed | undefined
    try {
      if (notice) {
        let usual = said(notice, count),
          safari = said(notice, count, checkAt(env, space))
        if (
          await pushed(
            env,
            dir,
            route.to,
            (b) => quietly(b.endpoint) ? usual : safari,
          )
        ) return route.by
      }
    } catch (error) {
      if (!(error instanceof Unpushed)) throw error
      refused = error
    }
    let next = await routeFor(dir, person, note.at, 'push')
    if (next) return sent(env, store, dir, space, person, next, note)
    if (refused) throw refused
    throw refuse('gone', 'No browser they allowed takes notifications now.')
  }
  if (route.by == 'discord') {
    let { sayDirect } = await import('./chat.ts')
    let open = answer ??
      openAt(url(env, chatPath(space.slug)), updates, note.about)
    let said = subject ? `${subject}\n\n${words}` : words
    try {
      await sayDirect(env, route.to, `${said}\n\n${open}`)
      return route.by
    } catch (error) {
      if (error instanceof Unsent) throw error
      if (!(error instanceof Unreachable)) {
        caught(error, { request: 'operator alert', channel: 'discord' })
      }
    }
    let next = await routeFor(dir, person, note.at, 'discord')
    if (next) return sent(env, store, dir, space, person, next, note)
    throw refuse(
      'gone',
      'Discord would not take it, and they chose no other way.',
    )
  }
  if (route.by == 'text') {
    let { textPerson } = await import('./operator-texts.ts')
    let said = subject ? `${subject}\n\n${words}` : words
    await textPerson(
      env,
      space,
      route.to,
      answer ? `${said}\n\nAnswer it here: ${answer}` : said,
      person,
    )
    return route.by
  }
  let { letterFor, letterRows } = await import('./operator-channels.ts')
  let [recipient, letter] = await letterRows(env, space, {
    eid: letterFor(id),
    to: route.to,
    title: subjectOf(subject ?? words),
    body: alerted(space, words, answer ?? updates, note.asks),
    target: id,
  })
  // Written for the person it alerts, so a reply finds it from any address
  // (inbox.ts `replied`), not only the one a member writes from.
  return [recipient, { ...letter, operator_letter: { person } }]
}

// The installed icon's count and the next unread browser notification.
let waitingOn = async (
  env: Env,
  store: Store,
  person: string,
  space: string,
) => {
  try {
    let { alertUpdatesOf } = await import('./operator-updates.ts')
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
  note: Pick<Told, 'asks' | 'about'> | null = toldOf(row),
) => {
  if (!note) return null
  let updates = url(env, talkPath('updates', space.slug))
  let open = note.asks
    ? `${updates}#${updateAnchor(row.entity.eid)}`
    : await replyAt(env, store, space, person, row) ??
      openAt(url(env, chatPath(space.slug)), updates, note.about)
  return noticeIn(store, row, tellingOf(env, space, pushAddress(open)))
}

// Where a reply opens: the conversation at the words it answers, drawn
// from just before them (updates.ts `chatAt`); none for another row.
let replyAt = async (
  env: Env,
  store: Store,
  space: Space,
  person: string,
  row: Bundle,
) => {
  let to = part(row, 'reply')?.to
  if (!to) return undefined
  let { placed } = await import('./operator-updates.ts')
  let { chatAt } = await import('./updates.ts')
  let [words] = await store.g.get([String(to)])
  let from = await placed(store, words)
  if (!from) return
  // The push worker keeps the address it can open offline. The root's
  // session address redirects to the space's conversation page.
  if (from.chat == await rootAt(store, space.eid, person)) from.chat = 'new'
  return url(env, chatAt(space, { from }))
}

/** Whether `payload` reached any of `browsers`. A browser whose
 * subscription is gone is dropped; one the push service refused is
 * retained. Refusals come back when none took it, or when refreshing every
 * browser, so the effect can retry. */
export let pushed = async (
  env: Env,
  dir: Directory,
  browsers: Subscription[],
  payload: Parameters<typeof pushAll>[1],
  { every = false } = {},
) => {
  let vapid = vapidOf(env)
  if (!vapid) throw refuse('push', 'Browser notifications are not switched on.')
  let { sent, gone, refused } = await pushAll(browsers, payload, vapid)
  if (gone.length) {
    await dir.apply({
      entities: gone.map((b) => ({
        entity: { eid: subscriptionEid(b.endpoint) },
        $delete: true,
      })),
    })
  }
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
  let by = String(part(row, 'created')?.by ?? '')
  let [space, browsers] = await Promise.all([
    by ? dir.at(by) : null,
    dir.pushes(to),
  ])
  if (!space || !browsers.length || !vapidOf(env)) return
  let notice = noticeIn(store, row, tellingOf(env, space, ''))
  if (!notice) return
  let at = String(part(row, 'created')?.at ?? '')
  let channel = part(row, 'delivered')?.channel
  let quiet = browsers.filter((b) => quietly(b.endpoint))
  let safari = browsers.filter((b) =>
    !quietly(b.endpoint) && (!b.since || b.since <= at)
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
      (b) => quietly(b.endpoint) ? close : refresh,
      { every: true },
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

/** The Operator's `notification_send`: words for the person it works for, in
 * their Updates and told to them the way they chose (`alert`). */
export let notificationSend = (ctx: Ctx, space: Space, store: Store): Tool => ({
  name: 'notification_send',
  title: 'Notify them',
  step: {
    doing: 'Sending you a notification…',
    done: 'Sent you a notification',
    icon: 'send',
  },
  description:
    'Tell the person you work for something when they are not in this conversation: when work they are waiting on finishes, or when they asked to be told. Nothing else you do outside a conversation with them reaches them; your last words in a run stay in its chat. A notice is shown alone on their Updates page, read later by someone who has not seen this conversation and may not be a programmer: one line saying what happened, with a link to the thing itself (the page, the app, the preview), never a report of your work, which stays in this chat it links to. No file names, tool names, ids or error messages. An ask is never a notice: a choice between things, or something only they can give or settle, is a decision_new of its own, one per ask. Write as yourself, in the first person (“I finished your [recipe page](…)”), and call them by the name they gave you. It reaches them the way they chose to be alerted on the Operator page: a notification on the browsers they allowed, a text, an email, or Updates alone; a reply to a text or an email reaches you here. Answers with how it reaches them. A text is paid from the space’s budget, an email counts against its mail.',
  parameters: {
    type: 'object',
    properties: {
      subject: {
        type: 'string',
        description:
          'One line naming the app and what happened, in plain words, as "Recipe box: the print button works again".',
      },
      text: {
        type: 'string',
        description:
          'One plain line to them in your own voice, standing on its own, with a Markdown link to the thing it tells of: "Your [recipe page](…) prints again."',
      },
      about: {
        type: 'string',
        description: 'The eid of the app or task it is about, if one.',
      },
    },
    required: ['subject', 'text'],
  },
  run: async (args, context) => {
    let words = String(args.text ?? '').trim()
    let subject = String(args.subject ?? '').trim()
    if (!words) throw refuse('arguments', 'Say what to tell them.')
    let { notification } = await import('./operator-updates.ts')
    let row = notification({
      to: ctx.person,
      words,
      ...subject ? { subject } : {},
      by: space.eid,
      ...context?.session ? { via: context.session } : {},
      ...context?.call ? { from: context.call.entity.eid } : {},
      ...args.about ? { about: String(args.about) } : {},
    })
    await store.g.apply([row], { trusted: true })
    let [kept] = await store.g.get([row.entity.eid])
    let { waitingContact } = await import('./operator-contacts.ts')
    if (kept && await waitingContact(store, kept)) {
      return JSON.stringify({
        notification: row.entity.eid,
        reaches: 'pending contact confirmation',
      })
    }
    let route = await routeFor(ctx.dir, ctx.person)
    return JSON.stringify({
      notification: row.entity.eid,
      reaches: route?.by ?? 'updates',
    })
  },
})
