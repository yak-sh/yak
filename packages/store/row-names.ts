// Person names and kinds on store query results and subscription frames.
import type { Subs } from '@yaks/api'
import { after } from '@yaks/fp'
import type { Bundle, Graph, Plugin } from '@yaks/graph'
import type { Personal } from '@yaks/member'
import {
  asking,
  mentions,
  named,
  type Names,
  refsIn,
  type Row,
} from '@yaks/platform/listing'
import { and, eq, fields, list, present } from '@yaks/query'
import type { Vocab } from '@yaks/vocab'
import { kinded, naming } from './app-subs.ts'

type Host = {
  graph: () => Graph
  vocab: () => Vocab
  personal: () => Personal
}

/** A store's name cache and the subscription queries it screens. */
export type RowNames = {
  speak: (rows: Bundle[], graph?: Graph) => Bundle[] | Promise<Bundle[]>
  watches: (subs: Subs, words: string[]) => Subs
  original: (line: string) => string
  plugin: Plugin
  clear: () => void
}

export let rowNames = (host: Host): RowNames => {
  let people = new Map<string, string | null>()
  let watched = new Map<string, string>()
  // Outputs speak human (listing.ts `named`): a property that references a
  // person answers `{eid, name}` on a query, and the name rides beside the eid
  // on a socket. Which properties reference is the vocabulary's word
  // (`refProps`), and who among the eids is a person is this store's own rows —
  // the writer it minted when they first wrote here, wearing what the kernel
  // said to call them.
  let names = (
    rows: Bundle[],
    graph = host.graph(),
  ): Names | Promise<Names> => {
    let { eids, refs } = mentions(rows as Row[], refsIn(graph.vocab))
    if (!eids.length) return { refs, names: {} }
    let missing = eids.filter((eid) => !people.has(eid))
    // Only a person is named, so the read asks for one: a query that
    // requires `person` can match no description of the vocabulary, which
    // the graph would otherwise derive on an isolate's first answer to rule
    // the eids out (@yaks/code `describing`). A name is the title alone: the
    // read is charged to the page it names (@yaks/durable-object
    // `queryRows`), and a person's whole doc can outweigh any page. A store
    // without `doc` holds no titles to read.
    let read = missing.length && graph.vocab.comp('doc')
      ? graph.read(and(
        eq('entity.eid', list(...missing)),
        present('person'),
        fields('doc.title'),
      ))
      : []
    return after(read, (found) => {
      for (let eid of missing) people.set(eid, null)
      for (let b of found) {
        let title = (b.doc as { title?: string } | undefined)?.title
        if (title) people.set(b.entity.eid, title)
      }
      let names: Record<string, string> = {}
      for (let eid of eids) {
        let name = people.get(eid)
        if (name) names[eid] = name
      }
      return { refs, names }
    })
  }

  let speak = (
    rows: Bundle[],
    graph = host.graph(),
  ): Bundle[] | Promise<Bundle[]> =>
    after(
      names(rows, graph),
      (said) => named(rows as Row[], said) as Bundle[],
    )

  // The same rows on a subscription's frames, because a subscription is that
  // query still answering; @yaks/api already cuts each frame to what its query
  // names. A frame keeps each row in the store's own words and says the names
  // beside them, since a page's @yaks/client lands a row only in the words the
  // store speaks, where `created.by` is an eid; the served client paints them,
  // so a page that swaps `query()` for `subscribe()` gets the same rows
  // (@yaks/store/client.js). Its question is asked the way the app's door asks a
  // page's query (listing.ts `asking`): the platform's own rows `words` names
  // are left out unless the line names one. The sink a socket hands in is
  // wrapped once per sink, since `close` and `drop` find a subscription by the
  // sink it was opened with.
  let watches = (subs: Subs, words: string[]): Subs => {
    return naming(subs, {
      query: (line) => {
        let asked = asking(line, words, host.personal())
        if (watched.size >= 256) watched.clear()
        watched.set(asked, line)
        return asked
      },
      kind: (row) => kinded(host.vocab(), row),
      names,
    })
  }

  return {
    speak,
    watches,
    original: (line) => watched.get(line) ?? line,
    plugin: {
      name: 'yak/names',
      hooks: {
        effect: (bundles) => {
          for (let b of bundles) people.delete(b.entity.eid)
          return bundles
        },
      },
    },
    clear: () => people.clear(),
  }
}
