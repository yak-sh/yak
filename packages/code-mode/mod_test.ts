// `code_mode`'s own answer is heard when a call its script made answered words
// nobody here wrote.
import { equal, test } from '@yaks/testing'
import { type Bundle, graph, mint } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { registry, runner, toolEid, toolsDoc } from '@yaks/tools'
import { spineDoc } from '@yaks/kernel/vocab'
import { provenanceDoc } from '@yaks/provenance/vocab'
import { tool } from './mod.ts'
import { evaluate } from './testing.ts'

let answering = (name: string, more: Record<string, unknown>) => ({
  name,
  description: name,
  readOnly: true,
  inputSchema: { type: 'object', properties: {} },
  run: (): Bundle[] => [
    { entity: { eid: mint() }, content: { body: name }, ...more },
  ],
})
let vocab = loadVocab([spineDoc, provenanceDoc, toolsDoc])
let g = graph({ vocab, storage: ram(vocab) })
let tools = registry([{
  name: 'yaks',
  tools: [
    answering('page', { heard: {} }),
    answering('failed', { heard: {}, refusal: { code: 'mcp_tool' } }),
    answering('own', {}),
  ],
}])
let code = tool(tools, runner(g, { tools }), evaluate, (_, source) => source)
let heard = async (name: string) => {
  let [out] = await code.run!(
    {
      entity: { eid: mint() },
      call: {
        to: toolEid('code_mode'),
        args: { script: `return await tools.yaks.${name}({})` },
      },
    },
    g as never,
  ) as Bundle[]
  return out.heard
}

test('a nested answer marked heard marks the script’s own, an error too', async () => {
  equal(
    [await heard('page'), await heard('failed'), await heard('own')],
    [{}, {}, undefined],
  )
})
