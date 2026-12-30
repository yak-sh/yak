// What a page reaches of one graph, a store's main or a draft's branch: its
// sockets, its write and read doors, and its watches of lines naming a word
// another app homes. The host lends the caller's standing, the sockets the
// runtime holds, and what its words and rows say.
import { api, type Applying, type Handler, type Subs } from '@yaks/api'
import { beside, type Reached } from '@yaks/api/reached'
import { type Hibernation, type Sockets, sockets } from '@yaks/durable-object'
import type { Actor, Graph, ReadOpts } from '@yaks/graph'
import { appReader, type Vouch } from '@yaks/member/app-authority'
import { instrumentEid } from '@yaks/platform/instrument'
import { screened } from '@yaks/platform/listing'
import { borrows } from '@yaks/reach'
import type { Across } from './across.ts'
import { appListing, appRead } from './app-read.ts'

/** What a page reaches of one graph. */
export type GraphPages = {
  graph: Graph
  subs: Subs
  live: Sockets
  route: Handler
  trusted: GraphPagesHost['trusted']
  reading: Handler
  /** its pages' watches of lines naming a borrowed word */
  afar: Reached
  /** opens the graph's raw feed to the news it owes, once */
  feed: () => void
}

type Reading = Parameters<typeof appRead>[0]
type Listing = Parameters<typeof appListing>[0]

/** What a host lends the pages of one of its graphs. */
export type GraphPagesHost = {
  graph: Graph
  subs: Subs
  /** the branch the graph runs on; none for main */
  branch?: number
  /** the sockets the runtime holds for this graph */
  at: Hibernation
  applying: Applying
  /** the kernel's doors onto the graph */
  trusted: Parameters<typeof api>[0]['trusted']
  /** whether the store is one of the platform's own */
  own: boolean
  across: Pick<Across, 'watches'>
  /** the borrowed words, each with its home */
  uses: () => Parameters<typeof borrows>[1]
  /** `subs` in the words and names a page is told; `screened` words are left
   * out of a line that does not name them */
  naming: (subs: Subs, screened: string[]) => Subs
  /** the lines answered as reads of the signed-in person, which only the
   * directory has */
  person?: { watch: Reached; line: (line: string) => boolean }
  /** a commit landed on this graph */
  news: () => void
  authority: (actor: Actor | null | undefined) => Vouch | undefined
  roleLevel: (roles: string[]) => Vouch['level']
  /** whether a socket's caller still stands in the app */
  standing: (
    person: string | null,
    actor: Actor | null | undefined,
    held: ReadOpts | undefined,
  ) => boolean | Promise<boolean>
  hold: (work: Promise<void>) => void
  report: (error: unknown, request: string) => void
  found: Listing['found']
  speak: Listing['speak']
  authenticate: Reading['authenticate']
  read: Reading['read']
  spoke: Reading['spoke']
  kernel: Reading['trusted']
  taught: Reading['taught']
}

export let graphPages = (host: GraphPagesHost): GraphPages => {
  let { graph, subs, own, person, read } = host
  let { vocab } = graph
  // The lines naming a word another app homes are answered across those homes,
  // and asked again on each commit here and on each home's word, which this
  // graph's raw feed says first.
  let fed = false
  let feed = () => {
    if (fed) return
    fed = true
    subs.open(
      (frame) => {
        if (!frame.bundles?.length) return
        if (afar.watching()) host.hold(afar.hear())
        host.news()
      },
      'news',
      true,
    )
  }
  let afar = host.across.watches(host.branch, feed)
  let watching = beside(
    host.naming(subs, screened((w) => !!vocab.comp(w), own)),
    afar,
    (line) => borrows(line, host.uses()),
  )
  if (person) watching = beside(watching, person.watch, person.line)

  let live = sockets(
    watching,
    host.at,
    (error) => host.report(error, 'socket restore'),
    {
      deferStatic: true,
      read: (read, writer) => {
        // The reach's kernel-only directory socket opens without a writer.
        if (person && !writer) return read ?? {}
        let actor = writer?.actor, held = host.authority(actor)
        return {
          ...read,
          ...appReader({
            person: read?.person ?? held?.person ?? actor?.by ?? null,
            via: held?.via ?? (actor?.via && instrumentEid(actor.via)) ?? null,
            level: held?.roles
              ? host.roleLevel(held.roles)
              : held?.level ?? null,
            roles: held?.roles,
            browsers: held?.browsers ?? (read?.browsers && [...read.browsers]),
            passes: held?.passes,
          }),
          administrative: false,
        }
      },
      authorize: (read, writer, held) =>
        person && !writer
          ? !!read?.person
          : host.standing(read?.person ?? null, writer?.actor, held),
    },
  )
  let route = api({
    ...host.applying,
    graph,
    subs,
    trusted: host.trusted,
    list: appListing({ vocab, read, found: host.found, speak: host.speak }),
  })
  let reading = appRead({
    graph,
    vocab,
    route,
    authenticate: host.authenticate,
    read,
    own,
    spoke: host.spoke,
    trusted: host.kernel,
    taught: host.taught,
  })
  return {
    graph,
    subs,
    live,
    route,
    reading,
    afar,
    feed,
    trusted: host.trusted,
  }
}
