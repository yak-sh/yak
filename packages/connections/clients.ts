// OAuth clients: what an integration signs in as, registered once with a
// service and kept once, however many integrations share it. google-calendar,
// gmail and google-search-console name `google`; a product that needs a
// client of its own names another. An integration names its client
// (`Integration.client`); the client is a secret (@yaks/secrets), so the graph
// holds its handle and the vault its id and secret. It is set the way any
// secret is — a sealed write through trusted code — never through a tool's
// arguments, which a graph keeps as the text of a call, nor a host's
// environment.

import type { Bundle } from '@yaks/graph'
import type { Key } from '@yaks/oauth'
import { reveal, sealed, type Vault } from '@yaks/secrets'
import {
  installed,
  type Integration,
  type Read,
  serves,
} from './integrations.ts'

/** A client registered with a service: its id, a confidential client's
 * secret, and the token of the bot its application speaks as on a chat
 * platform (Discord's), for an integration that `chat`s. */
export type Registered = {
  id: string
  /** The return address it was registered with, where that is a server's own
   * (./routes.ts `CALLBACK`) rather than the loopback one. */
  redirect?: string
  secret?: string
  bot?: string
  /** The signing secret for events sent by the application's chat provider. */
  signing?: string
  /** The key a client signs its own secret with, kept instead of a secret
   * where the provider takes only a signed one (Apple's; @yaks/oauth
   * `signedSecret`). */
  key?: Key
}

let optional = (v: unknown) => v == null || typeof v == 'string'
let keyed = (k: unknown) =>
  k == null || (typeof k == 'object' &&
    ['id', 'issuer', 'pem'].every((f) =>
      typeof (k as Record<string, unknown>)[f] == 'string'
    ))

// The name a client is kept under among the graph's secrets.
export let clientSecret = (name: string) => `oauth_client ${name}`

/** The bundle that keeps `client` under `name`: the id and the secret go to
 * the vault, and the graph holds the handle. */
export let registration = (name: string, client: Registered): Bundle =>
  sealed(clientSecret(name), JSON.stringify(client))

/** The client kept under `name`, if one is. */
export let registered = async (
  vault: Vault,
  name: string,
): Promise<Registered | undefined> => {
  let text = await reveal(vault, clientSecret(name), { env: () => undefined })
  if (!text) return undefined
  let c = JSON.parse(text)
  if (
    typeof c?.id != 'string' || !optional(c.redirect) || !optional(c.secret) ||
    !optional(c.bot) ||
    !optional(c.signing) || !keyed(c.key)
  ) throw new Error(`${name} is not an OAuth client`)
  return c
}

/** The client an integration signs in as. A custom integration never signs in
 * as a client a built one names: that client's secret would go to whatever
 * token endpoint the custom integration gives. The integration of an MCP
 * server a person connected is custom, and signs in as the client of the built
 * one naming that server, at that one's own token endpoint. */
export let clientOf = async (
  vault: Vault,
  read: Read,
  i: Integration,
): Promise<Registered | undefined> => {
  if (!i.client) return undefined
  let taken = !i.built &&
    (await installed(read)).some((b) =>
      b.client == i.client && !(b.token == i.token && serves(b, i.resource))
    )
  let client = taken ? undefined : await registered(vault, i.client)
  if (i.chat_grant && (!client?.secret || !client.signing)) return undefined
  return client
}
