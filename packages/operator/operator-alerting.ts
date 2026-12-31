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
// and what it tells are @yaks/notify/alerts', and the push itself
// @yaks/push/delivery's; this sends each way through what its host lends.
import { type Bundle, type Comp, mint } from '@yaks/graph'
import { Unreachable } from '@yaks/chat'
import { updateAnchor } from '@yaks/dashboard/update-rows'
import type { Texter } from '@yaks/host/senders'
import { Unsent } from '@yaks/mail'
import { alerted, signed } from '@yaks/mail/letters'
import type { PlatformLetters } from '@yaks/mail/platform-letter'
import { writes } from '@yaks/member'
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
import { type Glance, reachBy } from '@yaks/notify/whereabouts'
import { Blocked } from '@yaks/phone'
import type { Directory } from '@yaks/platform/directory-client'
import type { Space } from '@yaks/platform/directory-types'
import { appUrl, type Host, url } from '@yaks/platform/host'
import { chatPath, logoPath, managePath, talkPath } from '@yaks/platform/routes'
import {
  isDevice,
  type Send,
  type Target,
  Unpushed,
  type Vapid,
} from '@yaks/push'
import {
  type Delivery,
  pushed as deliver,
  type PushTicket,
  receipted as receiptOf,
} from '@yaks/push/delivery'
import {
  closing,
  declared,
  noticeOf,
  quietly,
  refreshed,
  said,
} from '@yaks/push/notice'
import { resolve } from '@yaks/render'
import { pushAddress } from '@yaks/serving/open-script'
import type { Tool } from '@yaks/session'
import { KERNEL } from '@yaks/store/meta'
import { refuse } from '@yaks/tools/arguments'
import { caught, observer } from '@yaks/workerd/defects'
import { createElement as h } from 'react'
import {
  answerPage,
  notificationSend as told,
  type NotifyingFor,
  updatesDismiss as dismissing,
} from './operator-alerts.ts'
import { waitingContact } from './operator-contacts.ts'
import { type ListsReader, needCount } from './operator-lists.ts'
import { letterFor } from './operator-letters.ts'
import { chatShowing } from './operator-panel.ts'
import { pushViews, type Telling } from './operator-push.tsx'
import { rootAt, spaceOf } from './operator-root.ts'
import { untold } from './operator-sent.ts'
import type { OperatorStore } from './operator-store.ts'

type Store = OperatorStore

/** What alerts read of a deploy's env: its addresses, and the VAPID key as
 * a JWK, absent where push is not switched on. */
export type AlertsEnv = Host & { PUSH_VAPID_KEY?: string }

/** Who the Operator's tools work for. */
export type AlertsCtx<E> = {
  env: E
  dir: Directory
  person: string
  /** Unverified turns cannot read private correspondence. */
  privateHistory?: boolean
  contentApp?: string
}

/** A person's account on a chat platform, and the connection whose bot
 * writes to it. */
export type Direct = { via: string; connection: string; account: string }

/** A letter that carries an alert, as the host's Operator writes one. */
export type AlertLetter = {
  eid: string
  to: string
  title: string
  body: string
  target: string
}

/** What a host lends the Operator's alerts. */
export type AlertsHost<E> = {
  directory: (env: E) => Directory
  /** where the person is now, as `space`'s Operator sees them */
  seen: (env: E, person: string, space: string) => Promise<Glance | undefined>
  directTo: (
    env: E,
    via: string,
    space: string,
    person: string,
  ) => Promise<Direct | undefined>
  sayDirect: (env: E, to: Direct, text: string) => Promise<unknown>
  phoneAt: (env: E, sender: Space['sender']) => Promise<Texter | undefined>
  textPerson: (
    env: E,
    space: Space,
    number: string,
    text: string,
    person: string,
    store: Store,
  ) => Promise<unknown>
  /** the rows of a letter from the space's Operator: its address, then it */
  letterRows: (env: E, space: Space, letter: AlertLetter) => Promise<Bundle[]>
  /** the rows of a letter from the platform */
  platformLetter: PlatformLetters<E, E>['letterRows']
  /** the lists a person's connected servers offer beside their Updates */
  listsOf: ListsReader<E>
}

/** The Operator's alerts over a host. */
export type OperatorAlerts<E, C> = {
  alert: (
    env: E,
    store: Store,
    eid: string,
    defer?: (ms: number) => Promise<void>,
  ) => Promise<void>
  unalert: (
    env: E,
    store: Store,
    person: string | undefined,
    eid: string,
  ) => Promise<void>
  /** Whether a payload reached any of a person's browsers and phones
   * (@yaks/push/delivery `pushed`), its losses kept in the directory. */
  pushed: (
    env: E,
    dir: Directory,
    browsers: Target[],
    payload: string | ((browser: Target) => string),
    to: { person: string; space: Space; every?: boolean },
  ) => Promise<boolean>
  /** The `push_receipts` effect's read of one ticket (@yaks/push/delivery
   * `receipted`): how long to wait before reading it again, if it must. */
  receipted: (
    env: E,
    dir: Directory,
    ticket: PushTicket,
    now?: number,
    send?: Send,
  ) => Promise<number | undefined>
  notificationSend: (
    ctx: C,
    space: Space,
    store: Store,
    only?: NotifyingFor,
  ) => Tool
  updatesDismiss: (ctx: C, space: Space, store: Store) => Tool
}

/** The deploy's VAPID identity, or null when push is not switched on. */
export let vapidOf = (env: AlertsEnv): Vapid | null =>
  env.PUSH_VAPID_KEY
    ? { key: JSON.parse(env.PUSH_VAPID_KEY), subject: 'mailto:hello@yaks.app' }
    : null

let part = (row: Bundle, name: string) => row[name] as Comp | undefined

let checkAt = (env: Host, space: Space) =>
  url(env, `${managePath('operator', space.slug)}?handled=1`)

// Decisions belong to the Updates store that asks them. App workflows and
// draft merges can ask through that store without writing as its Operator.
let spaceFor = async (store: Store, row: Bundle) =>
  (row.decision ? await spaceOf(store) : undefined) ??
    String(part(row, 'created')?.by ?? '')

// Whom a question was put to.
let assignee = (row: Bundle) => String(part(row, 'filed')?.assignee ?? '')

// What a notification of `space`'s Operator needs beside its row
// (operator-push.tsx): its name, the space's icon, yaks.app's badge, where
// pressing it opens, and where an answer from its buttons goes.
let tellingOf = (env: Host, space: Space, open: string): Telling => ({
  operator: space.operator,
  open,
  icon: url(env, logoPath(space, 'icon') ?? '/icon-192.png'),
  badge: url(env, '/badge-96.png'),
  answer: url(env, talkPath('updates', space.slug)),
})

// Row `row` as a notification (operator-push.tsx `Push`), or null for a
// row no notification draws.
let noticeIn = (store: Store, row: Bundle, telling: Telling) => {
  let view = resolve(pushViews, row, 'Push', store.vocab)
  return view ? noticeOf(h(view.Render, { e: row, ctx: telling })) : null
}

/** The Operator's alerts over what a host lends. */
export let operatorAlerts = <E extends AlertsEnv, C extends AlertsCtx<E>>(
  host: AlertsHost<E>,
): OperatorAlerts<E, C> => {
  // Only writers can open this space's chat and Updates. Anyone else is sent
  // to the app a notice is `about`, its chat showing, through the app's usual
  // access checks.
  let customerAt = async (
    env: E,
    space: Space,
    person: string,
    about?: string,
  ) => {
    if (!about) return
    let { app, role } = await host.directory(env).target(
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
  let reviewAt = async (env: E, space: Space, person: string, row: Bundle) => {
    let from = part(row, 'app_decision')?.app
    if (!from || person != assignee(row)) return
    let { app, role } = await host.directory(env).target(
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
   * (operator-letters.ts `letterFor`), whose outcome is the letter's to keep.
   * A push refusal falls back to the next channel; an outage with no fallback
   * stays owed for the pool to retry. Anything unexpected is reported too.
   */
  let alert = async (
    env: E,
    store: Store,
    eid: string,
    defer?: (ms: number) => Promise<void>,
  ) => {
    let [row, letter] = await store.g.get([eid, letterFor(eid)])
    if (!row || row.delivered || row.bounced || letter?.mail) return
    let waiting = await waitingContact(store, row)
    if (waiting) {
      if (Number.isFinite(waiting)) await defer?.(waiting)
      return
    }
    let told = toldOf(row)
    if (!told) return
    let { to, words, asks } = told
    let by = await spaceFor(store, row)
    let dir = host.directory(env)
    let space = by ? await dir.at(by) : null
    if (!space || space.trashed || !to || to == space.eid || !words) return
    let written = String(part(row, 'created')?.at ?? '') || undefined
    // Where they are now: in the tab, it is there already; with the tab in the
    // background, a notification; on Discord alone, a message there
    // (whereabouts.ts).
    let now = await host.seen(env, to, space.eid)
    let reach = now ? reachBy(now) : undefined
    let direct = reach == 'discord'
      ? await host.directTo(env, 'discord', space.eid, to)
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
    let teller = senders(env, store, dir, space, to, written, app)
    await store.g.apply(await delivered(teller, route, note), { trusted: true })
  }

  // How the host sends `space`'s alerts to `person` each way: a notification
  // on each browser allowed, a message on Discord, a text from the platform's
  // number paid by the space, or a letter with a link to their Updates, given
  // back as the rows that write it for @yaks/mail to send.
  let senders = (
    env: E,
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
      try {
        await host.sayDirect(env, to, words)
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
      let phone = await host.phoneAt(env, space.sender)
      if (!phone || phone.waiting?.()) return false
      await host.textPerson(env, space, to, words, person, store)
      return true
    },
    email: async (to, { id, row, words, subject, answer, updates, asks }) => {
      let title = row.app_decision && part(row, 'doc')?.title
      let [recipient, letter] = await host.letterRows(env, space, {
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
      // (operator-letters.ts), not only the one a member writes from.
      return [recipient, { ...letter, operator_letter: { person } }]
    },
  })

  // The installed icon's count and the next unread browser notification.
  let waitingOn = async (
    env: E,
    store: Store,
    person: string,
    space: string,
  ) => {
    try {
      let { alertUpdatesOf } = await import('./operator-updates.ts')
      let [listed, read] = await Promise.all([
        host.listsOf(env, person, space),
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

  // The same notification and tap destination for a new alert and a refresh.
  let noticeFor = async (
    env: E,
    store: Store,
    space: Space,
    person: string,
    row: Bundle,
    note: (Pick<Told, 'asks' | 'about'> & { open?: string }) | null = toldOf(
      row,
    ),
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
    env: E,
    store: Store,
    space: Space,
    person: string,
    row: Bundle,
  ) => {
    let to = part(row, 'reply')?.to
    if (!to) return undefined
    let { placed } = await import('./operator-updates.ts')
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
    env: E,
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
    if (to) {
      return host.platformLetter({ to, subject, body, about: browser }, env, at)
    }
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

  // What the push services need of this deploy (@yaks/push/delivery).
  let pushing = <V extends Vapid | null>(
    env: E,
    dir: Directory,
    vapid: V,
    send?: Send,
  ): Delivery<V> => ({
    vapid,
    send,
    watch: { observe: observer() },
    apply: (entities) => dir.apply({ entities }, KERNEL),
    notice: async ({ person, sender, target, at, device }) => {
      let space = await dir.at(sender)
      return space
        ? lossNotice(env, dir, person, space, at, target, device)
        : []
    },
    report: (error, request) => caught(error, { request }),
  })

  let pushed: OperatorAlerts<E, C>['pushed'] = (
    env,
    dir,
    browsers,
    payload,
    { person, space, every },
  ) => {
    let vapid = vapidOf(env)
    if (!vapid) {
      throw refuse('push', 'Browser notifications are not switched on.')
    }
    return deliver(pushing(env, dir, vapid), browsers, payload, {
      person,
      sender: space.eid,
      every,
    })
  }

  let receipted: OperatorAlerts<E, C>['receipted'] = (
    env,
    dir,
    ticket,
    now,
    send,
  ) => receiptOf(pushing(env, dir, vapidOf(env), send), ticket, now)

  /**
   * The `operator_alert_read` and `operator_alert_answered` effects: row `eid`,
   * a notification or question the Operator told a person, was read,
   * dismissed or answered in the app, by `person` or by whoever answered it.
   * Its notification is taken away by tag, or by a visible replacement on
   * Safari. The installed icon's count is refreshed on both paths.
   */
  let unalert = async (
    env: E,
    store: Store,
    person: string | undefined,
    eid: string,
  ) => {
    let [row] = await store.g.get([eid])
    if (!row?.delivered) return
    let told = toldOf(row) ?? (row.decision ? { to: assignee(row) } : null)
    let to = person ?? told?.to
    if (!to || (told && told.to != to)) return
    let dir = host.directory(env)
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
    if (safari.length && (channel ?? await dir.alerts(to)) != 'push') {
      safari = []
    }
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
        throw Object.assign(refuse('push', error.message), {
          retry: error.retry,
        })
      }
      if (!(error instanceof Unpushed)) throw error
      caught(error, { request: 'dismiss operator alert' })
    }
  }

  /** The Operator's `notification_send` (operator-alerts.ts):
   * words for the person it works for, in their Updates and told to them the
   * way they chose (`alert`). */
  let notificationSend = (
    ctx: C,
    space: Space,
    store: Store,
    only?: NotifyingFor,
  ): Tool =>
    told(async ({ words, subject, about: named, via, from, key, seen }) => {
      // Told from an app's chat, it is about that app, which its link opens.
      let about = ctx.contentApp ?? named
      let { notification } = await import('./operator-updates.ts')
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
      let held = await untold(
        store,
        ctx,
        seen,
        [subject, words].filter(Boolean).join('\n\n'),
      )
      if (held) return held
      await store.g.apply([row], { trusted: true })
      let [kept] = await store.g.get([row.entity.eid])
      if (kept && await waitingContact(store, kept)) {
        return {
          notification: row.entity.eid,
          reaches: 'pending contact confirmation',
        }
      }
      // Looking at this conversation, they are sent nothing (`alert`), and the
      // answer says so rather than naming the way they would have been told.
      let now = await host.seen(ctx.env, ctx.person!, space.eid)
      if (now && reachBy(now) == 'tab') {
        return {
          notification: row.entity.eid,
          reaches: 'not sent: they are looking at this conversation',
        }
      }
      let route = await routeFor(ctx.dir, ctx.person)
      return { notification: row.entity.eid, reaches: route?.by ?? 'updates' }
    }, only)

  /** The Operator's `updates_dismiss` (operator-alerts.ts): the
   * archive mark the person's own Dismiss writes (operator-updates.ts
   * `updating`), written as the space's. A question is left to its answer. */
  let updatesDismiss = (ctx: C, space: Space, store: Store): Tool =>
    dismissing(async (eids) => {
      let [{ theirs }, { markAttention }] = await Promise.all([
        import('./operator-updates.ts'),
        import('@yaks/notify/attention'),
      ])
      let person = ctx.person!
      let dismissed: string[] = []
      let left: { update: string; why: string }[] = []
      for (let eid of eids) {
        let found = await theirs(store, person, space.eid, eid).catch(() =>
          null
        )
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

  return {
    alert,
    unalert,
    pushed,
    receipted,
    notificationSend,
    updatesDismiss,
  }
}
