import { equal, test } from '@yaks/testing'
import { evaluate } from '../code-mode/testing.ts'
import type { Bundle, Comp, Tool as GraphTool } from '@yaks/graph'
import { argsOf, who } from '@yaks/graph/call'
import { wordsOf } from '@yaks/session'
import { codeTool } from './code.ts'
import { memory } from './memory.ts'
import { graphTools } from './tools.ts'

// Says where it was called, and by which session.
let where: GraphTool = {
  name: 'where',
  description: 'Say where this was called.',
  inputSchema: {
    type: 'object',
    properties: { cwd: { type: 'string' } },
    required: ['cwd'],
  },
  readOnly: true,
  run: (call) => [{
    entity: { eid: '$where' },
    content: { body: `${argsOf(call).cwd} ${who(call)?.via}` },
    output: { source: call.entity.eid },
  }],
}
let h = memory()
await h.g.apply([
  { entity: { eid: 'w' }, workspace: { root: '/tree' } },
  { entity: { eid: 'run' }, session: {}, home: { workspace: 'w' } },
  // The script's own call, as its transcript holds it before it runs.
  { entity: { eid: 'c' }, call: {} },
], { trusted: true })
let ctx = (id: string) => ({
  session: 'run',
  call: { entity: { eid: id } } as Bundle,
  entries: () => Promise.resolve([]),
})
let [direct] = graphTools(h.g, { tools: [where] })
let code = codeTool(h.g, { tools: [where], evaluate, strip: (_, s) => s })
let plain = wordsOf(await direct.run({}, ctx('a')))
let named = wordsOf(await direct.run({ cwd: '/other' }, ctx('b')))
let scripted = JSON.parse(wordsOf(
  await code.run({
    script: `let said = await Promise.all([
      tools.yaks.where({}), tools.yaks.where({cwd: '/other'})])
      return said.map((s) => s.content[0].text)`,
  }, ctx('c')),
))
h.close()

test("a tool that takes a directory is given its session's, unless told one", () => {
  equal([plain, named], ['/tree run', '/other run'])
})

test('a directory the session supplies is not asked of the model', () => {
  equal((direct.parameters as Comp).required, [])
})

test("a script's calls are its session's, made in its directory", () => {
  equal(scripted.value, ['/tree run', '/other run'])
})
