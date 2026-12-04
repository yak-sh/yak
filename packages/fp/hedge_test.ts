/// <reference lib="deno.ns" />
// A read that stalls past its grace is asked again, and the first answer wins.

import { clock, equal, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import { hedge } from './mod.ts'

// Reads that settle when told: `reads[i].resolve('…')`.
let reads = () => {
  let sent: PromiseWithResolvers<string>[] = []
  let read = () => {
    let r = Promise.withResolvers<string>()
    sent.push(r)
    return r.promise
  }
  return { sent, read }
}

test('a read that answers within its grace is sent once', async () => {
  let time = clock(), { sent, read } = reads()
  let answer = hedge(read, 1000, time)
  sent[0].resolve('a')
  equal(await answer, 'a')
  await time.advance(5000)
  equal(sent.length, 1)
})

test('a stalled read is sent again, and the second answer wins', async () => {
  let time = clock(), { sent, read } = reads()
  let answer = hedge(read, 1000, time)
  await time.advance(1000)
  equal(sent.length, 2)
  sent[1].resolve('b')
  equal(await answer, 'b')
  sent[0].resolve('a')
})

test('the first read failing before the grace fails at once', async () => {
  let time = clock(), { sent, read } = reads()
  let answer = hedge(read, 1000, time)
  sent[0].reject(Error('gone'))
  await assertRejects(() => answer, Error, 'gone')
  await time.advance(5000)
  equal(sent.length, 1)
})

test('one failed read of two waits for the other', async () => {
  let time = clock(), { sent, read } = reads()
  let answer = hedge(read, 1000, time)
  await time.advance(1000)
  sent[0].reject(Error('gone'))
  sent[1].resolve('b')
  equal(await answer, 'b')
})

test('two failed reads fail with the first one’s error', async () => {
  let time = clock(), { sent, read } = reads()
  let answer = hedge(read, 1000, time)
  await time.advance(1000)
  sent[1].reject(Error('second'))
  sent[0].reject(Error('first'))
  await assertRejects(() => answer, Error, 'first')
})
