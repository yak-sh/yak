// What a texter throws keeps its kind between processes: `text_post` decides
// by it whether a text may go again.
import { equal, test } from '@yaks/testing'
import { Undeliverable, Unsent, Unsure } from '@yaks/host/senders'
import { CallFailed } from '@yaks/outside'
import { handed, handing } from './handed.ts'
import { Blocked, Denied } from './text.ts'

let text = { to: '+12695550142', text: 'Hi' }

for (
  let error of [
    new Blocked('STOP'),
    new Denied('wrong key'),
    new Undeliverable('no such number'),
    new Unsent('busy', 2000),
    new Unsure('no answer'),
  ]
) {
  test(`a texter's ${error.name} is ${error.name} on the other side`, async () => {
    let away = handed(handing({ send: () => Promise.reject(error) }))
    let got = await away.send(text).catch((e) => e)
    equal([got.constructor, got.message], [error.constructor, error.message])
  })
}

test('a texter that never answers leaves the text unsure', async () => {
  let gone = () => Promise.reject(new Error('gone'))
  let got = await handed({ send: gone, went: gone }).send(text).catch((e) => e)
  equal(got instanceof Unsure, true)
})

test('a failure already counted stays counted on the other side', async () => {
  let counted = async (cause: unknown) => {
    let error = new Unsent('busy', 1, undefined, { cause })
    let away = handed(handing({ send: () => Promise.reject(error) }))
    return (await away.send(text).catch((e) => e)).counted
  }
  equal(await counted(new CallFailed('busy', { counted: true })), true)
  equal(await counted(new CallFailed('busy')), undefined)
})
