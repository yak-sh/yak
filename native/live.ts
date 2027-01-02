// One conversation as its space's Operator store answers it, kept current as
// the web page keeps it: read through the store's `/query`
// (@yaks/operator/operator-reading), then followed in the person's page graph
// (graph.ts), where the Operator answers the conversation's line with one row
// (@yaks/operator/operator-talk). What the row asks of whoever hears it is
// `heed`'s to say, as it is the web page's: read again when a reopened watch
// says the conversation moved or a step was skipped, or take the step. The
// reply as it is written rides on `typing`. The socket's opening again is the
// page graph's (@yaks/sync): soon after a drop, and at once when the network or
// the app comes back. The row each read of it answers is kept in the page graph,
// which the phone keeps, and is what it shows until the next read answers. The
// reads and the graph are given.
import type { Client } from '@yaks/client'
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { snapshot } from '@yaks/sync'
import type { Stepped, TalkRead } from '@yaks/operator/operator-conversation'
import {
  operatorReading,
  type Read,
  type Reading,
  readingOf,
} from '@yaks/operator/operator-reading'
import {
  heed,
  type Heeded,
  operatorTalk,
  rereading,
  type Told,
} from '@yaks/operator/operator-talk'

/** The conversation read: its lines, and where the person's draft for it is
 * kept. */
export type Got = { place: string; read?: TalkRead }

/** One step the Operator took, as its row carries it. */
type Step = Stepped & { refresh?: boolean; at?: string }

/** What the conversation tells whoever follows it. */
export type Heard = {
  read?: (got: Got) => void
  step?: (step: Stepped) => void
  /** the reply as written so far, '' once none is being written */
  typing?: (text: string) => void
  online?: (open: boolean) => void
  trouble?: (e: Error) => void
}

type Graph = Pick<Client, 'watch' | 'wire' | 'graph' | 'ent' | 'ready'>

export let following = ({
  at,
  space,
  open = '',
  heard,
  graph,
  read = (url) => fetch(url),
}: {
  /** the space's chat page, whose store's doors stand under it */
  at: string
  /** the space's eid */
  space: string
  /** the conversation: '' for the person's own, else its task or session */
  open?: string
  heard: Heard
  /** the person's page graph */
  graph: Graph
  read?: (url: string) => Promise<Response>
}) => {
  let row = derivedEid(operatorReading({ space, open }))
  let gone = false, task = '', standing: string | undefined
  let stop: (() => void)[] = []
  let ask = async (
    asked: Omit<Reading, 'space' | 'open'> = {},
  ): Promise<Read> => {
    let q = operatorReading({ space, open, ...asked })
    let r = await read(`${at}/query?q=${encodeURIComponent(q)}`)
    let got = r.ok ? readingOf(await r.json() as Bundle[]) : undefined
    if (!got) {
      // Keep the read's own status and ray in the shell report, not the
      // query or response bytes. The report POST has a different ray.
      let ray = r.headers.get('cf-ray')?.match(
        /^([0-9a-f]{16})(?:-[a-z]{3})?$/i,
      )?.[1]
      let answer = r.ok ? 'no operatorReading row' : 'HTTP error'
      throw Object.assign(new Error('Your conversation could not be read.'), {
        cause: `Operator query: HTTP ${r.status}, ${answer}${
          ray ? `, ray ${ray}` : ''
        }`,
      })
    }
    return got
  }
  let tell = ({ begun, read }: Read) =>
    heard.read?.({ place: 'operator:' + (begun || open), read })
  let reads = rereading(async () => {
    try {
      let got = await ask()
      if (gone) return
      task = got.task || task
      standing = got.standing
      tell(got)
      if (!stop.length && task) follow()
      await snapshot(graph.graph, [{
        entity: { eid: row },
        operatorReading: { ...got, space },
      }])
      return got
    } catch (e) {
      if (!gone) heard.trouble?.(e as Error)
    }
  })
  let step = (s: Step) => {
    if (s.refresh) return void reads.read()
    if (s.task != task) return
    standing = undefined
    reads.heard(s.at)
    heard.step?.(s)
  }
  let follow = () => {
    let was: Heeded = { n: 0 }, writing = ''
    let watch = graph.watch(operatorTalk(space, task), { evaluate: 'server' })
    let unheard = watch.subscribe((rows) => {
      let told = rows.find((b) => b.operatorTalk)?.operatorTalk as
        | (Told & { typing?: string })
        | undefined
      if (!told) return
      let next = heed(was, told, standing)
      was = next.at
      if (next.step) step(next.step as Step)
      if (next.read) reads.read()
      let typing = told.typing ?? ''
      if (typing != writing) heard.typing?.(writing = typing)
    })
    let wire = graph.wire
    heard.online?.(wire?.connected() ?? true)
    let unwired = wire?.onConnection((up) => heard.online?.(up)) ??
      (() => {})
    stop.push(() => {
      unheard()
      unwired()
      watch.close()
    })
  }
  // What the phone kept, unless the conversation is read first.
  graph.ready.then(() => {
    let kept = graph.ent(row)
    let was = kept && readingOf([kept])
    if (was && !task && !gone) tell(was)
  }, () => {})
  reads.read()
  return {
    /** Read part of it: its earlier lines, or one line whole. */
    ask,
    /** Read the conversation again now: the app came back to the front, for
     * what it missed while it slept. */
    reread: reads.read,
    /** Stop following it. */
    stop: () => {
      gone = true
      for (let s of stop) s()
    },
  }
}
