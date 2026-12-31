// What a host lends the tools that work across a person's spaces (./space-tools.ts),
// as their `reach` option: the space a call names, and the connections its
// caller may use there. A tool never learns how the host finds either.
import type { Bundle, Comp } from '@yaks/graph'
import type { Standing } from './answers.ts'
import type { Ctx, Owners } from './connections.ts'
import type { Integration, Listed } from './integrations.ts'
import { refuse } from '@yaks/tools/arguments'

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

/** One app calling out through a connection, as a list says it. */
export type Use = {
  title: string
  /** its address, empty for an app of another space */
  slug: string
  /** what its code reads the connection as, env.NAME */
  binding: string
  /** handed the key itself rather than a sentinel */
  direct: boolean
  /** anyone using the app may call out through it */
  anyone: boolean
  /** the space's side of an ask each person answers with their own */
  each: boolean
  /** the calls it made this month, and the most it may make */
  calls: number
  cap: number | null
  /** the monthly cap each installed copy borrows it under, or null */
  lends: number | null
  /** the space a borrowing copy is in, or null */
  borrower: string | null
}

/** A space's connections, and those its apps borrow from another's. */
export type Held = {
  space: SpaceAt
  list: {
    eid: string
    integration: string
    /** it holds a credential */
    held: boolean
    standing: Pick<Standing, 'state' | 'reason'>
    account: string
    /** how to get its key, as its integration says */
    instructions: string
    apps: Use[]
  }[]
  borrowed: { eid: string; integration: string; lender: string; app: Use }[]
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
  /** Call a store's own tool as the caller. */
  call: (name: string, args: Comp) => Promise<Bundle[]>
  connections: {
    /** the verbs' context, acting as the host */
    ctx: Ctx
    /** whether the host's vault can keep a credential now */
    keeps: boolean
    /** whose space each app is in */
    owners: Owners
    /** the call is an Operator's, which runs what widens a connection's use
     * only once its person approved it */
    approved: boolean
    /** file the call with the space's Operator, which asks its person to
     * approve it, and answer what it said; absent where no Operator asks */
    ask?: (space: SpaceAt, tool: string, args: Comp) => Promise<string>
    /** the caller's own connected connection through an integration, theirs or
     * a space's they own */
    own: (space: SpaceAt, integration: string) => Promise<Bundle | undefined>
    /** the page where the space's people add this integration */
    adding: (space: SpaceAt, integration: Integration) => string
    /** the page where the space's people connect each of them */
    page: (space: SpaceAt) => string
    /** where each person using an app connects their own */
    each: (space: SpaceAt, app: { slug: string }, integration: string) => string
    /** every connection of the space the call names, its caller admitted */
    all: (args: Comp) => Promise<Held>
  }
  integrations: {
    /** the integration directory's page */
    page: string
    /** the directory's entries holding every one of these words */
    find: (words: string) => Promise<Found[]>
    /** how a person gets an integration's key, empty where nothing says */
    instructions: (integration?: Integration) => Promise<string>
    icons: {
      /** keep the icon at this address for an owner's integration */
      supplied: (name: string, owner: string, url: string) => Promise<string>
      /** fill an empty icon from the integration's site */
      discover: (integration: Integration) => Promise<unknown>
    }
  }
}

/** Ask for a call that waits for its owner's yes: filed with the space's
 * Operator where the host has one, else refused, saying what `waits`. */
export let asking = async (
  { connections: { ask } }: Reach,
  space: SpaceAt,
  tool: string,
  args: Comp,
  waits: string,
): Promise<Bundle[]> => {
  if (ask) return saying(await ask(space, tool, args))
  throw refuse('approval', `${waits} waits for its owner's yes.`)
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
