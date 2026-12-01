import type { Bundle } from '@yaks/graph'
import { mint } from '@yaks/graph/identity'
import { equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { drawing } from './readable.ts'

let vocab = loadVocab({
  $defs: {
    doc: {
      component: true,
      properties: { body: { type: 'string', prose: true } },
    },
  },
})
let target = mint()
let held = () => Promise.resolve(() => 'T-12')
let note = (body: string): Bundle => ({
  entity: { eid: mint() },
  doc: { body },
})
let short = note(`See ${target}.`)
let code = note(`\`\`\`\n${`literal ${target}\n`.repeat(2000)}\`\`\``)

test('large prose replies draw on the reader with the same entity names', async () => {
  let delegated = 0
  let draw = drawing(vocab, held, (answer) => {
    delegated++
    return drawing(vocab, held)(answer)
  })
  let named = { ...short, doc: { body: 'See T-12.' } }
  equal(await draw([short]), [named])
  equal(delegated, 0)
  equal(await draw([code, short]), [code, named])
  equal(delegated, 1)
})
