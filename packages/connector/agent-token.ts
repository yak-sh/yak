import { sha256 } from '@yaks/graph/sha256'
import { instrumentEid } from '@yaks/platform/instrument'
import { opened, seal } from '@yaks/platform/token'

export let AGENT_APPROVAL = '/connect/agent'
export let agentApproval = (app: string) =>
  `${AGENT_APPROVAL}?app=${encodeURIComponent(app)}`

export let AGENT_PREFIX = 'agent_'

export type Approval = {
  app: string
  person: string
  via: string
  session?: string
  until: number
}

type Grant = Omit<Approval, 'until'> & { exp: number; write: boolean }

/** The browser's sign-in bounds the grant. Access is checked again at each call. */
export let agentToken = async (
  secret: string,
  { app, person, via, session, until }: Approval,
  write: boolean,
  now: number = Date.now(),
): Promise<string> =>
  AGENT_PREFIX + await seal(
    'app-agent',
    {
      app,
      person,
      via,
      session,
      write,
      exp: Math.min(until, Math.floor(now / 1000) + 3600),
    } satisfies Grant,
    secret,
  )

/** The browser credential for revocation checks, plus a separate instrument
 * for writes from this agent. */
export let agentOf = async (
  secret: string,
  token: string,
  app: string,
  now: number = Date.now(),
): Promise<(Grant & { instrument: string }) | null> => {
  if (!token.startsWith(AGENT_PREFIX)) return null
  let grant = await opened<Grant>(
    'app-agent',
    token.slice(AGENT_PREFIX.length),
    secret,
  )
  return grant && grant.app == app && grant.exp * 1000 > now
    ? { ...grant, instrument: instrumentEid(`agent:${sha256(token)}`) }
    : null
}
