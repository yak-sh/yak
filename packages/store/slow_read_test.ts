// A slow read is logged by its caller, whose clock moves while the store computes.
import { equal, test } from '@yaks/testing'
import { slowRead } from './door.ts'

let ran = async (ms: number, held: string | null, fail = false) => {
  let at = 0, told: Record<string, unknown>[] = []
  await slowRead(
    'ada/notes',
    new Request('http://store/query?q=.note.text=private', {
      headers: { 'x-yak-branch': '4' },
    }),
    () => {
      at += ms
      return fail ? Promise.reject(new Error('gone')) : Promise.resolve(
        new Response('[]', { headers: held ? { 'x-yak-held': held } : {} }),
      )
    },
    () => at,
    (_said, detail) => void told.push(detail),
  ).catch(() => {})
  return told.map(({ asked, branch, ms, queued_ms, answered }) => ({
    asked,
    branch,
    ms,
    queued_ms,
    answered,
  }))
}
let line = {
  asked: '/query?q=.note.text=?',
  branch: '4',
  ms: 4000,
  queued_ms: 0,
  answered: true,
}

test('a read the store computed over is logged with its query, values hidden', async () =>
  equal(await ran(4000, '0,9000,0'), [line]))

test('a quick read, and one that only queued behind other work, is not logged', async () =>
  equal([await ran(200, '0,9000,0'), await ran(4000, '0,9000,3900')], [[], []]))

test('a read its caller gave up on is logged as unanswered', async () =>
  equal(await ran(4000, null, true), [{ ...line, answered: false }]))
