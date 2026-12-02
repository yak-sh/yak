import type { Bundle } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import { coldFork } from './fork.ts'
import { project } from './project.ts'

let entry = (
  eid: string,
  seq: number,
  rest: Omit<Bundle, 'entity'>,
): Bundle => ({
  entity: { eid },
  entry: { session: 'root', seq },
  ...rest,
})
let user = entry('old', 1, { content: { body: 'Earlier request' } })
let report = entry('report', 2, {
  notice: {},
  delivery: { child: 'child-of-old' },
  output: {},
  content: { body: 'Earlier report' },
})
let ask = entry('ask', 3, {
  ask: {},
  openai: { cache_expires_at: '2026-12-02T15:00:00Z' },
})
let request = entry('new', 4, { content: { body: 'Latest request' } })
let items = (at: string) => [
  user,
  report,
  ask,
  request,
  entry('next', 5, {
    ask: { through: 'new', elided_before: 4 },
    created: { at },
  }),
]

test('a fork uses the cache state before its parent began answering the request', () => {
  equal(
    coldFork(items('2026-12-02T14:59:00Z'), 'root', request, request),
    undefined,
  )
  let cold = coldFork(items('2026-12-02T15:02:00Z'), 'root', request, request)
  equal(cold?.before, 4)
  equal([...cold?.visible ?? []], ['old', 'new'])
})

test('the historical recap precedes the retained conversation in the model prompt', () => {
  let recap = entry('recap', 5, {
    prompt: { scope: 'recap' },
    content: { body: 'Earlier in Recipe Box' },
  })
  let transcript = [user, request, recap]
  let texts = project(transcript, transcript, new Map()).map((item) =>
    'text' in item ? item.text.replace(/^From .*:\n/, '') : ''
  )
  equal(texts, ['Earlier in Recipe Box', 'Earlier request', 'Latest request'])
})
