// What a host lends the tools that work across a person's spaces (./space-tools.ts),
// as their `reach` option: the space a call names, and the connections its
// caller may use there. A tool never learns how the host finds either.
import type { Bundle, Comp } from '@yaks/graph'
import type { Ctx, Owners } from './connections.ts'
import type { Integration, Listed } from './integrations.ts'

/** A space a call named, once its caller was admitted. */
export type SpaceAt = { eid: string; slug: string }

/** Who is calling, and their seat in the space they were admitted to. */
export type Caller = { person?: string | null; role?: string | null }

/** An integration the directory found, with what the host says of it. */
export type Found = Listed & {
  /** who stands behind it and how it is used, a phrase each */
  standing: string[]
  /** the page where a person adds it to a space of theirs */
  add: string
  /** the operations an app service offers */
  commands?: unknown[]
}

/** An app a call named, once its caller was admitted. */
export type AppAt = {
  space: SpaceAt
  app: { eid: string; slug: string; title?: string | null }
  who: Caller
  /** the verbs' context, acting as the caller */
  acting: Ctx
  /** whether the app's release declares a command it offers as a service */
  offersService: () => Promise<boolean>
  /** connect the caller to these operations of a service, for this app */
  connectService: (service: string, operations: string[]) => Promise<Comp>
}

/** One caller's way to their connections. */
export type Reach = {
  /** Admit the caller to the space the call names, or refuse them; `write`
   * asks for a writer's seat. */
  space: (
    args: Comp,
    write?: boolean,
  ) => Promise<{ space: SpaceAt; who: Caller; acting: Ctx }>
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
  integrations: {
    /** the integration directory's page */
    page: string
    /** the directory's entries holding every one of these words */
    find: (words: string) => Promise<Found[]>
    icons: {
      /** keep the icon at this address for an owner's integration */
      supplied: (name: string, owner: string, url: string) => Promise<string>
      /** fill an empty icon from the integration's site */
      discover: (integration: Integration) => Promise<unknown>
    }
  }
}

/** A tool's answer: words for a person, and the same answer as data. `heard`
 * marks words nobody verified. */
/// saying('hi')[0].content -> { body: 'hi' }
export let saying = (body: string, value?: Comp, heard = false): Bundle[] => [{
  entity: { eid: '$said' },
  content: { body },
  ...value ? { output: { value } } : {},
  ...heard ? { heard: {} } : {},
}]
