// A stored recording heard whole: each turn lands as a `heard_turn` row, then
// `heard` on the upload's entity, or `failed` with why. Where the bytes are, who
// hears them and who pays are its host's to lend.
import { line } from '@yaks/query'
import type { Attempt } from '@yaks/effects'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { derivedEid } from '@yaks/graph/identity'
import { token } from '@yaks/graph/sha256'
import { ModelError } from '@yaks/model'
import { SpeechError, type Turn } from './mod.ts'

/** What a recording held, and whether its provider tells speakers apart. */
export type Hearing = { turns: Turn[]; seconds: number; speakers: boolean }

/** Hear the upload `sha` as its row's `hearing` asks: what it held, or the
 * words that say why it can't be heard. */
export type Listen = (
  asked: { sha: string; type: string; request: Comp },
) => Promise<Hearing | { refused: string }>

/// turnId('r', 0) == turnId('r', 0) -> true
/** The row a heard recording's `n`th turn is, the same on every run. */
export let turnId = (recording: string, n: number): string =>
  derivedEid(`heard-turn|${recording}|${n}`)

// The turns written to the store in one write.
let BATCH = 50

/** What a recording heard leaves in its store: each turn, any turn an
 * earlier hearing left past these, and `heard` last, so a page that sees it
 * finds every turn. */
export let landed = (
  recording: string,
  got: { turns: Turn[]; seconds: number; speakers: boolean },
  had: string[],
): Bundle[][] => {
  let turns: Bundle[] = got.turns.map((turn, n) => ({
    entity: { eid: turnId(recording, n) },
    heard_turn: { recording, ...turn },
  }))
  let ids = new Set(turns.map((t) => t.entity.eid))
  let gone: Bundle[] = had.filter((eid) => !ids.has(eid)).map((eid) => ({
    entity: { eid },
    $delete: true,
  }))
  let batches: Bundle[][] = []
  for (let i = 0; i < turns.length; i += BATCH) {
    batches.push(turns.slice(i, i + BATCH))
  }
  return [...batches, [...gone, {
    entity: { eid: recording },
    heard: {
      seconds: got.seconds,
      turns: got.turns.length,
      speakers: got.speakers,
    },
    failed: null,
  }]]
}

/**
 * The upload `recording` heard and its turns written. A no that won't change (a
 * budget, speech paused, a recording the provider can't hear) and a last try
 * that failed leave `failed{reason}`; asking again tries again. `hearing.tried`
 * is written before the provider is asked and cleared where it fails, so a run
 * that finds it follows one cut off: it fails the hearing, never paying twice.
 */
export let hearWhole = async (
  g: Graph,
  listen: Listen,
  recording: string,
  attempt?: Attempt,
): Promise<void> => {
  let [row] = await g.get([recording])
  let attached = row?.attachment as Comp | undefined
  let sha = attached?.blob
  if (!row?.hearing || row.heard || typeof sha != 'string') return
  let fail = async (reason: string) =>
    void await g.apply([{
      entity: { eid: recording },
      failed: { reason },
    }], { trusted: true })
  let hearing = row.hearing as Comp
  if (hearing.tried) {
    return await fail(
      'Hearing this recording was cut off, and it may have been charged. ' +
        'Ask again to hear it.',
    )
  }
  // Whether the mark moved from `was` to `tried`: another run may move it first.
  let mark = async (was: unknown, tried: string | null) => {
    try {
      await g.apply([{
        entity: { eid: recording },
        hearing: { tried },
        $was: { hearing: { tried: token(was ?? null) } },
      }], { trusted: true })
      return true
    } catch (e) {
      if (e instanceof Stale) return false
      throw e
    }
  }
  let tried = new Date().toISOString()
  if (!await mark(hearing.tried, tried)) return
  let got
  try {
    got = await listen({
      sha,
      type: String(attached!.mime ?? '') || 'application/octet-stream',
      request: hearing,
    })
  } catch (e) {
    await mark(tried, null)
    let final = e instanceof ModelError ||
      e instanceof SpeechError && !e.retry
    if (final || attempt?.last()) {
      await fail(e instanceof Error ? e.message : String(e))
    }
    if (final) return
    throw e
  }
  if ('refused' in got) return await fail(got.refused)
  let had = await g.read(line`.heard_turn.recording=${recording}`)
  for (let batch of landed(recording, got, had.map((b) => b.entity.eid))) {
    await g.apply(batch, { trusted: true })
  }
}
