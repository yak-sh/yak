// A picture a side of a round is, answered only where the page draws that
// side, and only to someone the space's store answers.
import { equal, test } from '@yaks/testing'
import type { Bucket } from '@yaks/blob'
import type { Bundle } from '@yaks/graph'
import { sideAnswer } from './operator-matches-answer.ts'
import { matchesRow } from './operator-matches.ts'
import { AT, SPACE, tapping } from './operator-matches_fixture_test.ts'

let space = { eid: SPACE, store: 'ada' }
let asked: string[] = []
let bucket = {
  get: (key: string) => {
    asked.push(key)
    return Promise.resolve({ body: 'bytes' })
  },
} as unknown as Pick<Bucket, 'get'>

let round = tapping()
round.card!.first = {
  ...round.card!.first,
  artifact: { address: 'c0ffee', media_type: 'image/png' },
}
let read = (): Promise<Bundle[]> =>
  Promise.resolve([matchesRow(SPACE, 'covers', round)])
let answer = (query: string, from = read) =>
  sideAnswer(new Request(AT + query), bucket, space, from)

test('a picture a side is opens in place, and is kept once asked for by its bytes', async () => {
  let shown = (await answer('?round=covers&side=warm&sha=c0ffee'))!
  equal(
    [shown.status, shown.headers.get('content-type'), await shown.text()],
    [200, 'image/png', 'bytes'],
  )
  equal(shown.headers.get('cache-control')!.includes('immutable'), true)
  equal(asked, ['ada/.operator/c0ffee'])
  let bare = (await answer('?round=covers&side=warm'))!
  equal(bare.headers.get('cache-control'), 'private, no-store')
})

test('a side the page does not draw, or a round the reader cannot read, answers 404', async () => {
  let before = asked.length
  equal((await answer('?round=covers&side=plain'))!.status, 404)
  equal((await answer('?round=covers&side=elsewhere'))!.status, 404)
  let unread = () => Promise.reject(Object.assign(new Error(), { status: 404 }))
  equal((await answer('?round=covers&side=warm', unread))!.status, 404)
  equal(asked.length, before)
  equal(await answer('?round=covers'), undefined)
})
