import { equal, test, throws } from '@yaks/testing'
import { graph, mint } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { again, began, changing } from './script-runs.ts'
import { storeIn } from './repl-rows.ts'
import { codeModeDoc } from './vocab.ts'

let vocab = loadVocab([codeModeDoc])
let kept = () => ({
  store: storeIn(graph({ vocab, storage: ram(vocab) })),
  by: mint(),
})

test('a script that had only read is taken up again once, and its old attempt may change nothing', async () => {
  let runs = kept(), call = mint()
  let first = await began(runs, call)
  let second = (await again(runs, call))!
  equal(typeof second, 'string')
  await throws(() => changing(runs, call, first, 0))
  await changing(runs, call, second, 0)
  equal(await again(runs, call), undefined)
})

test('a script that may have changed something, or left no record, is not taken up again', async () => {
  let runs = kept(), call = mint()
  await changing(runs, call, await began(runs, call), 0)
  equal(await again(runs, call), undefined)
  equal(await again(runs, mint()), undefined)
})

test('a call not taken up again says why', async () => {
  let runs = kept(), call = mint(), wrote = mint(), why: string[] = []
  let asked = (eid: string) => again(runs, eid, (w) => why.push(w))
  await began(runs, call)
  await asked(call)
  await asked(call)
  await changing(runs, wrote, await began(runs, wrote), 0)
  await asked(wrote)
  await asked(mint())
  equal(why, [
    'already run again',
    'may have changed at 1970-01-01T00:00:00.000Z',
    'no record',
  ])
})

test('two recoveries of one call take it up once', async () => {
  let runs = kept(), call = mint()
  await began(runs, call)
  let took = await Promise.all([again(runs, call), again(runs, call)])
  equal(took.filter(Boolean).length, 1)
})
