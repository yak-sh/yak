// A run waiting on budget: its wake, what lists it, and what takes it away.
import { test } from '@yaks/testing'
import { assertEquals, assertStringIncludes } from '@std/assert'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { wakeDoc } from '@yaks/wake'
import { sessionDoc } from './comp.ts'
import { planWait, planWaitLine, planWaits, unwait } from './plan-wait.ts'

let vocab = loadVocab([sessionDoc, wakeDoc])
let at = '2026-12-11T03:00:00.000Z'
let page = ['cut', 'busy'].map((eid) => ({ entity: { eid }, session: {} }))

test('a run waiting on budget is listed with when its operator hears, until something takes the wait away', async () => {
  let g = graph({ storage: ram(vocab), vocab })
  await g.apply([...page, planWait('cut', { at, note: 'resume it' })])
  assertEquals([...await planWaits(g)], [['cut', at]])
  let said = await planWaitLine(g, page)
  assertStringIncludes(said, 'cut waits on budget')
  assertStringIncludes(said, at)
  assertEquals(await unwait(g, 'busy'), [])
  await g.apply(await unwait(g, 'cut'))
  assertEquals([await planWaitLine(g, page), await unwait(g, 'cut')], ['', []])
})

test('a graph that keeps no wakes has no run waiting on budget', async () => {
  let bare = loadVocab([sessionDoc])
  let g = graph({ storage: ram(bare), vocab: bare })
  assertEquals([await planWaitLine(g, page), await unwait(g, 'cut')], ['', []])
})
