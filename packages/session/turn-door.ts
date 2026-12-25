// What a store answers a host that runs its model turns over its door: a write
// as a person, held to that person's access, and a command judged for its
// caller. The store does a command that only reads or writes its own graph; one
// that calls the app's worker goes back with its caller, for the host to run.
import type { Bundle, Eid, Graph } from '@yaks/graph'
import type { ToolDef } from '@yaks/tools/declared'
import { type Go, posting } from '@yaks/tools/over'
import { decode, stringify } from '@yaks/vocab/wire'
import type { AppModels } from './model-effects.ts'

/** A command as its store judged it: answered, or whose it is to run. */
export type Judged<Caller> = { answer: Bundle[] } | { caller: Caller }

/** The store's half. */
export type Turns<Caller> = {
  /** the eids these ids name, as the store's graph answers */
  address: (ids: string[], kind?: string) => Promise<Map<string, Eid>>
  /** a turn's own rows, each signed as it says, written as the store's own */
  apply: (bundles: Bundle[]) => Promise<Bundle[]>
  as: AppModels['as']
  command: (
    name: string,
    def: ToolDef,
    call: Bundle,
    input?: Bundle,
  ) => Promise<Judged<Caller>>
}

let ADDRESS = '/turns/address'
let APPLY = '/turns/apply'
let AS = '/turns/as'
let COMMAND = '/turns/command'

let told = (value: unknown) =>
  new Response(stringify(value), {
    headers: { 'content-type': 'application/json' },
  })

/** Those paths, for a host to serve to requests it trusts and to nobody else
 * (@yaks/api `Options.trusted`). */
export let turnDoor = <Caller>(
  turns: () => Omit<Turns<Caller>, 'address'>,
): Record<string, (request: Request, graph: Graph) => Promise<Response>> => ({
  [ADDRESS]: async (request, graph) => {
    let { ids, kind } = await request.json() as {
      ids: string[]
      kind?: string
    }
    return told([...await graph.address(ids, kind)])
  },
  [APPLY]: async (request, graph) => {
    let { bundles } = await request.json() as { bundles: Bundle[] }
    return told(await turns().apply(decode(graph.vocab, bundles)))
  },
  [AS]: async (request, graph) => {
    let { who, bundles, via } = await request.json() as {
      who: string | null
      bundles: Bundle[]
      via?: string
    }
    return told(await turns().as(who, decode(graph.vocab, bundles), via))
  },
  [COMMAND]: async (request) => {
    let { name, def, call, input } = await request.json() as {
      name: string
      def: ToolDef
      call: Bundle
      input?: Bundle
    }
    return told(await turns().command(name, def, call, input))
  },
})

/** The host's half: a store's turns over its door, which `go` reaches with
 * whatever makes the store trust this host. */
export let turnsOver = <Caller>(
  go: Go,
): Turns<Caller> => {
  let post = posting(go)
  return {
    address: async (ids, kind) => new Map(await post(ADDRESS, { ids, kind })),
    apply: (bundles) => post(APPLY, { bundles }),
    as: (who, bundles, via) => post(AS, { who, bundles, via }),
    command: (name, def, call, input) =>
      post(COMMAND, { name, def, call, input }),
  }
}
