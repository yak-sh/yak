// Resend's Domains API at @yaks/host's neutral mail domain boundary. A caller
// names a domain by its name; Resend's id for it is looked up here at each
// call and never leaves this file. Setting a domain up needs a `full_access`
// key, which a sending key is not.
import {
  type DomainRecord,
  type MailDomain,
  type MailDomains,
  type MailUses,
  sameUses,
} from '@yaks/host/senders'
import type { Replay } from '@yaks/outside'
import { secretEid, type Vault } from '@yaks/secrets'
import { ask as asked, type Door, root } from './api.ts'

/** The key domains are set up with, and the host's {@link Door}. */
export type Domains = Door & {
  token: string
  base?: string
}

// The methods that ask the same thing however often they are sent. A POST adds
// a domain, mints a key or starts a check, so it is sent once.
let replays: Record<string, Replay> = {
  GET: { kind: 'read' },
  PATCH: { kind: 'idempotent' },
  DELETE: { kind: 'idempotent' },
}

// A domain as Resend answers one. A record's name is relative to the zone it
// is written in, as `send.bot` is for bot.yak.sh, or names the zone as `@`.
type Answered = {
  id: string
  name: string
  capabilities?: { sending?: string; receiving?: string }
  records?: {
    /** what it is for: `DKIM`, `SPF` or `Receiving` */
    record?: string
    type: string
    name: string
    value: string
    priority?: number | null
    status: string
  }[]
}

let usesOf = ({ capabilities: on }: Answered): MailUses => ({
  sends: on?.sending != 'disabled',
  receives: on?.receiving != 'disabled',
})

// The records its uses need. A domain that only receives keeps its DKIM record,
// which verifies it, and needs none for sending.
// resend.com/docs/dashboard/receiving/custom-domains
let needed = (domain: Answered) => {
  let { sends, receives } = usesOf(domain)
  return (domain.records ?? []).filter(({ record = '' }) =>
    /receiving/i.test(record) ? receives : sends || !/spf/i.test(record)
  )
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
  let name = domain.name.toLowerCase(), records = needed(domain)
  let uses = usesOf(domain)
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
    ...sameUses(uses) ? {} : { uses },
  }
}

/** Whether a mail server is one Resend receives at.
 * resend.com/docs/llms-full.txt, read 2026-12-30 */
export let serves = (server: string): boolean =>
  /^(inbound-smtp[.][a-z0-9-]+[.]amazonaws[.]com|receive(-[a-z0-9]+)?[.]forge[.]rmta[.]net)$/
    .test(server)

let able = (on = true) => on ? 'enabled' : 'disabled'

/** Resend's mail domains: `setup` adds a domain with its uses on (or changes
 * an existing one to them), `read` answers its
 * records and starts Resend's check of them when some have not arrived and
 * no check is under way, and `remove` deletes it. A refusal rejects with the
 * status, Resend's code and its message, which for a domain names no secret. */
let api = (
  { token, base, ...door }: Domains,
) => {
  let ask = async <T>(
    what: string,
    method: string,
    path: string,
    body?: unknown,
    absent = false,
  ) => {
    let { status, said: { name, message }, counted, body: got } = await asked(
      {
        // What it is counted as names no domain, key or cursor.
        name: `${method} ${path.split(/[/?]/)[1]}`,
        replay: replays[method] ?? { kind: 'never' },
      },
      `${root(base)}${path}`,
      {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      },
      (r) => r.json() as Promise<T>,
      door,
    )
    if (absent && status == 404) return undefined as T
    if (status < 200 || status >= 300) {
      throw Object.assign(
        new Error(
          `Resend refused to ${what} (HTTP ${status}` +
            (name ? ` ${name}` : '') + ')' +
            (message && !path.startsWith('/api-keys')
              ? `: ${message.slice(0, 200)}`
              : ''),
        ),
        counted ? { counted } : {},
      )
    }
    return got as T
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
    serves,
    setup: async (name, uses = {}) => {
      let capabilities = {
        sending: able(uses.sends),
        receiving: able(uses.receives),
      }
      let found = await find(name)
      if (!found) {
        try {
          return shaped(
            await ask<Answered>(`set up ${name}`, 'POST', '/domains', {
              name,
              capabilities,
            }),
          )
        } catch (why) {
          // Another call set it up between the look and the add.
          found = await find(name)
          if (!found) throw why
        }
      }
      let on = found.capabilities ?? {}
      if (
        on.sending != capabilities.sending ||
        on.receiving != capabilities.receiving
      ) {
        await ask(`set up ${name}`, 'PATCH', path(found.id), { capabilities })
      }
      return shaped(await get(found.id, name))
    },
    read: async (name) => {
      let found = await find(name)
      if (!found) return undefined
      let domain = await get(found.id, name)
      let records = needed(domain)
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

let sendingName = (domain: string) => `resend-sending:${domain}`

/** The vault row that keeps a domain's sending key. */
export let sendingKeyId = (domain: string): string =>
  secretEid(sendingName(domain))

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
    let name = sendingName(domain)
    let eid = sendingKeyId(domain)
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
    serves,
    setup: async (name, uses) => await made().setup(name, uses),
    read: async (name) => await made().read(name),
    remove: async (name) => await made().remove(name),
    waiting: () => options().token ? undefined : missing,
  }
}
