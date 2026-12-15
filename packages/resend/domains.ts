// Resend's Domains API at @yaks/host's neutral mail domain boundary. A caller
// names a domain by its name; Resend's id for it is looked up here at each
// call and never leaves this file. Setting a domain up needs a `full_access`
// key, which a sending key is not.
import type { DomainRecord, MailDomain, MailDomains } from '@yaks/host/senders'
import { type Clock, pause, system } from '@yaks/fp'
import { secretEid, type Vault } from '@yaks/secrets'
import { type Fetch, root, said } from './api.ts'

/** The key domains are set up with and the HTTP boundary, from the host,
 * and the clock a retry waits on. */
export type Domains = {
  token: string
  base?: string
  fetch?: Fetch
  clock?: Clock
}

// A request that asks the same thing however often it is sent. One that
// Resend fails on its side (a 5xx, a 429) or that never got an answer is
// sent again a few times before it is a failure: Resend answers a lone 500
// now and then, which the next try does not (028b3ad5).
let idempotent = new Set(['GET', 'PATCH', 'DELETE'])
let passing = (status: number) => status == 429 || status >= 500
let TRIES = 3

// A domain as Resend answers one. A record's name is relative to the zone it
// is written in, as `send.bot` is for bot.yak.sh, or names the zone as `@`.
type Answered = {
  id: string
  name: string
  capabilities?: { sending?: string; receiving?: string }
  records?: {
    type: string
    name: string
    value: string
    priority?: number | null
    status: string
  }[]
}

// The domain's leading labels that are not its zone: the longest that every
// relative name ends with, since each record sits at or under the domain.
let under = (domain: string, names: string[]) => {
  if (!names.length) return ''
  let labels = domain.split('.')
  for (let n = labels.length - 1; n > 0; n--) {
    let lead = labels.slice(0, n).join('.')
    if (names.every((name) => name == lead || name.endsWith(`.${lead}`))) {
      return lead
    }
  }
  return ''
}

/** A domain's records as fully qualified names, each `arrived` once Resend
 * has verified it.
 *
 * ```ts
 * import { shaped } from '@yaks/resend/domains'
 * import { equal } from '@yaks/testing'
 *
 * let record = (name: string, status = 'verified') =>
 *   ({ type: 'TXT', name, value: 'v', status })
 * equal(
 *   shaped({
 *     id: 'r',
 *     name: 'bot.yak.sh',
 *     records: [record('resend._domainkey.bot'), record('bot', 'pending')],
 *   }).records.map(({ name, arrived }) => [name, arrived]),
 *   [['resend._domainkey.bot.yak.sh', true], ['bot.yak.sh', false]],
 * )
 * ```
 */
export let shaped = (domain: Answered): MailDomain => {
  let name = domain.name.toLowerCase(), records = domain.records ?? []
  let fq = (one: string) => one == name || one.endsWith(`.${name}`)
  let relative = records.map((r) => r.name).filter((n) => n != '@' && !fq(n))
  let lead = under(name, relative)
  let zone = lead ? name.slice(lead.length + 1) : name
  return {
    name,
    records: records.map((r): DomainRecord => ({
      type: r.type,
      name: r.name == '@' || !r.name
        ? zone
        : fq(r.name)
        ? r.name
        : `${r.name}.${zone}`,
      value: r.value,
      ...(r.priority != null ? { priority: r.priority } : {}),
      arrived: r.status == 'verified',
    })),
  }
}

let both = { sending: 'enabled', receiving: 'enabled' }

/** Resend's mail domains: `setup` adds a domain with sending and receiving
 * on (or turns on whichever an existing one lacks), `read` answers its
 * records and starts Resend's check of them when some have not arrived and
 * no check is under way, and `remove` deletes it. A refusal rejects with the
 * status, Resend's code and its message, which for a domain names no secret. */
let api = (
  { token, base, fetch: call, clock = system }: Domains,
) => {
  let send = async (method: string, path: string, body?: unknown) => {
    let again = idempotent.has(method)
    for (let attempt = 1;; attempt++) {
      let last = !again || attempt >= TRIES
      let response: Response
      try {
        response = await (call ?? fetch)(`${root(base)}${path}`, {
          method,
          redirect: 'manual',
          headers: {
            authorization: `Bearer ${token}`,
            ...(body ? { 'content-type': 'application/json' } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        })
      } catch (error) {
        if (last) throw error
        await pause(500 * 2 ** (attempt - 1), clock)
        continue
      }
      if (last || !passing(response.status)) return response
      await response.body?.cancel()
      await pause(500 * 2 ** (attempt - 1), clock)
    }
  }
  let ask = async <T>(
    what: string,
    method: string,
    path: string,
    body?: unknown,
    absent = false,
  ) => {
    let response = await send(method, path, body)
    if (absent && response.status == 404) return undefined as T
    if (!response.ok) {
      let { name, message } = await said(response)
      throw new Error(
        `Resend refused to ${what} (HTTP ${response.status}` +
          (name ? ` ${name}` : '') + ')' +
          (message && !path.startsWith('/api-keys')
            ? `: ${message.slice(0, 200)}`
            : ''),
      )
    }
    return await response.json() as T
  }
  let path = (id: string) => `/domains/${encodeURIComponent(id)}`
  let named = async <T extends { id: string; name: string }>(
    route: string,
    name: string,
  ): Promise<T | undefined> => {
    let after = ''
    while (true) {
      let { data, has_more }: { data: T[]; has_more?: boolean } = await ask(
        `list ${route.slice(1)}`,
        'GET',
        route + after,
      )
      let found = data.find((item) => item.name.toLowerCase() == name)
      if (found || !has_more) return found
      let next = data.at(-1)?.id
      if (!next || after == `?after=${encodeURIComponent(next)}`) {
        throw new Error('Resend did not advance its list cursor')
      }
      after = `?after=${encodeURIComponent(next)}`
    }
  }
  return { ask, path, named }
}

export let domains = (options: Domains): MailDomains => {
  let { ask, path, named } = api(options)
  let find = (name: string) => named<Answered>('/domains', name.toLowerCase())
  let get = (id: string, name: string) =>
    ask<Answered>(`read ${name}`, 'GET', path(id))
  return {
    setup: async (name) => {
      let found = await find(name)
      if (!found) {
        try {
          return shaped(
            await ask<Answered>(`set up ${name}`, 'POST', '/domains', {
              name,
              capabilities: both,
            }),
          )
        } catch (why) {
          // Another call set it up between the look and the add.
          found = await find(name)
          if (!found) throw why
        }
      }
      let on = found.capabilities ?? {}
      if (on.sending != 'enabled' || on.receiving != 'enabled') {
        await ask(`set up ${name}`, 'PATCH', path(found.id), {
          capabilities: both,
        })
      }
      return shaped(await get(found.id, name))
    },
    read: async (name) => {
      let found = await find(name)
      if (!found) return undefined
      let domain = await get(found.id, name)
      let records = domain.records ?? []
      if (
        records.some((r) => r.status != 'verified') &&
        !records.some((r) => r.status == 'pending')
      ) await ask(`check ${name}`, 'POST', `${path(found.id)}/verify`)
      return shaped(domain)
    },
    remove: async (name) => {
      let found = await find(name)
      if (found) await ask(`remove ${name}`, 'DELETE', path(found.id))
    },
  }
}

type SendingKey = { id: string; token?: string }

export type SendingKeys = {
  pending: (domain: string) => Promise<string>
  acknowledged: (domain: string) => Promise<void>
  remove: (domain: string) => Promise<void>
}

/** A per-domain sending key minted with the local provisioning credential.
 * Its token is kept in the vault only until the Worker acknowledges receipt.
 * Its Resend id stays so removing the domain revokes its key as well. */
export let sendingKeys = (options: Domains, vault: Vault): SendingKeys => {
  let { ask, named } = api(options)
  let revoke = (id: string) =>
    ask<void>(
      'revoke the sending key',
      'DELETE',
      `/api-keys/${encodeURIComponent(id)}`,
      undefined,
      true,
    )
  let own = <T>(
    domain: string,
    fn: (
      kept: SendingKey | undefined,
      save: (key: SendingKey) => Promise<void>,
    ) => Promise<T>,
  ) => {
    let name = `resend-sending:${domain}`
    let eid = secretEid(name)
    return vault.lock(eid, async () => {
      let value = (await vault.read(eid))?.value
      return await fn(
        value ? JSON.parse(value) as SendingKey : undefined,
        async (key) => {
          await vault.seal(eid, {
            name,
            handle: eid,
            value: JSON.stringify(key),
          })
          for (let old of await vault.trash()) {
            if (old.eid == eid) await vault.purge(old.id)
          }
        },
      )
    })
  }
  return {
    pending: (name: string) =>
      own(name, async (kept, save) => {
        if (kept?.token) return kept.token
        let domain = await named<Answered>('/domains', name)
        if (!domain) {
          throw new Error('No Resend domain to scope the sending key to')
        }
        let keyName = `yak:${domain.id}`
        // A crash after minting but before sealing leaves only the provider's
        // name. It can be revoked before minting a replacement.
        let old = kept ??
          await named<SendingKey & { name: string }>('/api-keys', keyName)
        if (old) await revoke(old.id)
        let key = await ask<Required<SendingKey>>(
          'mint the sending key',
          'POST',
          '/api-keys',
          {
            name: keyName,
            permission: 'sending_access',
            domain_id: domain.id,
          },
        )
        if (!key?.id || !key.token) {
          throw new Error('Resend returned no sending key')
        }
        await save(key)
        return key.token
      }),
    acknowledged: (name: string) =>
      own(name, async (kept, save) => {
        if (kept?.token) await save({ id: kept.id })
      }),
    remove: (name: string) =>
      own(name, async (kept, save) => {
        if (!kept?.id) return
        await revoke(kept.id)
        await save({ id: '' })
      }),
  }
}

/** The domains of a key set at the call, or the same verbs rejecting with
 * why they cannot be reached until it is: `options` are read at each call,
 * so a key put after start-up is used by the next one. */
export let lent = (options: () => Partial<Domains>): MailDomains => {
  let missing =
    'waiting for credentials: Resend mail domains need `domains.token`'
  let made = () => {
    let { token, ...rest } = options()
    if (!token) throw new Error(missing)
    return domains({ ...rest, token })
  }
  return {
    setup: async (name) => await made().setup(name),
    read: async (name) => await made().read(name),
    remove: async (name) => await made().remove(name),
    waiting: () => options().token ? undefined : missing,
  }
}
