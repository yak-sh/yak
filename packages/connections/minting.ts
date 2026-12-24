// Minting: a new, narrower credential made from a connection, by what its
// service's integration says (./mint.ts). Any connection can be the one a
// service mints from, a pasted key or a sign-in, once a person says what it may
// mint (`allowMinting`). A caller names what it needs (`mintToken`) and is answered with a
// connection, never the value.
//
// What a person allows is kept in the vault beside the key, at an address no
// graph write reaches and in a field the secrets plugin never writes, and is
// read from there for every mint. The graph's `minting` is a copy to read.

import type { Bundle, Eid } from '@yaks/graph'
import type { Place } from '@yaks/host/keepers'
import { line } from '@yaks/query'
import { handle, reveal } from '@yaks/secrets'
import { CallError } from '@yaks/tools/errors'
import { span, when } from '@yaks/wake'
import { holds, reasonOf } from './answers.ts'
import { type Ctx, fresh, placesOf, sending } from './connections.ts'
import { CONNECTION, MINTED, MINTING } from './identity.ts'
import { type Integration, known } from './integrations.ts'
import {
  boundsEid,
  callable,
  limiting,
  reachOf,
  recordGiven,
  VAULTED,
} from './limits.ts'
import {
  at,
  filled,
  type Mint,
  narrows,
  type Permissions,
  rendered,
  requested,
  wayOf,
} from './mint.ts'

/** What a person lets be minted from a connection. */
export type Minting = {
  /** the accounts, or the service's own resources, a token may reach */
  accounts: string[]
  /** the permissions it may hold, in the service's words */
  permissions: string[]
  /** the longest it may live: `90d` */
  longest?: string
  /** the hosts it may be sent to; the integration's where none are named */
  hosts?: string[]
  /** the only calls it may be sent on, `METHOD url` with a `{slot}` for each
   * segment that varies; every call where none are named */
  calls?: string[]
  /** each send waits for the owner's approval */
  tap?: boolean
  /** the way it mints, of the ones its integration names */
  way?: string
}

/** A credential somebody asks to be minted. */
export type Ask = {
  /** the connection it is minted from */
  from: Eid
  /** what it is for, which names it at the service */
  for: string
  permissions: string[]
  accounts: string[]
  /** a delay or an instant; the longest allowed when omitted */
  expires?: string
  hosts?: string[]
  /** the only calls it may be sent on; all the owner allows when omitted */
  calls?: string[]
  keep?: Place[]
}

let BOUNDS = [
  'accounts',
  'permissions',
  'longest',
  'hosts',
  'calls',
  'tap',
  'way',
] as const

// The longest name every service here takes (Resend's 50).
let NAME = 50

let words = (v: unknown, name: string): string[] => {
  let out = Array.isArray(v)
    ? v.map((x) => typeof x == 'string' ? x.trim() : '')
    : []
  if (!out.length || out.some((x) => !x)) {
    throw new CallError(name, `${name} is a list naming at least one`)
  }
  return [...new Set(out)]
}

let within = (asked: string[], allowed: string[], name: string) => {
  let over = asked.filter((x) => !allowed.includes(x))
  if (over.length) {
    throw new CallError(
      name,
      `${over.join(', ')} is outside what this connection may mint: ${name} ` +
        `are ${allowed.join(', ')}`,
    )
  }
  return asked
}

/** What a person said may be minted, checked against how the service mints. */
export let bounded = (
  i: Integration,
  said: Record<string, unknown>,
): Minting => {
  let m = i.mint
  let title = i.title || i.name
  if (!m) throw new CallError('mints', `${title} mints no tokens`)
  let odd = Object.keys(said).filter((k) =>
    !(BOUNDS as readonly string[]).includes(k)
  )
  if (odd.length) {
    throw new CallError(
      'mints',
      `${odd.join(', ')} is not a bound; the bounds are ${BOUNDS.join(', ')}`,
    )
  }
  if (said.way != null && !m.ways?.[String(said.way)]) {
    throw new CallError(
      'way',
      `${title} mints by ${Object.keys(m.ways ?? {}).join(', ') || 'one way'}`,
    )
  }
  if (m.expires) {
    if (typeof said.longest != 'string' || !span(said.longest)) {
      throw new CallError('longest', 'longest is a length of time, like 90d')
    }
  } else if (said.longest != null) {
    throw new CallError(
      'longest',
      `${title}'s tokens never expire, so none can be held to a longest`,
    )
  }
  let hosts = said.hosts == null
    ? undefined
    : within(words(said.hosts, 'hosts'), i.hosts, 'hosts')
  return {
    accounts: words(said.accounts, 'accounts'),
    permissions: words(said.permissions, 'permissions'),
    ...m.expires ? { longest: String(said.longest) } : {},
    ...hosts ? { hosts } : {},
    ...said.calls == null
      ? {}
      : { calls: callable(said.calls, hosts ?? i.hosts) },
    ...said.tap === true ? { tap: true } : {},
    ...said.way == null ? {} : { way: String(said.way) },
  }
}

let connectionAt = async (c: Ctx, eid: Eid): Promise<Bundle> => {
  let [b] = await c.graph.read(line`.entity.eid=${eid}&.${CONNECTION}&*`)
  if (!b) throw new CallError('from', `no connection ${eid}`)
  return b
}

let through = async (c: Ctx, b: Bundle) =>
  await known(
    c.graph.read,
    String((b[CONNECTION] as { integration?: string }).integration),
  )

/** Let a connection mint within these bounds, replacing any it had. It is the
 * owner's act alone: a host calls it where the owner gave the credential, or
 * has checked it is them, and `c.graph` writes trusted. */
export let allowMinting = async (
  c: Ctx,
  connection: Eid,
  said: Record<string, unknown>,
): Promise<Bundle[]> => {
  let i = await through(c, await connectionAt(c, connection))
  if (!i) throw new CallError('mints', 'the connection has no integration')
  let bounds = bounded(i, said)
  await c.vault.seal(boundsEid(connection), {
    name: `${MINTING}:${connection}`,
    handle: handle(),
    terms: { ...bounds, integration: i.name },
  })
  return c.graph.apply([{
    entity: { eid: connection },
    [MINTING]: Object.fromEntries(BOUNDS.map((k) => [k, bounds[k] ?? null])),
  }])
}

// What the vault says a connection may mint. None once it goes through
// another integration than the one its owner was asked about.
let boundsOf = async (
  c: Ctx,
  connection: Eid,
  i: Integration,
): Promise<Minting | undefined> => {
  let terms = (await c.vault.read(boundsEid(connection)))?.terms
  return terms?.integration == i.name ? terms as unknown as Minting : undefined
}

let expiry = (
  m: Mint,
  bounds: Minting,
  asked: string | undefined,
  now: number,
): string | undefined => {
  if (!m.expires) {
    if (asked == null) return undefined
    throw new CallError('expires', 'the service gives its tokens no expiry')
  }
  let last = now + (span(bounds.longest ?? '') ?? 0)
  let t = asked == null ? last : when(asked, now)
  if (t == null || t <= now) {
    throw new CallError('expires', 'expires is a delay (7d) or a later instant')
  }
  if (t > last) {
    throw new CallError(
      'expires',
      `this connection mints for ${bounds.longest} at the longest`,
    )
  }
  return new Date(t).toISOString().replace(/\.\d+Z$/, 'Z')
}

type Granted = { value: unknown; scopes: string[] }

// Each permission asked for, as the service takes it.
let granted = async (
  c: Ctx,
  from: Eid,
  p: Permissions,
  asked: string[],
  account: string,
): Promise<Granted[]> => {
  let as = (value: unknown) =>
    p.as === undefined ? value : rendered(p.as, { $value: value })
  let unknown = (word: string) =>
    new CallError('permissions', `the service has no permission ${word}`)
  if (!p.list) {
    return asked.map((word) => {
      if (!Object.hasOwn(p.words ?? {}, word)) throw unknown(word)
      return { value: as(p.words![word]), scopes: [] }
    })
  }
  let res = await sending(c, from, requested(p.list, { account }), {
    minting: true,
  })
  if (!res.ok) {
    throw new CallError(
      'service',
      `the service would not list its permissions: ${await reasonOf(res)}`,
    )
  }
  let rows = at(await res.json(), p.rows!)
  return asked.map((word) => {
    let found = (Array.isArray(rows) ? rows : [])
      .filter((r) => at(r, p.word!) == word || at(r, p.value!) == word)
    if (!found.length) throw unknown(word)
    if (found.length > 1) {
      throw new CallError(
        'permissions',
        `the service has several permissions named ${word}; allow and ask ` +
          `for one by its id: ${found.map((r) => at(r, p.value!)).join(', ')}`,
      )
    }
    let scopes = p.scopes ? at(found[0], p.scopes) : []
    return {
      value: as(at(found[0], p.value!)),
      scopes: Array.isArray(scopes) ? scopes.map(String) : [],
    }
  })
}

// A resource template for every account: its keys and values name each.
let reaching = (template: unknown, accounts: string[]): unknown =>
  Object.assign(
    {},
    ...accounts.map((account) =>
      JSON.parse(filled(JSON.stringify(template), {
        account: JSON.stringify(account).slice(1, -1),
      }))
    ),
  )

// What the template's slots stand for.
let slotsOf = (
  m: Mint,
  held: Granted[],
  a: { name: string; accounts: string[]; expires?: string },
): Record<string, unknown> => {
  let base = { $name: a.name, $expires: a.expires }
  let values = (g: Granted[]) =>
    m.permissions.one ? g[0].value : g.map((x) => x.value)
  let { resources } = m
  if (typeof resources == 'string') {
    return {
      ...base,
      $permissions: values(held),
      $resources: filled(resources, { account: a.accounts[0] }),
    }
  }
  let by = new Map<string, Granted[]>()
  for (let g of held) {
    let scope = g.scopes.find((s) => Object.hasOwn(resources, s))
    if (!scope) {
      throw new CallError(
        'permissions',
        'a permission asked for is not one an account can be named for',
      )
    }
    by.set(scope, [...by.get(scope) ?? [], g])
  }
  return {
    ...base,
    $scopes: [...by].map(([scope, g]) => ({
      $permissions: values(g),
      $resources: reaching(resources[scope], a.accounts),
    })),
  }
}

/** Mint a credential within what `from` may mint, keep it in the vault as a
 * new connection of the same owner through the same integration, and answer
 * that connection. `c.graph` writes trusted, since clients only read `minted`.
 * A token minted and then not kept is revoked. */
export let mintToken = async (c: Ctx, a: Ask): Promise<Bundle> => {
  let from = await connectionAt(c, a.from)
  let i = await through(c, from)
  if (!i?.mint) {
    throw new CallError(
      'from',
      `${i?.title || i?.name || 'its service'} mints no tokens`,
    )
  }
  let bounds = await boundsOf(c, a.from, i)
  if (!bounds) {
    throw new CallError(
      'access',
      'its owner has not said what this connection may mint. They say it as ' +
        `they give the key: yak auth ${i.name} --key --mints '{…}'`,
    )
  }
  if (bounds.tap) {
    throw new CallError(
      'access',
      'its owner approves each mint, and approving is not available yet',
    )
  }
  if (!holds(from)) {
    throw new CallError('missing', `${i.name} holds no credential yet`)
  }
  let m = wayOf(i.mint, bounds.way)
  let purpose = String(a.for ?? '').trim()
  if (!purpose) throw new CallError('for', 'say what the credential is for')
  let permissions = within(
    words(a.permissions, 'permissions'),
    bounds.permissions,
    'permissions',
  )
  let accounts = within(
    words(a.accounts, 'accounts'),
    bounds.accounts,
    'accounts',
  )
  let reach = bounds.hosts ?? await reachOf(c.vault, i, from)
  let hosts = a.hosts == null
    ? reach
    : within(words(a.hosts, 'hosts'), reach, 'hosts')
  if (
    accounts.length > 1 &&
    (typeof m.resources == 'string' || m.create.includes('{account}'))
  ) {
    throw new CallError('accounts', 'one token reaches one account here')
  }
  if (permissions.length > 1 && m.permissions.one) {
    throw new CallError('permissions', 'one token holds one permission here')
  }
  let expires = expiry(m, bounds, a.expires, (c.now ?? Date.now)())
  let calls = a.calls == null ? bounds.calls : callable(a.calls, hosts)
  let over = bounds.calls
    ? calls!.filter((call) => !narrows(bounds.calls!, call))
    : []
  if (over.length) {
    throw new CallError(
      'calls',
      `${over.join(', ')} is outside what this connection may mint: calls ` +
        `are ${bounds.calls!.join(', ')}`,
    )
  }
  let keep = placesOf(a.keep)
  if (calls && keep.length) {
    throw new CallError('keep', VAULTED)
  }
  let owner = String((from[CONNECTION] as { owner?: string }).owner)
  await c.admit?.(owner)
  let account = accounts[0]
  let held = await granted(c, a.from, m.permissions, permissions, account)
  let res = await sending(
    c,
    a.from,
    requested(
      m.create,
      { account },
      rendered(
        m.body,
        slotsOf(m, held, {
          name: purpose.slice(0, NAME),
          accounts,
          expires,
        }),
      ),
    ),
    { minting: true },
  )
  if (!res.ok) {
    throw new CallError(
      'service',
      `${i.title || i.name} minted nothing: ${await reasonOf(res)}`,
    )
  }
  // What it answered is never said in an error: it may hold the token.
  let answer = await res.json().catch(() => undefined)
  let value = at(answer, m.value)
  let id = at(answer, m.id)
  let revoke = async () => {
    if (typeof id != 'string') return
    let gone = await sending(c, a.from, requested(m.revoke, { account, id }), {
      minting: true,
    })
    await gone.body?.cancel()
    if (!gone.ok) {
      throw new Error(`token ${id} was not revoked (${gone.status})`)
    }
  }
  let undo = () => revoke().catch((e) => c.report?.(e))
  if (typeof value != 'string' || !value || typeof id != 'string') {
    await undo()
    throw new Error(`${i.name} answered a mint with no token or no id`)
  }
  let made = fresh(owner, i.name, [])
  let { eid } = made.entity
  let name = String((made.secret as { name: string }).name)
  try {
    let limited = calls && await limiting(c.vault, eid, calls)
    await c.graph.apply([{
      ...limited,
      ...made,
      [CONNECTION]: {
        ...made[CONNECTION] as object,
        ...keep.length ? { keep } : {},
      },
      secret: { name, value },
      [MINTED]: {
        from: a.from,
        id,
        permissions,
        accounts,
        hosts,
        for: purpose,
        ...expires ? { expires } : {},
        ...bounds.way ? { way: bounds.way } : {},
      },
    }])
    // A seal that fails is said on the row, not thrown by the write.
    if (await reveal(c.vault, name, { env: () => undefined }) != value) {
      throw new Error('the vault did not keep the minted token')
    }
    await recordGiven(c.vault, eid, i)
  } catch (e) {
    await undo()
    await (async () =>
      await c.graph.apply([{ entity: { eid }, tombstone: {} }]))()
      .catch((e) => c.report?.(e))
    throw e
  }
  return await connectionAt(c, eid)
}
