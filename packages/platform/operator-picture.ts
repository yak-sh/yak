import type { Bundle, Comp } from '@yaks/graph'
import { labelOf, type Tool } from '@yaks/model'
import { namer } from '@yaks/session/conversation'
import type { HelperLine } from './operator-aside.ts'
import {
  type Helper,
  lines,
  type Seen,
  type Thread,
  wire,
} from './operator-draw.ts'
import { onMachine } from './operator-machine.ts'
import { frame, helperFrame, helping, type Place } from './operator-view.ts'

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
  return helping({
    ...work,
    ...runs ? { runs } : {},
    ...label ? { model: String(label) } : {},
  }, names)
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

/** Inputs to the transcript renderers, as JSON (including the two maps). */
export type SeenPicture = Omit<See, 'offers' | 'instructions'> & {
  offers?: Record<string, Tool[]>
  instructions?: Record<string, string>
}

export let seePicture = (
  { offers, instructions, ...seen }: See,
): SeenPicture => ({
  ...seen,
  ...offers?.size ? { offers: Object.fromEntries(offers) } : {},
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

export let drawSeen = (
  { helpers, threads, offers, instructions, ...seen }: SeenPicture,
): Seen => ({
  ...seen,
  ...helpers
    ? {
      helpers: helpers.map(({ picture, ...h }) =>
        picture ? { ...h, line: drawHelper(picture, namer(seen)) } : h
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
  ...offers ? { offers: new Map(Object.entries(offers)) } : {},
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
    hush: boolean
    seen: SeenPicture
    stands: Bundle[]
    helper?: HelperPicture | null
  }
  & ({ started?: never; finalized: string[] } | {
    started: Omit<Helper, 'line'>
    finalized?: never
  })

let drawStep = (
  { task, entries, from, hush, seen, stands, helper, started, finalized }:
    StepPicture,
): ReturnType<typeof frame> => {
  let shown = drawSeen(seen)
  let names = namer(shown)
  let line = helper ? drawHelper(helper, names) : undefined
  let { operator } = started
    ? helperFrame(
      task,
      { ...started, line },
      entries,
      names,
      from,
      shown,
      stands,
    )
    : frame(task, entries, names, from, shown, line, stands, new Set(finalized))
  return { operator: hush ? { ...operator, said: [] } : operator }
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
