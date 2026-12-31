// What a person said before about the lines a session is changing, for the
// answers to its tool calls: the native runner's (@yaks/harness) and the hook
// door's (./routes.ts). It starts from what Git says the checkout replaced, so
// an edit made by a command counts like one made by an edit tool. Each line's
// history is walked once, and each person's words are said once per context.
//
// It only informs. A call waits WAIT ms at most: a longer walk goes on, and
// what it finds is said with the next call.
import { deadline } from '@yaks/fp'
import { behind, replaced, sizes, type Span } from '@yaks/git/behind'
import { type Run, run } from '@yaks/git/land'
import type { Bundle, Eid, Graph } from '@yaks/graph'
import { words } from '@yaks/memory'
import { focus, newest, settled, settledSaid } from './settled.ts'

/** How long a call's answer waits for what was said before (ms). */
export let WAIT = 400

// The most one answer adds, in characters: Claude Code cuts a hook's context
// at 10,000.
let ROOM = 9000

// What the line opening an answer takes, in characters, at most, and what a
// heading over each of the words does.
let OPENING = 300
let HEAD = 120

// The most lines a commit changed for its words to be said unasked, and how
// many are said at once, the most focused first: the rest come with later
// calls. A rewrite of a page can have a hundred remarks behind it.
let FOCUS = 300
let MOST = 6

// How many contexts are remembered; the oldest is forgotten first, which
// costs it one repeat.
let CONTEXTS = 500

// What one checkout replaced, and what was said of it.
type Place = {
  base?: string
  walked: Set<string>
  found: Map<Eid, { said: Bundle; size: number }>
  looking: Promise<void>
}

/** What a lookup is made with. */
export type Looking = {
  git?: Run
  /** null waits for the whole history */
  wait?: number | null
  report?: (error: unknown) => unknown
}

let at = <T>(all: Map<string, T>, key: string, make: () => T): T => {
  let held = all.get(key) ?? make()
  all.delete(key)
  all.set(key, held)
  if (all.size > CONTEXTS) all.delete(all.keys().next().value!)
  return held
}

let key = (s: Span) => `${s.from}-${s.to} ${s.path}`

/** Who is told, asked for only once there is something to say. */
export type Listener = {
  /** names the context: another name, once compacted, hears it all again */
  context: string
  /** whether these words already stand in front of it */
  holds?: (said: Bundle) => boolean
  /** how many characters its answer has room for: words past it wait for a
   * later call, since a trimmed answer could cut them */
  room?: number
}

/** A process's memory of what each checkout replaced and each context was
 * told. */
export type Before = {
  /** What was said of the lines the checkout at `cwd` has replaced, less what
   * the listener was already told or holds. '' for nothing new. */
  said: (
    cwd: string,
    listener: () => Listener | Promise<Listener>,
  ) => Promise<string>
  /** `context` was compacted: what it was told is said again when it bears. */
  forget: (context: string) => void
  /** Every history now being read has been. */
  settle: () => Promise<void>
}

/** Look up what was said before in `g`. */
export let before = (
  g: Pick<Graph, 'vocab' | 'read' | 'get'>,
  { git = run, wait = WAIT, report }: Looking = {},
): Before => {
  let places = new Map<string, Place>()
  let told = new Map<string, Set<Eid>>()
  let roots = new Map<string, Promise<string>>()
  let rootOf = async (cwd: string) => {
    let root = await at(
      roots,
      cwd,
      () =>
        git(['rev-parse', '--show-toplevel'], cwd)
          .then((r) => r.ok ? r.out.trim() : ''),
    )
    if (!root) roots.delete(cwd)
    return root
  }
  let look = async (place: Place, cwd: string) => {
    let now = await replaced(git, cwd)
    if (!now) return
    if (now.base != place.base) {
      place.base = now.base
      place.walked.clear()
      place.found.clear()
    }
    let fresh = now.spans.filter((s) => !place.walked.has(key(s)))
    if (!fresh.length) return
    let shas = await behind(git, now.root, now.base, fresh)
    let found = await settled(g, shas)
    let sized = await sizes(
      git,
      now.root,
      [...new Set(found.flatMap((f) => f.shas))],
    )
    for (let f of found) {
      let eid = f.said.entity.eid
      let size = Math.min(
        focus(f, sized),
        place.found.get(eid)?.size ?? Infinity,
      )
      if (size <= FOCUS) place.found.set(eid, { said: f.said, size })
    }
    for (let s of fresh) place.walked.add(key(s))
  }
  return {
    said: async (cwd, listener) => {
      if (!g.vocab.comp('commit') || !g.vocab.comp('cites')) return ''
      let root = await rootOf(cwd)
      if (!root) return ''
      let place = at<Place>(places, root, () => ({
        walked: new Set(),
        found: new Map(),
        looking: Promise.resolve(),
      }))
      let looking = place.looking = place.looking.then(() => look(place, root))
        .catch(async (error) => {
          await report?.(error)
        })
      await deadline(looking, { wait }, undefined, 'Words said before')
      if (!place.found.size) return ''
      let { context, holds, room = ROOM } = await listener()
      let had = at(told, context, () => new Set<Eid>())
      let sizeOf = (b: Bundle) => place.found.get(b.entity.eid)!.size
      let fresh = newest(
        [...place.found.values()].map((f) => f.said)
          .filter((b) => !had.has(b.entity.eid)),
      ).sort((a, b) => sizeOf(a) - sizeOf(b))
      let telling: Bundle[] = []
      room -= OPENING
      for (let b of fresh) {
        if (!holds?.(b)) {
          if (telling.length == MOST) break
          room -= words(b).length + HEAD
          if (room < 0) break
          telling.push(b)
        }
        had.add(b.entity.eid)
      }
      return await settledSaid(g, newest(telling))
    },
    forget: (context) => {
      told.delete(context)
    },
    settle: async () => {
      await Promise.all([...places.values()].map((p) => p.looking))
    },
  }
}

let kept = new WeakMap<object, Before>()

/** The one memory this process keeps for `g`. */
export let beforeIn = (
  g: Pick<Graph, 'vocab' | 'read' | 'get'>,
  o: Looking = {},
): Before => {
  let held = kept.get(g) ?? before(g, o)
  kept.set(g, held)
  return held
}
