import { equal, test } from '@yaks/testing'
import { due, kept, stands } from './policy.js'

let use = (id: string) => ({ tool_use_id: id })
type Said = {
  text: string
  toolUses: { tool_use_id: string }[]
  toolResults?: { tool_use_id: string }[]
  handle?: string
}
let said = (text: string, uses: string[] = [], results?: string[]): Said => ({
  text,
  toolUses: uses.map(use),
  ...(results ? { toolResults: results.map(use) } : {}),
  handle: text || uses.join() || results?.join(),
})
let talk = [
  said('Jeff: look into it'),
  said('', ['t1']),
  said('', [], ['t1']),
  said('Looking.', ['t2']),
  said('', [], ['t2']),
  said('It is fixed.'),
]

test('an archived call leaves with its result; words stay, a mixed message without the call', () => {
  equal(kept(talk, new Set(['t1', 't2'])), [
    talk[0],
    { text: 'Looking.', toolUses: [] },
    talk[5],
  ])
})

test('nothing archived that the session holds leaves the very list', () => {
  equal(kept(talk, new Set(['t9'])) === talk, true)
})

test('a cache is due a minute after it expired, once per expiry', () => {
  let cache = { isWarm: false, expiresAt: 1_000 }
  equal(due(cache, 60_999, undefined), false)
  equal(due(cache, 61_000, undefined), true)
  equal(due(cache, 61_000, 1_000), false)
  equal(due({ ...cache, isWarm: true }, 61_000, undefined), false)
  equal(due({ isWarm: false }, 61_000, undefined), false)
})

test('what is left stands in place of a summary within half the window', () => {
  let all = ['x'.repeat(100), 'y'.repeat(100)], half = all.slice(0, 1)
  equal(stands(all, half, { tokens: 150_000, window: 200_000 }), true)
  equal(stands(all, all, { tokens: 150_000, window: 200_000 }), false)
  equal(stands(all, half, { window: 200_000 }), false)
})
