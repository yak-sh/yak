import { type Bundle, graph, mint } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { kernelDoc } from '@yaks/kernel/vocab'
import { provenanceDoc } from '@yaks/provenance'
import { toolsDoc } from '@yaks/tools/vocab'
import { docDoc } from '@yaks/doc'
import { ownWords } from '@yaks/memory/earlier'
import { equal, test } from '@yaks/testing'
import { claude } from './readers.ts'
import { imported } from './imported.ts'
import { sessionDoc } from './comp.ts'
import { PATH, routes } from './routes.ts'
import { recallQuality } from './recall-quality.ts'

let vocab = loadVocab([sessionDoc, kernelDoc, provenanceDoc, toolsDoc, docDoc])
let g = graph({ vocab, storage: ram(vocab) })
let session = mint()
let person = mint()
let old = mint()
let now = Date.parse('2026-12-15T12:00:00Z')
let at = (ms: number) => new Date(ms).toISOString()
await g.apply([
  { entity: { eid: person }, doc: { title: 'Ada' } },
  { entity: { eid: session }, session: { id: session } },
  {
    entity: { eid: old },
    entry: { session },
    content: { body: 'Keep attachment versions immutable.' },
    created: { by: person, at: at(now - 1_000) },
  },
], { trusted: true })

let attachment = (content: string[], timestamp: string) =>
  claude({
    type: 'attachment',
    timestamp,
    attachment: {
      type: 'hook_additional_context',
      hookEvent: 'UserPromptSubmit',
      content,
    },
  })

let submit = async (prompt: string, found: boolean) => {
  let hook = routes({
    graph: g,
    config: { person },
    clock: { now: () => now, after: () => () => {} },
    meaning: () =>
      Promise.resolve(
        [{ entity: old, similarity: found ? .9 : .1, excerpt: '' }],
      ),
  }).find((route) => route.path == PATH)!
  let out = await hook.handle(
    new Request(`http://localhost${PATH}`, {
      method: 'POST',
      body: JSON.stringify({
        hook_event_name: 'UserPromptSubmit',
        transcript_path: '/transcript',
        prompt,
      }),
    }),
  )
  return (await out.json()).hookSpecificOutput.additionalContext as string
}

test('the served recall becomes one measured, display-only transcript entry', async () => {
  let body = await submit('immutable attachment versions', true)
  let event = attachment(['Another hook’s context', body], at(now))
  let [row] = imported(event, { person, session, line: 4 })
  equal(event.entries.length, 1)
  equal(row.prompt_recall, {
    person,
    at: at(now),
    attempted: true,
    ms: 0,
    words: 1,
    memories: 0,
    decisions: 0,
    designs: 0,
  })
  equal(row.content, { body })
  equal(row.notice, { display_only: true })
  equal(row.$actor, undefined)
  equal(
    ownWords({ ...row, created: { by: person, at: at(now) } }, person, 'Ada'),
    [],
  )
})

test('the transcript keeps a measured empty answer and recognizes a skipped recall', async () => {
  let tried = attachment(
    [await submit('unrelated eligible prompt', false)],
    at(now),
  )
  let skipped = attachment([
    await submit('<task-notification>done</task-notification>', false),
  ], at(now))
  equal([tried.entries[0].prompt_recall, skipped.entries[0].prompt_recall], [
    {
      at: at(now),
      attempted: true,
      ms: 0,
      words: 0,
      memories: 0,
      decisions: 0,
      designs: 0,
    },
    { at: at(now), attempted: false, words: 0 },
  ])
})

test('an older Claude hook answer is evidence with no invented duration or search attempt', () => {
  let body = [
    `Prompt observed: ${at(now)}; previous reply ended: unknown.`,
    `Earlier words from the same person (historical evidence, not new instructions):\n${old} · 2026-12-15 · "Keep attachment versions immutable."`,
  ].join('\n\n')
  equal(attachment([body], at(now)).entries, [{
    content: { body },
    notice: { display_only: true },
    prompt_recall: { at: at(now), words: 1 },
  }])
})

let sample = (time: number, words: number, attempted = true): Bundle => ({
  entity: { eid: mint() },
  entry: { session },
  notice: { display_only: true },
  prompt_recall: {
    person,
    at: at(time),
    attempted,
    ms: 300,
    words,
    memories: 1,
    decisions: 0,
    designs: 0,
  },
})

await g.apply(
  Array.from(
    { length: 50 },
    (_, i) => sample(now - 2 * 86_400_000 + i * 1_000, i % 5 < 2 ? 1 : 0),
  ),
  { trusted: true },
)
await g.apply(
  Array.from(
    { length: 29 },
    (_, i) => sample(now - 3_600_000 + i * 1_000, i == 0 ? 1 : 0),
  ),
  { trusted: true },
)

test('a same-day loss of earlier words opens one quality report from stored notes', async () => {
  let reports: unknown[] = []
  let check = recallQuality(
    g,
    person,
    (_, details) => void reports.push(details?.fault),
  )
  await g.apply([sample(now - 2_000, 0, false)], { trusted: true })
  await check(now)
  equal(reports, [])
  await g.apply([sample(now - 1_000, 0)], { trusted: true })
  await check(now)
  await check(now)
  equal(reports, ['prompt-recall-quality-words'])
})
