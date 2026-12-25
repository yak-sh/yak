// What a connector request says of itself before any tool runs: the session
// and client it came from, the instrument that writes for it, and how much of
// the caller's reach it reads.
import { identityEid, minted as isEid } from '@yaks/graph/identity'
import type { Rpc } from '@yaks/mcp'
import { agentCalled } from '@yaks/platform/instrument'
import { instrumentEid, UNNAMED } from '@yaks/platform/instrument'
import { scope as queryScope } from '@yaks/store/query-line'
import { opened as unseal, seal } from '@yaks/platform/seal'

/** How a signed-in caller got in, as its door verified it. */
export type Credential = {
  person: string
  via: string
  grant?: string | null
  connection?: string | null
  agent?: string | null
  space?: string | null
  spaceEid?: string | null
}

// Which client a session is: `initialize` mints the session id with the
// client's own name in front (`claude-ai~<seal>`), so every later POST says
// which client it came from without a read, and every POST stays stateless.
// A session minted before this, or a client that named nothing, is none.
export let minted = async (
  info: unknown,
  person: string,
  secret: string | undefined,
): Promise<string> => {
  let name = String((info as { name?: unknown } | null)?.name ?? '')
    .trim().replace(/\s+/g, '-')
    .replace(/[^\w.-]/g, '')
    .slice(0, 40)
  let via = crypto.randomUUID()
  let id = secret ? await seal('instrument', { person, via }, secret) : via
  return name ? `${name}~${id}` : id
}

export let clientOf = (session: string): string | undefined =>
  session.includes('~') ? session.split('~')[0] : undefined

// A session id supplies an instrument only when the kernel sealed it for
// this authenticated person. Old or caller-invented ids still name their
// streams and rosters; the credential supplies their writer instrument.
export let instrumentOf = async (
  session: string,
  person: string,
  secret: string | undefined,
): Promise<string | null> => {
  if (!secret) return null
  let instrument = await unseal<{ person: string; via: string }>(
    'instrument',
    session.slice(session.indexOf('~') + 1),
    secret,
  )
  return instrument?.person == person && typeof instrument.via == 'string' &&
      instrument.via
    ? instrumentEid(instrument.via)
    : null
}

export let agentOf = (auth: Credential, session: string): string =>
  auth.via == 'grant'
    ? 'yak'
    : auth.agent && auth.agent != UNNAMED
    ? auth.agent
    : agentCalled(undefined, clientOf(session)).name ?? UNNAMED

export let knockLane = (who: Credential, session: string): string | undefined =>
  who.via != 'session' && isEid(session)
    ? identityEid('yak/knock-recipient', [
      who.person,
      who.spaceEid ?? who.space ?? '',
      session.toLowerCase(),
    ])
    : undefined

export let scopeFor = (rpc: Rpc): string | undefined => {
  let args = rpc.params?.arguments as Record<string, unknown> | undefined
  if (
    rpc.method != 'tools/call' || rpc.params?.name != 'graph_query' ||
    typeof args?.q != 'string'
  ) return
  try {
    return queryScope(
      [args.q, ...(Array.isArray(args.filters) ? args.filters : [])].join('&'),
    ).said
  } catch (error) {
    // The tool itself returns syntax errors through the ordinary refusal path.
    if (!(error instanceof SyntaxError)) throw error
  }
}

export let needsReach = (rpc: Rpc): boolean => (rpc.method == 'initialize' ||
  rpc.method.startsWith('resources/') ||
  rpc.method.startsWith('prompts/') ||
  rpc.method == 'completion/complete' ||
  rpc.method == 'tools/call' &&
    [
      'graph_apply',
      'graph_query',
      'graph_show',
      'graph_schema',
      'graph_trash',
      'graph_restore',
      'search',
      'code_mode',
    ]
      .includes(String(rpc.params?.name)))
