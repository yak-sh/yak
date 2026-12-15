import { type RecallAnswer, recalledItems } from '@yaks/memory/earlier'
import type { Comps } from './readers.ts'

// Claude keeps a prompt hook's additional context but drops its duration.
// Keep the measurement in that same note, including empty answers.
export let recallTiming = ({ attempted, counts }: RecallAnswer, ms: number) =>
  attempted
    ? `Recall: ${ms}ms (${counts.words}/${counts.memories}/${counts.decisions}/${counts.designs}).`
    : 'Recall: skipped.'

let recorded = /^Recall: (?:(\d+)ms \((\d+)\/(\d+)\/(\d+)\/(\d+)\)|skipped)\.$/m
let timing =
  /^Prompt (?:sent|observed): [^\n]+; previous reply ended: [^\n]+\.$/m

// Older hooks left their timing line and their answer, but did not record the
// duration or whether a search was attempted. Keep that evidence as it was.
let historical = (body: string) => ({
  words: recalledItems(
    body.split('\n\n').filter((block) =>
      block.startsWith('Earlier words from the same person (')
    ).join('\n\n'),
  ).length,
})

export let hookRecall = (content: unknown, at: string | undefined): Comps[] => {
  if (!at || !Number.isFinite(Date.parse(at))) return []
  let notes = (Array.isArray(content) ? content : [content])
    .filter((body): body is string => typeof body == 'string')
  let body = notes.find((body) => recorded.test(body)) ??
    notes.find((body) => timing.test(body))
  if (!body) return []
  let measured = recorded.exec(body)
  let [, ms, words, memories, decisions, designs] = measured ?? []
  let counts = ms === undefined ? historical(body) : {
    ms: +ms,
    words: +words,
    memories: +memories,
    decisions: +decisions,
    designs: +designs,
  }
  return [{
    content: { body },
    notice: { display_only: true },
    prompt_recall: {
      at,
      ...measured ? { attempted: ms !== undefined } : {},
      ...counts,
    },
  }]
}
