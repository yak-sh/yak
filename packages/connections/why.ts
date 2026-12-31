/**
 * Why a person is asked to connect a service, as whoever draws the ask says
 * it: what the app does with the account, whose account it is, what access it
 * asks for and what happens without it. The asker's own words are the
 * `why{does, who, skipped}` worn by the app's `uses` link; where it left one
 * out, `reasonFor` says what is true of any app asking for that service.
 * What access is asked for is read off the scopes sent to the service, never
 * off the asker's words, so it cannot say less than the sign-in does.
 *
 * It reaches no storage and no seed data, so a page draws from it.
 *
 * @module
 */
import { once } from '@yaks/fp'
import type { Bundle, Comp } from '@yaks/graph'
import type { Integration } from './integrations.ts'
import { keyed } from './answers.ts'
import { type Field, loginFields } from './field.ts'
import { WHY } from './identity.ts'

/** What the asker says for the person: what the app does with it, who should
 * do it and with which account, and what happens if they skip it. */
export type Why = { does?: string; who?: string; skipped?: string }

/** A reason, for the app it names where it is one app's. */
export type Reason = Why & { app?: string }

let PARTS = ['does', 'who', 'skipped'] as const

let BOTH = once(() => new Intl.ListFormat('en', { type: 'conjunction' }))

/** The parts of `said` that say something, or undefined where none does. */
export let whyFrom = (said: unknown): Why | undefined => {
  let given = (said ?? {}) as Comp
  let parts = PARTS.flatMap((k) => {
    let words = typeof given[k] == 'string' ? given[k].trim() : ''
    return words ? [[k, words] as const] : []
  })
  return parts.length ? Object.fromEntries(parts) : undefined
}

/** What the entity `b` says of why it is asked for. */
export let whyOf = (b: Bundle | undefined): Why | undefined => whyFrom(b?.[WHY])

/**
 * Why `app` asks for `service`: the asker's words, and for each part it left
 * out what holds of any app asking.
 *
 * ```ts
 * import { reasonFor } from './why.ts'
 * import { equal } from '@yaks/testing'
 *
 * let reason = reasonFor(
 *   { does: 'Copies the Page’s new posts to the News page.' },
 *   { app: 'Website', service: 'Facebook' },
 * )
 * equal(reason.does, 'Copies the Page’s new posts to the News page.')
 * equal(
 *   reason.skipped,
 *   'The parts of Website that use Facebook won’t work until it is connected.',
 * )
 *
 * // A username and password are never called a key.
 * let site = reasonFor(undefined, {
 *   app: 'Ancestry',
 *   service: 'ArkivDigital',
 *   fields: [
 *     { name: 'username', label: 'Username or email' },
 *     { name: 'password', label: 'Password' },
 *   ],
 * })
 * equal(
 *   site.who,
 *   'Someone who can sign in to the ArkivDigital account Ancestry should use.',
 * )
 * ```
 */
export let reasonFor = (
  why: Why | undefined,
  { app, service, account, fields, each }: {
    app: string
    service: string
    /** the account it was connected as, for one to connect again */
    account?: string
    /** what a person fills in to connect it, for one connected that way rather
     * than by signing in at the service; empty where it is one key */
    fields?: Field[]
    /** each person who uses the app connects their own */
    each?: boolean
  },
): Reason => ({
  app,
  does: `Lets ${app} use ${each ? `your ${service} account` : service}.`,
  who: each
    ? `You, with your own ${service} account.`
    : fields && !loginFields(fields)
    ? `Someone who can provide ${
      fields.length > 1
        ? `the ${BOTH().format(fields.map((f) => f.label))}`
        : fields[0]?.label == 'Key'
        ? 'the API key'
        : `the ${fields[0]?.label.toLowerCase()}`
    }.`
    : account
    ? `Someone who can sign in to ${service} as ${account}.`
    : `Someone who can sign in to the ${service} account ${app} should use.`,
  skipped: each
    ? `The parts of ${app} that use ${service} won’t work for you.`
    : `The parts of ${app} that use ${service} won’t work until it is connected.`,
  ...why,
})

// What the scopes naming who signed in let an app read, at any provider.
let IDENTIFIES: Record<string, string> = {
  openid: 'See which account signed in',
  profile: 'See the account’s name and picture',
  email: 'See the account’s email address',
}

/** The scopes a sign-in asks a service for: the integration's own, and those
 * the connection asks for. */
let requested = (
  i: Pick<Integration, 'scopes' | 'broker'>,
  scopes: string[],
): string[] =>
  !scopes.length ? i.scopes ?? [] : i.broker && !i.broker.managed ? scopes : [
    ...new Set([
      ...(i.scopes ?? []).filter((s) => i.broker || s in IDENTIFIES),
      ...scopes,
    ]),
  ]

/**
 * What access connecting asks for, in plain words, one item each. A scope its
 * integration has no words for is not left out in silence: the list says that
 * the service's own page names more. Where none has words, there is nothing to
 * list.
 *
 * ```ts
 * import { accessOf } from './why.ts'
 * import { equal } from '@yaks/testing'
 *
 * let cal = {
 *   title: 'Cal',
 *   hosts: ['api.cal.test'],
 *   token: 'https://cal.test/token',
 *   scopes: ['read'],
 *   scope_labels: { read: 'See your events' },
 * }
 * equal(accessOf(cal, []), ['See your events'])
 * equal(accessOf(cal, ['read', 'write']), [
 *   'See your events',
 *   'More access, which Cal lists when you sign in',
 * ])
 * equal(accessOf(cal, ['write']).length, 0)
 * equal(accessOf({ ...cal, token: undefined }, []), [
 *   'An API key, sent only to api.cal.test',
 * ])
 * ```
 */
export let accessOf = (
  i:
    | Pick<
      Integration,
      | 'title'
      | 'scopes'
      | 'scope_labels'
      | 'token'
      | 'broker'
      | 'hosts'
      | 'fields'
      | 'secret_label'
    >
    | undefined,
  scopes: string[],
): string[] => {
  if (!i) return []
  if (keyed(i)) {
    let what = (i.fields?.length ?? 0) > 1
      ? i.fields!.map((f) => f.label).join(', ')
      : i.secret_label
      ? `A ${i.secret_label.toLowerCase()}`
      : 'An API key'
    let hosts = i.hosts ?? []
    return [hosts.length ? `${what}, sent only to ${hosts.join(', ')}` : what]
  }
  let service = i.title || 'the service'
  let asks = requested(i, scopes)
  let words = asks.map((s) => i.scope_labels?.[s] ?? IDENTIFIES[s])
  let known = [...new Set(words.filter((w): w is string => !!w))]
  if (words.every(Boolean) && known.length) return known
  return known.length
    ? [...known, `More access, which ${service} lists when you sign in`]
    : []
}
