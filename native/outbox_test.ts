import { equal, test } from '@yaks/testing'
import { messageKey, unsentIn } from '@yaks/operator/operator-message'
import { phoneOutbox } from './outbox.ts'

let shelf = (rows: Record<string, string>) => {
  let kept = new Map(Object.entries(rows))
  return {
    kept,
    get length() {
      return kept.size
    },
    key: (i: number) => [...kept.keys()][i] ?? null,
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  }
}

test('messages an earlier shell kept are moved in once, under their own requests', async () => {
  let files = [{ uri: 'file:///a.png', name: 'a.png', type: 'image/png' }]
  let web = shelf({
    'yaks:outbox:ada': JSON.stringify([
      { request: 'r1', to: 'operator', say: 'One', files, at: 5 },
      { request: 'r2', to: 'machine', say: 'Two', files: [], at: 5 },
    ]),
    'yaks:outbox:bea': JSON.stringify([
      {
        request: 'r3',
        to: 'operator',
        say: 'No',
        files: [],
        at: 1,
        refused: 'Too big.',
      },
    ]),
    'yaks:person': 'P',
  })
  let rows = await phoneOutbox(web, 'P').load()
  equal(
    unsentIn(rows).map((
      m,
    ) => [m.request, m.space, m.to, m.say, m.files.length, m.refused]),
    [
      ['r3', 'bea', 'operator', 'No', 0, 'Too big.'],
      ['r1', 'ada', 'operator', 'One', 1, undefined],
      ['r2', 'ada', 'machine', 'Two', 0, undefined],
    ],
  )
  equal(rows.find((r) => r.key == messageKey('r3'))?.state, 'refused')
  equal([...web.kept.keys()].filter((k) => k.startsWith('yaks:outbox')), [])
  equal((await phoneOutbox(web, 'P').load()).length, 3)
})
