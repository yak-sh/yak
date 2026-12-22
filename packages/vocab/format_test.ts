import { equal, test, throws } from '@yaks/testing'
import { loadVocab, vocabFormat } from './mod.ts'
import { toolsIn } from './tools.ts'
import type { VocabDoc } from './types.ts'

// A tool as it was declared before `positional`, the rest named twice.
let old = (options: unknown) =>
  ({
    $defs: {
      note: { component: true, properties: { text: { type: 'string' } } },
      give: {
        tool: true,
        description: 'Give things',
        input: { to: { type: 'string' }, what: { type: 'string' } },
        options,
      },
    },
  }) as VocabDoc

let doc = old({ positional: ['to', 'what'], rest: 'what', short: { t: 'to' } })

test('every vocabulary reader runs an old declaration forward', () => {
  let [tool] = toolsIn(doc)
  equal(tool.positional, ['to', 'what...'])
  equal(tool.inputSchema?.properties, {
    to: { type: 'string', short: 't' },
    what: { type: 'string' },
  })
  equal(loadVocab(doc).docs[0].$defs?.give.options, undefined)
  equal(toolsIn(old(null))[0].positional, undefined)
})

test('an old declaration the step cannot carry is refused by name', async () => {
  await throws(() => vocabFormat.read(old({ other: 'to' })), 'give: ')
})
