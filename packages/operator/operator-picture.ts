import { reached, stagesOf } from './build-stages.ts'
import { type HelperLine, helperLine, type Place } from '@yaks/session/now'
import type { Bundle, Comp } from '@yaks/graph'
import { labelOf, type Tool } from '@yaks/model'
import { namer } from '@yaks/session/conversation-data'
import {
  type Helper,
  lines,
  type Offers,
  type Seen,
  type Thread,
  wire,
} from './operator-draw.ts'
import { onMachine } from '@yaks/model/machine'
import { frame, helperFrame } from './operator-view.ts'
import {
  type ActiveWork,
  activitySteps,
  OPERATOR,
  workNames,
} from './operator-tool-work.ts'

/** A helper's recorded work and execution location, before display labels. */
export type HelperPicture = {
  session: string
  title: string
  since: string
  entries: Bundle[]
  fork?: boolean
  place?: Place
  href?: string
  machine?: { machine?: unknown; model?: unknown }
  provider?: unknown
  model?: { eid: string; row?: Comp }
}

export let drawHelper = (
  picture: HelperPicture,
  names: ReturnType<typeof namer>,
  missing?: (error: Error) => void,
): HelperLine => {
  let { machine, provider, model, ...work } = picture
  let runs = machine
    ? String(machine.machine || 'Your machine')
    : onMachine(provider)
    ? 'Your machine'
    : undefined
  let label = machine
    ? machine.model
    : model && labelOf(model.row, missing, model.eid)
  return helperLine({
    ...work,
    who: OPERATOR,
    ...runs ? { runs } : {},
    ...label ? { model: String(label) } : {},
  }, workNames(names))
}

/** The transcript of an outside chat, only when its fold is read whole. */
export type ThreadPicture = Omit<Thread, 'lines' | 'who'> & {
  who?: string
  person?: string
  transcript?: { entries: Bundle[]; seen: SeenPicture }
}

type See = Omit<Seen, 'helpers' | 'threads'> & {
  helpers?: (Omit<Helper, 'line'> & { picture?: HelperPicture })[]
  threads?: Record<string, ThreadPicture>
}

/** Inputs to the transcript renderers, as JSON (including the two maps).
 * Asks are offered mostly the same tools, so each distinct tool is sent once,
 * in `offered`, and an offer lists its tools by their places there. An object
 * deployed before `offered` sends each offer's tools whole. */
export type SeenPicture = Omit<See, 'offers' | 'instructions'> & {
  offered?: Tool[]
  offers?: Record<string, number[] | Tool[]>
  instructions?: Record<string, string>
}

type Offered = Pick<SeenPicture, 'offered' | 'offers'>

let packed = (offers: Offers): Offered => {
  let places = new Map<string, number>()
  let offered: Tool[] = []
  let place = (tool: Tool) => {
    let key = JSON.stringify(tool)
    let at = places.get(key) ?? offered.push(tool) - 1
    places.set(key, at)
    return at
  }
  let lists = [...offers].map(([sha, tools]) =>
    [sha, tools.map(place)] as const
  )
  return { offered, offers: Object.fromEntries(lists) }
}

let unpacked = ({ offered, offers = {} }: Offered): Offers =>
  new Map(
    Object.entries(offers).map(([sha, tools]) => [
      sha,
      offered ? (tools as number[]).map((at) => offered[at]) : tools as Tool[],
    ]),
  )

export let seePicture = (
  { offers, instructions, ...seen }: See,
): SeenPicture => ({
  ...seen,
  ...offers?.size ? packed(offers) : {},
  ...instructions?.size
    ? { instructions: Object.fromEntries(instructions) }
    : {},
})

let drawThread = (
  { transcript, who, person, ...raw }: ThreadPicture,
): Thread => {
  let speaker = who?.replace(/^./, (c) => c.toUpperCase()) || 'An outside agent'
  let thread = { ...raw, who: speaker + (person ? ` for ${person}` : '') }
  if (!transcript) return thread
  let { entries } = transcript
  let seen = drawSeen(transcript.seen)
  return {
    ...thread,
    lines: wire(lines(entries, namer(seen), seen), entries, seen),
  }
}

// Between calls a helper's work says it is thinking, unless work it started
// is running; one that ended with no step to show says only that it thought.
let toolWork = (h: Helper, names: ReturnType<typeof namer>): Helper => {
  let work = [
    ...h.work ?? activitySteps(h.entries, names, h.href),
    ...h.children?.flatMap((c) => toolWork(c, names).work ?? []) ?? [],
  ]
  let { between, href } = h
  let shown = between &&
    (between.running ? !work.some((s) => s.running) : !work.length)
  return {
    session: h.session,
    call: h.call,
    entries: [],
    stages: (h.children ?? []).reduce(
      (all, c) => reached(all, toolWork(c, names).stages),
      h.stages ?? stagesOf(h.entries),
    ),
    work: shown ? [...work, { ...between!, ...href ? { href } : {} }] : work,
  }
}

export let drawSeen = (
  { helpers, threads, offered, offers, instructions, ...seen }: SeenPicture,
): Seen => ({
  ...seen,
  ...helpers
    ? {
      helpers: helpers.map(({ picture, ...h }) =>
        picture
          ? {
            ...toolWork(h, namer(seen)),
            line: drawHelper(picture, namer(seen)),
          }
          : toolWork(h, namer(seen))
      ),
    }
    : {},
  ...threads
    ? {
      threads: Object.fromEntries(
        Object.entries(threads).map(([eid, t]) => [eid, drawThread(t)]),
      ),
    }
    : {},
  ...offers ? { offers: unpacked({ offered, offers }) } : {},
  ...instructions
    ? { instructions: new Map(Object.entries(instructions)) }
    : {},
})

/** A step updates its own transcript, and a helper's also updates its parent. */
export type StepPicture =
  & {
    task: string
    entries: Bundle[]
    from: number
    seen: SeenPicture
    stands: Bundle[]
    helper?: HelperPicture | null
    active?: ActiveWork
  }
  & ({ started?: never; finalized: string[] } | {
    started: Omit<Helper, 'line'>
    finalized?: never
  })

let drawStep = (
  { task, entries, from, seen, stands, helper, started, finalized, active }:
    StepPicture,
): ReturnType<typeof frame> => {
  let shown = drawSeen(seen)
  let names = namer(shown)
  let line = helper ? drawHelper(helper, names) : undefined
  return started
    ? helperFrame(
      task,
      { ...started, line },
      entries,
      names,
      from,
      shown,
      stands,
      active,
    )
    : frame(task, entries, names, from, shown, line, stands, new Set(finalized))
}

export let drawSteps = (steps: StepPicture[]): ReturnType<typeof frame>[] =>
  steps.map(drawStep)

/** The host supplies the renderer. In-process readers use the same drawing. */
export type Paint = <T>(
  path: string,
  input: unknown,
  draw: () => T,
) => Promise<T>

export let paintHere: Paint = (_path, _input, draw) =>
  Promise.resolve().then(draw)
