// One conversation as its chat page answers it, kept current as the web page
// keeps it: read whole (`?talk=<open>&lines=1`), then followed in the
// person's page graph (graph.ts), where the space's Operator answers the
// conversation's line with one row (@yaks/platform/operator-talk). The row is
// answered whole each time its watch opens (`opened`), again after every
// reconnect, saying where the conversation stands, and the conversation is
// read again when that moved; then each step comes on it numbered (`n`), its
// lines as the entries they draw, and a step skipped reads it again; the
// reply as it is written rides on `typing`. The socket's opening again is
// the page graph's (@yaks/sync): soon after a drop, and at once when the
// network or the app comes back. The reads and the graph are given.
import type { Client } from '@yaks/client'
import type { Lines } from '@yaks/platform/operator-draw'
import { operatorTalk, type Told } from '@yaks/platform/operator-talk'

/** The conversation read whole: its task and lines, what it is doing now,
 * where it stands, and who reads it, the space it is with, and where their
 * draft is kept (operator-page.ts). */
export type Read = {
  task: string
  lines?: Lines
  now?: string
  standing?: string
  person?: string
  space?: string
  place?: string
}

/** One step the Operator took, as its row carries it (operator-view.ts
 * `frame`). */
type Step = {
  task?: string
  lines?: Lines
  now?: string
  refresh?: boolean
}

/** What the conversation tells whoever follows it. */
export type Heard = {
  read?: (got: Read) => void
  lines?: (lines: Lines) => void
  /** the reply as written so far, '' once none is being written */
  typing?: (text: string) => void
  now?: (now: string) => void
  online?: (open: boolean) => void
  trouble?: (e: Error) => void
}

type Graph = Pick<Client, 'watch' | 'wire'>

export let following = ({
  at,
  open = '',
  heard,
  graph,
  read = (url) => fetch(url),
}: {
  /** the space's chat page */
  at: string
  /** the conversation: '' for the person's own, else its task or session */
  open?: string
  heard: Heard
  /** the person's page graph */
  graph: (person: string) => Graph
  read?: (url: string) => Promise<Response>
}) => {
  let gone = false, task = '', standing: string | undefined
  let reading: Promise<void> | undefined, again = false
  let stop: (() => void)[] = []
  let fetchAll = async (): Promise<void> => {
    if (reading) return void (again = true)
    reading = (async () => {
      try {
        let r = await read(`${at}?talk=${encodeURIComponent(open)}&lines=1`)
        if (!r.ok) throw new Error('Your conversation could not be read.')
        let got = await r.json() as Read
        if (gone) return
        task = got.task || task
        standing = got.standing
        heard.read?.(got)
        if (!stop.length && got.person && got.space && task) {
          follow(graph(got.person), got.space)
        }
      } catch (e) {
        if (!gone) heard.trouble?.(e as Error)
      }
    })()
    await reading
    reading = undefined
    if (again && !gone) {
      again = false
      return fetchAll()
    }
  }
  let step = (s: Step) => {
    if (s.refresh) return void fetchAll()
    if (s.task != task) return
    if (s.lines) heard.lines?.(s.lines)
    heard.now?.(s.now ?? '')
  }
  let follow = (g: Graph, space: string) => {
    let opened: string | undefined, n = 0, writing = ''
    let watch = g.watch(operatorTalk(space, task), { evaluate: 'server' })
    let unheard = watch.subscribe((rows) => {
      let told = rows.find((b) => b.operatorTalk)?.operatorTalk as
        | (Told & { typing?: string })
        | undefined
      if (!told) return
      if (told.opened != opened) {
        opened = told.opened
        n = told.n
        if (told.standing == null || told.standing !== standing) fetchAll()
      } else if (told.n > n) {
        let skipped = told.n > n + 1
        n = told.n
        if (told.step) step(told.step as Step)
        if (skipped) fetchAll()
      }
      let typing = told.typing ?? ''
      if (typing != writing) heard.typing?.(writing = typing)
    })
    let wire = g.wire
    heard.online?.(wire?.connected() ?? true)
    let unwired = wire?.onConnection((up) => heard.online?.(up)) ??
      (() => {})
    stop.push(() => {
      unheard()
      unwired()
      watch.close()
    })
  }
  fetchAll()
  return {
    /** Read the conversation again now: the app came back to the front, for
     * what it missed while it slept, or an archive changed it. */
    reread: fetchAll,
    /** Stop following it. */
    stop: () => {
      gone = true
      for (let s of stop) s()
    },
  }
}
