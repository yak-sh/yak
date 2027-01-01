// Where an alert reaches a person away from the page they would read it on,
// and what it tells them. A person chooses how they are alerted
// (`operator_alerts{channel}`, one of `ALERTING`): a notification on each
// browser they allowed (@yaks/push), a text to the number they agreed to, an
// email, or nothing more than Updates. Where they are now changes that
// (`present`, whereabouts.ts `reachBy`), and a way that is gone falls back to
// the next (`routeOf`). What an alert tells is read off the row it is of
// (`toldOf`). `delivered` sends it the way found, falling back from a way
// that refused it to the next, through the senders its host gives; nothing
// here names a provider.
import type { Bundle, Comp } from '@yaks/graph'
import {
  deviceEid,
  isDevice,
  isSubscription,
  subscriptionEid,
  type Target,
  Unpushed,
} from '@yaks/push'
import { CallError } from '@yaks/tools/errors'
import type { Reach } from './whereabouts.ts'

/** The ways a person may choose to be alerted. */
export let ALERTING = ['push', 'text', 'email', 'updates'] as const
export type Alerting = typeof ALERTING[number]
/** A way an alert goes: one a person may choose, or Discord, where they are
 * written to while they are on it and away from yaks.app. */
export type Way = Alerting | 'discord'
/** Where one alert goes: the browsers allowed, a number agreed to, an
 * address, or their account on a chat platform (`D`, the host's). */
export type Route<D = unknown> =
  | { by: 'push'; to: Target[] }
  | { by: 'text' | 'email'; to: string }
  | { by: 'discord'; to: D }

/** What a route is read from, for one person: the way they chose, the
 * number they agreed to texts at, their address, and the browsers and phone
 * apps they allowed, each with when. */
export type Reads = {
  alerts(person: string): Promise<Alerting | null>
  texting(person: string): Promise<{ number: string } | null>
  emailAt(person: string): Promise<string | null>
  pushes(person: string): Promise<(Target & { since?: string })[]>
}

// What each choice falls back to when it is gone, in order.
let ORDER = {
  push: ['push', 'text', 'email'],
  text: ['text', 'email', 'push'],
  email: ['email', 'text', 'push'],
} as const

/**
 * Where an alert reaches a person: the way they chose, else by text when they
 * agreed to texts and by email when not. When the way chosen is gone (every
 * browser took back its subscription, texts stopped, no address) it goes the
 * next way; only in Updates, nowhere.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { routeOf } from '@yaks/notify/alerts'
 * let ana = { number: '+12695550142' }
 * let tab = { endpoint: 'https://push.example/1', keys: { p256dh: '', auth: '' } }
 * equal(routeOf(null, ana, 'ana@bot.yak.sh'), { by: 'text', to: ana.number })
 * equal(routeOf(null, null, 'ana@bot.yak.sh'), { by: 'email', to: 'ana@bot.yak.sh' })
 * equal(routeOf('email', ana, 'ana@bot.yak.sh')?.by, 'email')
 * equal(routeOf('text', null, 'ana@bot.yak.sh')?.by, 'email')
 * equal(routeOf('push', ana, 'ana@bot.yak.sh', [tab]), { by: 'push', to: [tab] })
 * equal(routeOf('push', ana, 'ana@bot.yak.sh')?.by, 'text')
 * equal(routeOf('updates', ana, 'ana@bot.yak.sh'), null)
 * equal(routeOf(null, null, null), null)
 * ```
 */
export let routeOf = (
  chosen: Alerting | null,
  texting: { number: string } | null,
  email: string | null,
  pushes: Target[] = [],
  except?: Way,
): Route<never> | null => {
  let wanted = chosen ?? (texting ? 'text' : 'email')
  if (wanted == 'updates') return null
  let ways: Record<string, Route<never> | null> = {
    push: pushes.length ? { by: 'push', to: pushes } : null,
    text: texting ? { by: 'text', to: texting.number } : null,
    email: email ? { by: 'email', to: email } : null,
  }
  return ORDER[wanted].filter((way) => way != except).map((way) => ways[way])
    .find(Boolean) ?? null
}

/** Where an alert written at `at` reaches `person` now, as `reads` has them
 * and as where they are changes it (`present`): on Discord, `direct` where
 * their account there is reached, else the way they chose. A browser allowed
 * after it was written is not told it: turning alerts on brings what happens
 * next, never what was already owed. `except` skips a channel that refused
 * this alert. */
export let routeFor = async <D = never>(
  reads: Reads,
  person: string,
  at?: string,
  except?: Way,
  reach?: Reach,
  direct?: D,
): Promise<Route<D> | null> => {
  let [chosen, texting, email, pushes] = await Promise.all([
    reads.alerts(person),
    reads.texting(person),
    reads.emailAt(person),
    reads.pushes(person),
  ])
  let before = at ? pushes.filter((b) => !b.since || b.since <= at) : pushes
  let way = present(chosen, reach)
  if (way == 'discord' && direct && except != 'discord') {
    return { by: 'discord', to: direct }
  }
  return routeOf(
    way == 'discord' ? chosen : way,
    texting,
    email,
    before.map(({ since: _, ...target }) => target),
    except,
  )
}

/**
 * The way chosen, as where the person is now changes it (whereabouts.ts
 * `reachBy`): looking at this Operator's tab, nothing is sent, as the tab
 * shows it; with the tab in the background or elsewhere on yaks.app, a
 * browser notification first; on Discord and away from yaks.app, a direct
 * message there. Someone who chose Updates alone is never sent anything.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { present } from '@yaks/notify/alerts'
 * equal(present('text', 'tab'), 'updates')
 * equal(present('text', 'notification'), 'push')
 * equal(present('updates', 'notification'), 'updates')
 * equal(present('email', 'usual'), 'email')
 * equal(present(null, 'discord'), 'discord')
 * equal(present('updates', 'discord'), 'updates')
 * ```
 */
export let present = (
  chosen: Alerting | null,
  reach?: Reach,
): Way | null =>
  chosen == 'updates' || reach == 'tab'
    ? 'updates'
    : reach == 'notification'
    ? 'push'
    : reach == 'discord'
    ? 'discord'
    : chosen

/** The row keeping how `person` chose to be alerted. */
export let alertsRow = (person: string, channel: string): Bundle => {
  if (!(ALERTING as readonly string[]).includes(channel)) {
    throw new CallError(
      'arguments',
      'Choose a browser notification, text, email or Updates only.',
    )
  }
  return { entity: { eid: person }, operator_alerts: { channel } }
}

/** The row keeping that `person` answered Not now, `at`, to alerts offered
 * on a device; it is not offered them again. */
export let declinedRow = (person: string, at: string): Bundle => ({
  entity: { eid: person },
  operator_alerts: { declined: at },
})

/** The row keeping a browser `person` allowed notifications on, as the
 * page's `pushManager.subscribe` gave it, or a phone app, as its push
 * registration gave it (`deviceRow`). */
export let pushRow = (person: string, sub: unknown): Bundle => {
  if (isDevice(sub)) return deviceRow(person, sub)
  if (!isSubscription(sub)) {
    throw new CallError(
      'arguments',
      'That browser gave no subscription to push to.',
    )
  }
  return {
    entity: { eid: subscriptionEid(sub.endpoint) },
    push_subscription: {
      person,
      endpoint: sub.endpoint,
      p256dh: sub.keys.p256dh,
      auth: sub.keys.auth,
      declarative: sub.declarative === true,
    },
    push_loss: null,
  }
}

/** The row keeping a phone app `person` allowed notifications on: its
 * token as the app's push registration gave it, and which app it is. A
 * phone saying it again on its next launch is the same row, its loss
 * forgotten.
 *
 * ```ts
 * import { equal, throws } from '@yaks/testing'
 * import { deviceRow } from '@yaks/notify/alerts'
 * let token = 'ExponentPushToken[abc]'
 * equal(deviceRow('ana', { token, app: 'yaks-app 1.0' }).push_device, {
 *   person: 'ana',
 *   token,
 *   app: 'yaks-app 1.0',
 * })
 * await throws(() => deviceRow('ana', { token: 'x' }))
 * ```
 */
export let deviceRow = (person: string, said: unknown): Bundle => {
  if (!isDevice(said)) {
    throw new CallError('arguments', 'That phone gave no token to push to.')
  }
  let app = (said as { app?: unknown }).app
  return {
    entity: { eid: deviceEid(said.token) },
    push_device: {
      person,
      token: said.token,
      ...typeof app == 'string' && app ? { app: app.slice(0, 80) } : {},
    },
    push_loss: null,
  }
}

/** An alert's subject: its first line, cut to a glance (60 characters).
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { subjectOf } from '@yaks/notify/alerts'
 * equal(subjectOf('\n  Recipes: fixed  \nIt prints again.'), 'Recipes: fixed')
 * equal(subjectOf('x'.repeat(80)).length, 60)
 * ```
 */
export let subjectOf = (words: string): string => {
  let line = words.split('\n').map((l) => l.trim()).find(Boolean) ?? ''
  return line.length > 60 ? line.slice(0, 59).trimEnd() + '…' : line
}

/** Where on a person's Updates the row `eid` waiting on them is. */
export let askAnchor = (eid: string): string => `ask-${eid}`

/**
 * Where pressing an alert opens: the person's conversation, or their Updates
 * at what it is about where it names something (`askAnchor`).
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { openAt } from '@yaks/notify/alerts'
 * let [chat, updates] = ['https://yaks.app/ana', 'https://yaks.app/ana/updates']
 * equal(openAt(chat, updates, 'e1'), `${updates}#ask-e1`)
 * equal(openAt(chat, updates), chat)
 * ```
 */
export let openAt = (
  conversation: string,
  updates: string,
  about?: string,
): string => about ? `${updates}#${askAnchor(about)}` : conversation

let part = (row: Bundle, name: string) => row[name] as Comp | undefined

/** What one alert tells `to`: its words, the line naming what happened,
 * what it tells of, and whether it asks them something to answer. */
export type Told = {
  to: string
  words: string
  subject?: string
  about?: string
  asks?: boolean
}

/** A question in full: what it asks, then its body. */
export let asked = (row: Bundle): string =>
  [part(row, 'decision')?.question, part(row, 'doc')?.body]
    .map((s) => String(s ?? '').trim()).filter(Boolean).join('\n\n')

/** What an alert tells, read off the row it is of: a notification's words
 * to whom it names, or a decision's question to the person it is assigned
 * to (`asks`, opened at it in their Updates, where it is answered); nothing
 * for a decision already answered.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { toldOf } from '@yaks/notify/alerts'
 * equal(toldOf({
 *   entity: { eid: 'n' },
 *   notification: { to: 'ana', about: 'app' },
 *   doc: { title: 'Recipes: fixed', body: 'It prints again.' },
 * }), { to: 'ana', words: 'It prints again.', subject: 'Recipes: fixed', about: 'app' })
 * let ask = {
 *   entity: { eid: 'd' },
 *   task: {},
 *   doc: { title: 'Email bo@x.com?' },
 *   decision: { question: 'Email bo@x.com?', choices: [] },
 *   filed: { assignee: 'ana' },
 * }
 * equal(toldOf(ask), { to: 'ana', words: 'Email bo@x.com?', asks: true })
 * equal(toldOf({ ...ask, decided: { choice: 'Approve' } }), null)
 * ```
 */
export let toldOf = (row: Bundle): Told | null => {
  let note = part(row, 'notification'), doc = part(row, 'doc')
  let decision = part(row, 'decision')
  if (decision) {
    if (row.decided || row.cancelled || row.completed) return null
    return {
      to: String(part(row, 'filed')?.assignee ?? ''),
      words: asked(row),
      asks: true,
    }
  }
  let subject = String(doc?.title ?? '').trim()
  let about = String(note?.about ?? '')
  return {
    to: String(note?.to ?? ''),
    words: String(doc?.body ?? '').trim(),
    ...subject ? { subject } : {},
    ...about ? { about } : {},
  }
}

/** One alert on its way: what it tells (`Told`), the row it is of and its
 * eid, when it was written, and the links its host gives it: where pressing
 * it opens (`open`), their Updates, and, for what asks them, where it is
 * answered (`answer`). */
export type Note = Told & {
  id: string
  row: Bundle
  at?: string
  open: string
  updates: string
  answer?: string
}

/** How a host sends an alert each way. `push` says whether any browser took
 * it and throws `Unpushed` when the push service refused; `chat` says
 * whether the person's account there took `words`; `text` says whether it
 * sent `words`, false where no phone can text yet, and throws where sending
 * failed; `email` gives back the rows that write the letter carrying it. */
export type Senders<D> = {
  push(to: Target[], note: Note): Promise<boolean>
  chat(to: D, words: string, note: Note): Promise<boolean>
  text(to: string, words: string, note: Note): Promise<boolean>
  email(to: string, note: Note): Promise<Bundle[]>
}

/** The host of one alert's delivery: its senders, where it goes once a way
 * refused it (`routeFor` with `except`), whether a failure stays owed for the
 * pool to retry (`owed`, an outage), and where an unexpected one is
 * reported. */
export type Teller<D> = Senders<D> & {
  next(except: Way): Promise<Route<D> | null>
  owed(error: unknown): boolean
  report(error: unknown, way: Way): void
}

// Its subject over its words, as a text or a chat message says it.
let said = ({ subject, words }: Note) =>
  subject ? `${subject}\n\n${words}` : words

/** The most UTF-16 units a text alert's words take before they are cut short
 * with a link to the whole. Carriers join at most ten segments into one text
 * (Telnyx refuses more, 40302), 67 units each once the words need more than
 * GSM's characters, as a sign-off's dash does: 670 in all, which leaves room
 * for the link, the sign-off and the longer sign-in links a host makes of
 * links. */
export let TEXT_MOST = 160

/**
 * `words` as a text alert says them: whole when they fit in `most` UTF-16
 * units, else cut at a word before it and ended with an ellipsis.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { shortened } from '@yaks/notify/alerts'
 * equal(shortened('Fixed.'), 'Fixed.')
 * equal(shortened('one two three', 10), 'one two…')
 * equal(shortened('🙏'.repeat(400)).length <= 160, true)
 * ```
 */
export let shortened = (words: string, most = TEXT_MOST): string => {
  if (words.length <= most) return words
  let cut = ''
  for (let c of words) {
    if (cut.length + c.length > most - 1) break
    cut += c
  }
  let space = cut.search(/\s\S*$/)
  return `${(space > cut.length / 2 ? cut.slice(0, space) : cut).trimEnd()}…`
}

/** An alert sent along `route`: the way that took it, or the rows writing
 * the letter that carries it. When every browser allowed is gone, the chat
 * platform will not take it, or no phone can text yet, it goes the way they
 * are reached next. */
export let tell = async <D>(
  host: Teller<D>,
  route: Route<D>,
  note: Note,
): Promise<Bundle[] | Way> => {
  let again = async (from: Way, gone: string, refused?: unknown) => {
    let next = await host.next(from)
    if (next) return tell(host, next, note)
    throw refused ?? new CallError('gone', gone)
  }
  if (route.by == 'push') {
    let refused: Unpushed | undefined
    try {
      if (await host.push(route.to, note)) return route.by
    } catch (error) {
      if (!(error instanceof Unpushed)) throw error
      refused = error
    }
    return again(
      'push',
      'No browser they allowed takes notifications now.',
      refused,
    )
  }
  if (route.by == 'discord') {
    if (await host.chat(route.to, `${said(note)}\n\n${note.open}`, note)) {
      return route.by
    }
    return again(
      'discord',
      'Discord would not take it, and they chose no other way.',
    )
  }
  if (route.by == 'text') {
    // Cut short, it links to the whole: where it is answered, or where it
    // opens.
    let whole = said(note), words = shortened(whole)
    let link = note.answer
      ? `Answer it here: ${note.answer}`
      : words != whole && note.open
      ? `Read it all: ${note.open}`
      : ''
    let sent = await host.text(
      route.to,
      link ? `${words}\n\n${link}` : words,
      note,
    )
    if (sent) return route.by
    return again(
      'text',
      'No phone can text them now, and they have no other way.',
    )
  }
  return host.email(route.to, note)
}

/** The rows an alert's delivery leaves: `delivered` with the way that took
 * it on its row, the letter that carries it, or `bounced` with why. A push
 * service's refusal it may retry is thrown as a `push` CallError carrying its
 * `retry`, and an outage the host owes (`owed`) is thrown on, both for the
 * pool to try again; anything else unexpected is reported too.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { delivered, type Teller } from '@yaks/notify/alerts'
 * let host: Teller<never> = {
 *   push: async () => false,
 *   chat: async () => false,
 *   text: async () => true,
 *   email: async () => [],
 *   next: async () => ({ by: 'text', to: '+12695550142' }),
 *   owed: () => false,
 *   report: () => {},
 * }
 * let row = { entity: { eid: 'n' } }
 * let note = { to: 'ana', words: 'Fixed.', id: 'n', row, open: '', updates: '' }
 * let tab = { endpoint: 'https://push.example/1', keys: { p256dh: '', auth: '' } }
 * let push = { by: 'push' as const, to: [tab] }
 * let [sent] = await delivered(host, push, note, '2000')
 * equal(sent.delivered, { at: '2000', channel: 'text' })
 * let [gone] = await delivered({ ...host, next: async () => null }, push, note)
 * equal(gone.bounced, { reason: 'No browser they allowed takes notifications now.' })
 * let mute = { ...host, text: async () => false, next: async () => null }
 * let [unsent] = await delivered(mute, { by: 'text', to: '+12695550142' }, note)
 * equal(unsent.bounced, { reason: 'No phone can text them now, and they have no other way.' })
 * ```
 */
export let delivered = async <D>(
  host: Teller<D>,
  route: Route<D>,
  note: Note,
  at: string = new Date().toISOString(),
): Promise<Bundle[]> => {
  try {
    let reached = await tell(host, route, note)
    return typeof reached != 'string' ? reached : [{
      entity: note.row.entity,
      delivered: { at, channel: reached },
    }]
  } catch (error) {
    if (host.owed(error)) throw error
    if (error instanceof Unpushed && error.retry) {
      throw Object.assign(new CallError('push', error.message), {
        retry: error.retry,
      })
    }
    if (!(error instanceof CallError) && !(error instanceof Unpushed)) {
      host.report(error, route.by)
    }
    let reason = error instanceof Error ? error.message : String(error)
    return [{ entity: note.row.entity, bounced: { reason } }]
  }
}
