// Platform policy for connector grants, over the provider configuration and the directory.
import {
  type Endpoints,
  forUs as onOrigin,
  unwrapped as read,
} from '@yaks/cloudflare/oauth-provider'
import { grantEid } from '@yaks/cloudflare/grant-rows'
import { type Host, url } from '@yaks/platform/host'
import { OAUTH } from '@yaks/platform/routes'
import { agentCalled } from '@yaks/platform/instrument'
import type { Directory } from '@yaks/platform/directory-client'

/** What reading a connector's token needs of a host. */
export type TokenEnv = Host & { CIMD?: string; OAUTH_KV?: unknown }

export let endpoints: Endpoints = { ...OAUTH, name: 'yaks.app' }
export let forUs = (
  resource: string | string[] | undefined,
  env: Host,
): boolean => onOrigin(resource, url(env, '/'))
export let unwrapped = <E extends TokenEnv>(
  env: E,
  token: string,
  door?: string | true,
): Promise<{ person?: string; grant?: string; until?: number }> =>
  read(endpoints, url(env, '/'), env, token, door)

/**
 * Whether a token's grant still stands, as the directory says (T-1353), and
 * if so, the agent holding it by the name the person's connections call it
 * (@yaks/dashboard/agents `agentCalled`), or `{}` where its row names none. The
 * provider reads the token from KV, which a location that read it before a
 * revocation keeps answering for a minute or more. A grant the provider
 * deleted has its row cancelled, so its tokens are refused at once. A grant
 * with no row is still KV's to answer: rows began after grants did, and a row
 * KV let go on its own (`listing`) names no token.
 */
export let held = async (
  dir: Pick<Directory, 'credential'>,
  grant: string,
  person: string,
): Promise<{ agent?: string } | null> => {
  let { present, row } = await dir.credential(grantEid(grant), person)
  if (!present || row?.cancelled) return null
  let g = row?.oauth_grant
  let { name } = g
    ? agentCalled(g.redirect ?? undefined, g.name ?? undefined)
    : {}
  return name ? { agent: name } : {}
}
