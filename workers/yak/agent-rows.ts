// The agents a person connected (@yaks/identity/agent-rows), over this Worker's
// OAuth door.
import { agentRows } from '@yaks/identity/agent-rows'
import type { Env } from './env.ts'

export let { agentsIn, disconnected } = agentRows<Env>(() =>
  import('./identity.ts')
)
