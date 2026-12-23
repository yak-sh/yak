// What a host lends the tools that work across a person's spaces (./space-tools.ts),
// as their `reach` option: the space a call names, and the connections its
// caller may use there. A tool never learns how the host finds either.
import type { Bundle, Comp } from '@yaks/graph'
import type { Ctx } from './connections.ts'
import type { Integration } from './integrations.ts'

/** A space a call named, once its caller was admitted. */
export type SpaceAt = { eid: string; slug: string }

/** One caller's way to their connections. */
export type Reach = {
  /** Admit the caller to the space the call names, or refuse them; `write`
   * asks for a writer's seat. */
  space: (args: Comp, write?: boolean) => Promise<{ space: SpaceAt }>
  connections: {
    /** the verbs' context, acting as the host */
    ctx: Ctx
    /** the caller's own connected connection through an integration, theirs or
     * a space's they own */
    own: (space: SpaceAt, integration: string) => Promise<Bundle | undefined>
    /** the page where the space's people add this integration */
    adding: (space: SpaceAt, integration: Integration) => string
  }
}
