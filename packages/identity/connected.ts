// Connected agents are a view of the person's surviving OAuth grants, as
// the directory lists them beside the provider's KV (grant-rows.ts).
// Callback hosts identify web clients; local and older clients use the name
// their grant kept at consent, else their registered one. Multiple
// installations of one agent share one entry. A grant a re-authorization
// replaces is revoked here too, once the new one is in the client's hands
// (`replace`), and the person disconnects an entry by revoking the grants it
// stands for (`disconnect`).
//
// A service that signs in the way an agent does is not one: Zapier holds a
// yaks.app grant as a space holds a Google Calendar token, so its grant is a
// connection (D-38019), known by the host its callback returns to and listed
// by `servicesOf`, never by `agentsOf`.
import type {
  ClientInfo,
  GrantSummary,
  OAuthHelpers,
} from '@yaks/cloudflare/oauth-provider'

import { type Agent as Listed, type Brand } from '@yaks/dashboard/agents'
import { agentCalled } from '@yaks/platform/instrument'

export type { Brand }
/** An agent connected, as the pages list it, and when its first grant was. */
export type Agent = Listed & { connectedAt: number }
/** An outside service holding a grant, as the connections page lists it. */
import type { Service } from '@yaks/connections/connections-page'

export type Clients = Pick<OAuthHelpers, 'listUserGrants'> & {
  // A missing registration or unavailable metadata cannot hide a held grant.
  lookupClient: (id: string) => Promise<ClientInfo | null | undefined>
}

// The services, by the host their callback returns to.
let SERVICES: Record<string, string> = { 'zapier.com': 'Zapier' }

let serviceOf = (uri: string | undefined): string | undefined => {
  try {
    let url = new URL(uri ?? '')
    return url.protocol == 'https:' ? SERVICES[url.hostname] : undefined
  } catch {
    return undefined
  }
}

// Every grant still standing, page by page.
let live = async function* (
  oauth: Pick<Clients, 'listUserGrants'>,
  person: string,
  now: number,
) {
  let cursor: string | undefined
  do {
    let page = await oauth.listUserGrants(person, { cursor, limit: 100 })
    for (let grant of page.items) {
      if (grant.expiresAt === undefined || grant.expiresAt > now) yield grant
    }
    cursor = page.cursor
  } while (cursor)
}

/** What a grant keeps of its client (./oauth-door.ts `consent`): the name the
 * person saw on the consent card, so listing it reads no registration. */
export type Kept = { client?: string }

// Which listed agent a grant stands for, or nothing: a service's grant
// (`servicesOf`) is no agent. A grant that kept its client's name is named
// by it; any other looks its client up,
// once however many grants it holds.
let identifier = (oauth: Pick<Clients, 'lookupClient'>) => {
  let clients = new Map<string, Promise<ClientInfo | null | undefined>>()
  let lookup = (id: string) => {
    let client = clients.get(id) ?? oauth.lookupClient(id)
    clients.set(id, client)
    return client
  }
  let nameOf = async (
    grant: Pick<GrantSummary, 'clientId' | 'metadata'>,
  ): Promise<string | undefined> => {
    let kept = (grant.metadata as Kept | undefined)?.client
    if (typeof kept == 'string') return kept
    let client = await lookup(grant.clientId)
    return client?.clientName
  }
  return async (
    grant: Pick<GrantSummary, 'clientId' | 'redirectUri' | 'metadata'>,
  ) => {
    if (serviceOf(grant.redirectUri)) return
    let called = agentCalled(grant.redirectUri)
    if (!called.brand) {
      called = agentCalled(grant.redirectUri, await nameOf(grant))
    }
    let { brand, name } = called
    return {
      id: brand ?? grant.clientId,
      name: name ?? 'Other agent',
      ...(brand ? { brand } : {}),
    }
  }
}

// Each grant still standing beside the agent it stands for, if any: every
// one identified at once, rather than each after the one before.
let identified = async (oauth: Clients, person: string, now: number) => {
  let which = identifier(oauth)
  let grants: GrantSummary[] = []
  for await (let grant of live(oauth, person, now)) grants.push(grant)
  return Promise.all(
    grants.map(async (grant) => ({ grant, agent: await which(grant) })),
  )
}

export let agentsOf = async (
  oauth: Clients,
  person: string,
  now: number = Math.floor(Date.now() / 1000),
): Promise<Agent[]> => {
  let found = new Map<string, Agent>()
  for (let { grant, agent } of await identified(oauth, person, now)) {
    if (!agent) continue
    let previous = found.get(agent.id)
    found.set(agent.id, {
      ...agent,
      connectedAt: Math.min(grant.createdAt, previous?.connectedAt ?? Infinity),
    })
  }
  return [...found.values()].sort((a, b) =>
    a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
  )
}

/**
 * Disconnects one listed agent: revokes every grant the person holds that
 * `agentsOf` folds into the entry `agent` names, and no other, a service's
 * least of all. Answers the grants revoked. A revocation that fails throws:
 * the person asked for it, and must not be told it is done.
 */
export let disconnect = async (
  oauth: Clients & Pick<OAuthHelpers, 'revokeGrant'>,
  person: string,
  agent: string,
): Promise<string[]> => {
  let gone = (await identified(oauth, person, 0))
    .filter((g) => g.agent?.id == agent).map((g) => g.grant.id)
  await Promise.all(gone.map((id) => oauth.revokeGrant(id, person)))
  return gone
}

/**
 * Revokes every grant the person holds, whatever it stands for: their account
 * is ending, so no agent or service of theirs may call as them again. Answers
 * the grants revoked.
 */
export let disconnectAll = async (
  oauth: Pick<OAuthHelpers, 'listUserGrants' | 'revokeGrant'>,
  person: string,
): Promise<string[]> => {
  let gone: string[] = []
  for await (let grant of live(oauth, person, 0)) gone.push(grant.id)
  await Promise.all(gone.map((id) => oauth.revokeGrant(id, person)))
  return gone
}

// A client named by the URL of its metadata document (CIMD) is one id for
// every account that uses it: every ChatGPT signs in as
// https://chatgpt.com/oauth/client.json. A registered client's id is its own.
let shared = (clientId: string): boolean => clientId.startsWith('https://')

/**
 * The grants a newly exchanged one replaces: the person's others from the
 * same client, and for a shared client only those returning to the same
 * callback, the library's own rule for re-authorization.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let g = (id: string, clientId: string, redirectUri?: string) =>
 *   ({ id, clientId, redirectUri, userId: 'p', createdAt: 0, metadata: {},
 *     scope: [] })
 * let mine = g('new', 'abc')
 * assertEquals(superseded([g('old', 'abc'), g('other', 'xyz'), mine], mine),
 *   ['old'])
 * let gpt = 'https://chatgpt.com/oauth/client.json'
 * let here = g('new', gpt, 'https://chatgpt.com/cb/1')
 * assertEquals(superseded([g('old', gpt, 'https://chatgpt.com/cb/1'),
 *   g('elsewhere', gpt, 'https://chatgpt.com/cb/2'), here], here), ['old'])
 * ```
 */
export let superseded = (
  grants: GrantSummary[],
  mine: GrantSummary,
): string[] =>
  grants.filter((g) =>
    g.id != mine.id && g.clientId == mine.clientId &&
    (!shared(mine.clientId) || g.redirectUri == mine.redirectUri)
  ).map((g) => g.id)

// Re-authorizing a client replaces the person's older grant for it, but only
// once the new grant's code is exchanged. The library would revoke at consent
// instead (`revokeExistingGrants`), before the client has the new grant: an
// exchange that then fails, or a sign-in abandoned at the client, left the
// person with neither, and their assistant could no longer reach yaks.app
// with nothing on our side to say so (T-121901). A revocation that fails is
// left standing; it is a grant the person still holds, not a broken one.
export let replace = async (
  oauth: Pick<OAuthHelpers, 'listUserGrants' | 'revokeGrant'>,
  person: string,
  grantId: string,
): Promise<string[]> => {
  let grants: GrantSummary[] = []
  for await (let grant of live(oauth, person, 0)) grants.push(grant)
  let mine = grants.find((g) => g.id == grantId)
  let gone = mine ? superseded(grants, mine) : []
  await Promise.allSettled(gone.map((id) => oauth.revokeGrant(id, person)))
  return gone
}

/** The services holding a grant from this person, one entry per service. */
export let servicesOf = async (
  oauth: Pick<Clients, 'listUserGrants'>,
  person: string,
  now: number = Math.floor(Date.now() / 1000),
): Promise<Service[]> => {
  let found = new Map<string, number>()
  for await (let grant of live(oauth, person, now)) {
    let name = serviceOf(grant.redirectUri)
    if (name) {
      found.set(name, Math.min(grant.createdAt, found.get(name) ?? Infinity))
    }
  }
  return [...found].sort(([a], [b]) => a.localeCompare(b))
    .map(([name, connectedAt]) => ({ name, connectedAt }))
}
