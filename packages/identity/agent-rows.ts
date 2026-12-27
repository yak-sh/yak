// The agents a person connected (@yaks/dashboard/agents), which no store
// holds: read from their OAuth grants (./connected.ts `agentsOf`) by the page
// graph's door (@yaks/operator/page-graph-door) as a page asks, again each time the
// directory says their grants moved (grant-rows.ts, side.ts), and by a page itself
// for its first paint (@yaks/operator/manage-desk). A read that fails is reported and answered
// with no rows, so what depends on the agents stays unsettled. A press of
// Disconnect is done here as the person.
import type { Bundle } from '@yaks/graph'
import { agentsRow } from '@yaks/dashboard/agents'
import type { Directory } from '@yaks/platform/directory-client'
import { caught } from '@yaks/workerd/defects'
import type { OAuthDoor } from './oauth-door.ts'

/** The agents a page lists, read and disconnected. */
export type AgentRows<E> = {
  agentsIn: (env: E, dir: Directory, person: string) => Promise<Bundle[]>
  disconnected: (
    env: E,
    dir: Directory,
    person: string,
    press: Bundle,
    agent: string,
  ) => Promise<Bundle[]>
}

/** The agents' rows over a host's OAuth door, asked for as a page needs it: it
 * carries the provider, whose `cloudflare:` modules exist only inside
 * workerd. */
export let agentRows = <E>(
  oauth: () => Promise<Pick<OAuthDoor<E>, 'agents' | 'disconnectAgent'>>,
): AgentRows<E> => {
  /** The agents `person` connected, as their row. */
  let agentsIn = async (
    env: E,
    dir: Directory,
    person: string,
  ): Promise<Bundle[]> => {
    try {
      return [
        agentsRow(person, await (await oauth()).agents(env, person, dir)),
      ]
    } catch (e) {
      caught(e, { request: 'read agents' })
      return []
    }
  }

  /** Disconnect the agent `agent` of `person`, pressed as `press`: every grant
   * it stands for revoked. Answers the press with what it came to, and the
   * person's agents read again. */
  let disconnected = async (
    env: E,
    dir: Directory,
    person: string,
    press: Bundle,
    agent: string,
  ): Promise<Bundle[]> => {
    await (await oauth()).disconnectAgent(env, person, agent, dir)
    return [
      { ...press, disconnectAgent: { agent, said: 'Disconnected.' } },
      ...await agentsIn(env, dir, person),
    ]
  }

  return { agentsIn, disconnected }
}
