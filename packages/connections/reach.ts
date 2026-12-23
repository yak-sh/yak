// What a host lends the tools that work across a person's spaces (./space-tools.ts),
// as their `reach` option: the space a call names, and the connections its
// caller may use there. A tool never learns how the host finds either.
import type { Bundle, Comp } from '@yaks/graph'
import type { Ctx, Owners } from './connections.ts'
import type { Integration } from './integrations.ts'

/** A space a call named, once its caller was admitted. */
export type SpaceAt = { eid: string; slug: string }

/** An app a call named, once its caller was admitted. */
export type AppAt = {
  space: SpaceAt
  app: { eid: string; slug: string }
  who: { person?: string | null }
  /** the verbs' context, acting as the caller */
  acting: Ctx
}

/** One caller's way to their connections. */
export type Reach = {
  /** Admit the caller to the space the call names, or refuse them; `write`
   * asks for a writer's seat. */
  space: (args: Comp, write?: boolean) => Promise<{ space: SpaceAt }>
  /** Admit the caller to the app the call names, or refuse them. */
  app: (args: Comp, write?: boolean) => Promise<AppAt>
  connections: {
    /** the verbs' context, acting as the host */
    ctx: Ctx
    /** whether the host's vault can keep a credential now */
    keeps: boolean
    /** whose space each app is in */
    owners: Owners
    /** the caller's own connected connection through an integration, theirs or
     * a space's they own */
    own: (space: SpaceAt, integration: string) => Promise<Bundle | undefined>
    /** the page where the space's people add this integration */
    adding: (space: SpaceAt, integration: Integration) => string
  }
}

/** A tool's answer, in words. */
/// saying('hi')[0].content -> { body: 'hi' }
export let saying = (body: string): Bundle[] => [{
  entity: { eid: '$said' },
  content: { body },
}]
