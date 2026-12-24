// The standing brief lists the helpers still working at about the same cost,
// however many finished before them.
import { ok, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { seenBy } from '@yaks/operator/operator-access'
import { standingBrief } from '@yaks/operator/operator-brief'
import { extend } from '@yaks/project/graph'
import { sessionDerived } from '@yaks/session/status'
import { storage } from '@yaks/sqlite'
import { stepping } from '../../packages/sqlite/testing.ts'
import { NUMBERS, operatorVocab } from './operator-store.ts'
import { operatorMemory } from './operator-testing.ts'

let id = () => crypto.randomUUID()
let { driver, steps } = stepping()
let sqlite = storage(driver, operatorVocab, {
  number: NUMBERS,
  derived: sessionDerived(operatorVocab),
  extend: extend(),
})
sqlite.install()
let store = operatorMemory(sqlite)
let person = id()

// A conversation that started `n` helpers which answered, and one before
// them still working.
let talk = async (n: number) => {
  let conversation = id()
  let helper = (title: string, done: boolean): Bundle[] => {
    let eid = id(), said = id(), ask = id()
    return [
      {
        entity: { eid },
        session: {},
        spawned: { parent: conversation },
        dispatch: { state: done ? 'settled' : 'active' },
        doc: { title },
      },
      {
        entity: { eid: said },
        entry: { session: eid, seq: 1 },
        content: { body: 'Help with this' },
      },
      ...done
        ? [
          {
            entity: { eid: ask },
            entry: { session: eid, seq: 2 },
            ask: { through: said },
          },
          {
            entity: { eid: id() },
            entry: { session: eid, seq: 3 },
            content: { body: 'Done' },
            output: { source: ask },
          },
        ]
        : [],
    ]
  }
  await store.g.apply([
    {
      entity: { eid: conversation },
      session: {},
      works_for: { person },
      main_conversation: {},
    },
    ...helper('Still working', false),
  ], { trusted: true })
  for (let i = 0; i < n; i += 50) {
    await store.g.apply(
      Array.from(
        { length: Math.min(50, n - i) },
        (_, j) => helper(`Finished ${i + j}`, true),
      ).flat(),
      { trusted: true },
    )
  }
  return conversation
}
let cost = async (session: string) => {
  let g = seenBy(store, { person, member: true })
  await standingBrief(g, { person, session }, store.g)
  let before = steps()
  let text = await standingBrief(g, { person, session }, store.g)
  ok(text.includes('Still working'))
  ok(!text.includes('Finished'))
  return steps() - before
}

test('the standing brief costs about the same beside many finished helpers as beside few', async () => {
  let few = await cost(await talk(5)), many = await cost(await talk(300))
  ok(
    many < few * 1.3,
    `${few} steps beside 5 finished helpers, ${many} beside 300`,
  )
})
