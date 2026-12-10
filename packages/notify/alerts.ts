// Where an alert reaches a person away from the page they would read it on,
// and what it tells them. A person chooses how they are alerted
// (`operator_alerts{channel}`, one of `ALERTING`): a notification on each
// browser they allowed (@yaks/push), a text to the number they agreed to, an
// email, or nothing more than Updates. Where they are now changes that
// (`present`, whereabouts.ts `reachBy`), and a way that is gone falls back to
// the next (`routeOf`). What an alert tells is read off the row it is of
// (`toldOf`). Sending is the host's: this says only where and what.
import type { Bundle, Comp } from '@yaks/graph'
import { isSubscription, type Subscription, subscriptionEid } from '@yaks/push'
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
  | { by: 'push'; to: Subscription[] }
  | { by: 'text' | 'email'; to: string }
  | { by: 'discord'; to: D }

/** What a route is read from, for one person: the way they chose, the
 * number they agreed to texts at, their address, and the browsers they
 * allowed, each with when. */
export type Reads = {
  alerts(person: string): Promise<Alerting | null>
  texting(person: string): Promise<{ number: string } | null>
  emailAt(person: string): Promise<string | null>
  pushes(person: string): Promise<(Subscription & { since?: string })[]>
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
  pushes: Subscription[] = [],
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
    before.map(({ endpoint, keys }) => ({ endpoint, keys })),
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
 * page's `pushManager.subscribe` gave it. */
export let pushRow = (person: string, sub: unknown): Bundle => {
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
    },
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
      words: String(decision.question ?? '').trim(),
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
