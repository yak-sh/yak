// What a vault's export (@yaks/secrets/export) says of the keys in it. An
// export holds no graph, so a connection's service is read from the records
// the vault keeps beside its key (./limits.ts).

import type { Bundle, Eid } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import type { Sealed } from '@yaks/secrets'
import { probeOf } from './answers.ts'
import { fieldsOf, headersOf, valuesOf } from './field.ts'
import { CONNECTION, MINTED, MINTING } from './identity.ts'
import type { Integration } from './integrations.ts'
import { givenEid, limitsEid, type Reach } from './limits.ts'
import { hostsOf, permitted } from './mint.ts'

/** One key in a vault. */
export type Key = {
  eid: Eid
  /** its service's name for a connection, else its secret's */
  name: string
  /** its secret's own name, which no other key has */
  secret: string
  value?: string
  /** whether it is a connection's credential */
  connection: boolean
  /** what a connection's credential was given for */
  given?: Reach
  /** the only calls it may be sent on */
  calls?: string[]
}

/** The keys among a vault's rows, by name; the vault's own records are not
 * keys. */
export let keysIn = (rows: readonly (readonly [Eid, Sealed])[]): Key[] => {
  let all = new Map(rows)
  return rows.filter(([, s]) => !s.terms).map(([eid, s]): Key => {
    let secret = s.name ?? eid
    let connection = secret.startsWith(`${CONNECTION}:`)
    let was = connection ? all.get(givenEid(eid)) : undefined
    let given = was?.handle == s.handle
      ? was?.terms as Reach | undefined
      : undefined
    let calls = connection ? all.get(limitsEid(eid))?.terms?.calls : undefined
    return {
      eid,
      name: given?.integration ?? secret,
      secret,
      connection,
      ...s.value ? { value: s.value } : {},
      ...given ? { given } : {},
      ...Array.isArray(calls) ? { calls: calls.map(String) } : {},
    }
  }).sort((a, b) =>
    a.name.localeCompare(b.name) || a.secret.localeCompare(b.secret)
  )
}

/** The key each of `names` means. A service with several keys is asked for by
 * the secret's name instead. */
export let chosen = (keys: Key[], names: string[]): Key[] => {
  let same = (a: string, b: string) => a.toLowerCase() == b.toLowerCase()
  return [
    ...new Set(names.map((name) => {
      let found = keys.filter((k) => same(k.secret, name))
      if (!found.length) found = keys.filter((k) => same(k.name, name))
      if (!found.length) {
        throw new Refused(
          `The export holds no ${name}. It holds: ${
            [...new Set(keys.map((k) => k.name))].join(', ') || 'no keys'
          }`,
        )
      }
      if (found.length > 1) {
        throw new Refused(
          `The export holds ${found.length} keys for ${name}. Name one:\n` +
            found.map((k) =>
              `  ${k.secret}${
                k.calls ? `, only for ${k.calls.join(', ')}` : ''
              }`
            ).join('\n'),
        )
      }
      return found[0]
    })),
  ]
}

/** The several fields a key is kept as, or undefined for one kept whole. */
export let fieldsIn = (value = ''): Record<string, string> | undefined => {
  if (!value.trimStart().startsWith('{')) return undefined
  try {
    let all = JSON.parse(value) as Record<string, unknown>
    return Object.values(all).every((v) => typeof v == 'string')
      ? all as Record<string, string>
      : undefined
  } catch {
    return undefined
  }
}

/**
 * Whether a connection's value is a sign-in's grant rather than a key.
 *
 * ```ts
 * import { signIn } from './exported.ts'
 * import { equal } from '@yaks/testing'
 *
 * equal(signIn('{"access_token":"a","expires_at":1}'), true)
 * equal(signIn('{"access_key_id":"a","secret_key":"b"}'), false)
 * equal(signIn('sk-1'), false)
 * ```
 */
export let signIn = (value = ''): boolean => {
  if (!value.trimStart().startsWith('{')) return false
  try {
    let all = JSON.parse(value)
    return ['access_token', 'refresh_token', 'broker'].some((k) => k in all)
  } catch {
    return false
  }
}

/** The request that tries a key from an export, by its integration's check:
 * only to a host the key was given for, and only a call it is limited to.
 * Undefined where there is none, and for a sign-in, whose token may have been
 * renewed since, and a key of several fields that name no header. `row` is its
 * connection now. */
export let trying = (
  k: Key,
  i?: Integration,
  row?: Bundle,
): Request | undefined => {
  let to = probeOf(i)
  if (!i || !to || !k.value || !k.given || k.given.integration != i.name) return
  if (signIn(k.value)) return
  let fields = fieldsOf(i)
  let headers = headersOf(fields, valuesOf(fields, k.value))
  if (!headers) return
  let { host, protocol } = new URL(to.url)
  let may = row?.[MINTED] || row?.[MINTING]
    ? hostsOf(i, row).filter((h) => k.given!.hosts.includes(h))
    : [...k.given.hosts, ...k.given.endpoints]
  if (protocol != 'https:' || !may.includes(host)) return
  let req = new Request(to.url, {
    method: to.method,
    headers,
    redirect: 'manual',
  })
  return k.calls && !permitted(k.calls, req) ? undefined : req
}
