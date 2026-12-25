// A transcript-only hook is a local command even when its configured graph
// cannot be opened. Validation and session-start delegation still apply.
import { memory } from '@yaks/file/memory'
import * as io from '@yaks/file/io'
import { equal, test } from '@yaks/testing'
import { cli } from './run.ts'
import { TOOLS, YAK } from './main.ts'

let dir = memory()
let config = `${dir}/yak.json`
let spool = `${dir}/tracker`
io.writeTextFileSync(
  config,
  JSON.stringify({
    db: dir,
    duties: false,
    plugins: ['@yaks/kernel', '@yaks/doc', '@yaks/session'],
    tracker: { spool },
  }),
)
let transcript = `${dir}/transcript.jsonl`
io.writeTextFileSync(
  transcript,
  JSON.stringify({
    type: 'assistant',
    timestamp: '2026-10-17T18:00:00Z',
    message: { stop_reason: 'end_turn' },
  }) + '\n',
)
let hook = JSON.stringify({
  hook_event_name: 'UserPromptSubmit',
  transcript_path: transcript,
})
let said: string[] = []
let errors: string[] = []
let run = (payload: string, ...extra: string[]) => {
  said.length = errors.length = 0
  return cli(TOOLS, {
    ...YAK,
    argv: [
      '--config',
      config,
      'session',
      'context',
      '--hook',
      payload,
      ...extra,
    ],
    out: (line) => {
      said.push(line)
    },
    note: (line) => {
      errors.push(line)
    },
  })
}
// Run each CLI scenario before timing its assertions. The database path is
// a directory, so any attempt to open SQLite is a real failure.
let snapshot = async (payload: string, ...extra: string[]) => {
  let code = await run(payload, ...extra)
  return { code, said: [...said], errors: [...errors] }
}
let prompt = await snapshot(hook)
let empty = await snapshot('{}')
let invalid = await snapshot(hook, '--not-an-argument', 'x')
let timedOut = await (async () => {
  let key = 'YAK_PROMPT_HOOK_EXIT'
  let prior = Deno.env.get(key)
  Deno.env.set(key, '28')
  try {
    return await snapshot(hook)
  } finally {
    if (prior === undefined) Deno.env.delete(key)
    else Deno.env.set(key, prior)
  }
})()
// The CLI can also spool a slow-command report on a busy runner.
let report = [...io.readDirSync(spool)].flatMap(({ name }) =>
  JSON.parse(io.readTextFileSync(`${spool}/${name}`))
).find((row) => row.error?.tags?.step == 'prompt recall transport')

test('a local context hook succeeds without an openable graph', () => {
  equal(prompt.code, 0)
  equal(prompt.errors, [])
  equal(prompt.said.length, 1)
  equal(
    prompt.said[0].endsWith('previous reply ended: 2026-10-17T18:00:00.000Z.'),
    true,
  )
})

test('a timed out prompt transport reports to the spool and keeps local timing', () => {
  equal(timedOut.code, 0)
  equal(timedOut.said.length, 1)
  equal(
    timedOut.said[0].endsWith(
      'previous reply ended: 2026-10-17T18:00:00.000Z.',
    ),
    true,
  )
  equal(
    report?.exception.value,
    'The prompt recall hook timed out before it received an HTTP answer',
  )
  equal(report?.error.tags.curl_exit, '28')
})
test('an empty local context hook never opens the configured graph', () => {
  equal(empty, { code: 0, said: [], errors: [] })
})
test('local context hooks still refuse undeclared tool arguments', () => {
  equal(invalid.code, 2)
  equal(invalid.said, [])
})
