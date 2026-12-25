import { assertEquals, assertStringIncludes } from '@std/assert'
import { effectEid, effectResult } from '@yaks/effects/invocation'
import { type Bundle, type Comp, mint } from '@yaks/graph'
import { line } from '@yaks/query'
import { test } from '@yaks/testing'
import { sandboxes } from '../../packages/sandbox/testing.ts'
import { vale } from './models-probe.ts'

let box = sandboxes(() => ({ running: true, stdout: 'running output' }))
let model = 'typesafe/jev'
let manifest = {
  $defs: {
    prompt_in: {
      type: 'object',
      properties: { text: { type: 'string' } },
    },
    ask_ai: {
      effect: true,
      match: '*prompt_in, .prompt_in.text=$prompt',
      owe: 'fetch',
      args: {
        url: 'https://ada.yaks.app/vale/api/ai/run',
        method: 'POST',
        body: { model, input: { prompt: '$prompt' } },
      },
    },
  },
}
let relayed = new Set<string>()
let app = await vale(
  () => ({
    response: 'from Workers AI',
    usage: { input_tokens: 1, output_tokens: 1 },
  }),
  {
    deploy: false,
    steps: (effect) => void relayed.add(effect),
    env: { WORKBENCH: box.WORKBENCH },
  },
)

let installed = await app.send('/vocab', manifest)
assertEquals(installed.status, 200, await installed.text())

let write = async (rows: Bundle[]) => {
  let res = await app.send('/apply', rows)
  assertEquals(res.status, 200, await res.text())
  await app.settled()
}

let value = (answer: Bundle) => (answer.output as Comp).value as Comp
let body = (answer: Bundle) => String((answer.content as Comp).body)
let call = async (name: string, args: Comp) => {
  let id = mint()
  await write([{ entity: { eid: id }, call: { to: effectEid(name), args } }])
  let [answer] = await app.read(line`.entity.eid=${effectResult(id)}&*`)
  assertEquals((answer.result as Comp).call, id)
  return answer
}

test('a store match fetches a model at its app URL and addresses the answer to the subject', async () => {
  let eid = mint()
  await write([{ entity: { eid }, prompt_in: { text: 'from a graph match' } }])
  let [answer] = await app.read(line`.output.source=${eid}&?result&?content`)
  assertEquals(value(answer).status, 200)
  assertStringIncludes(body(answer), 'from Workers AI')
  assertEquals((answer.result as Comp).call, undefined)
  assertEquals(app.asked.map(({ input }) => input.prompt), [
    'from a graph match',
  ])
})

test('workspace effects give a store command a durable handle and an exit', async () => {
  let workspace = mint()
  await write([{
    entity: { eid: workspace },
    workspace: { root: '/workspace' },
  }])
  assertEquals(
    body(await call('write', { workspace, path: 'note', body: 'hi' })),
    'wrote note',
  )
  assertEquals(body(await call('read', { workspace, path: 'note' })), 'hi')
  let shell = await call('shell', { workspace, command: 'fixture', timeout: 0 })
  assertStringIncludes(body(shell), 'still running')
  let process = value(shell).process as string
  let [row] = await app.read(line`.entity.eid=${process}&?process&?exit`)
  assertEquals((row.process as Comp).workspace, workspace)
  assertEquals(row.exit, undefined)
  await call('stop', { process })
  let waited = await call('wait', { process })
  assertEquals(value(waited).exit, { code: null })
  assertStringIncludes(body(waited), 'running output')
})

test('yak-steps claims every operation', () => {
  assertEquals(
    ['fetch', 'read', 'shell', 'stop', 'wait', 'write']
      .filter((name) => !relayed.has(name)),
    [],
  )
})
