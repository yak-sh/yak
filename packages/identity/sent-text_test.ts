import type { Bundle } from '@yaks/graph'
import { equal, test, throws } from '@yaks/testing'
import { sendPlatformText } from './sent-text.ts'

let PHONE = '+12695550142'
let AT = '2026-12-29T12:00:00.000Z'
let now = () => Date.parse(AT)
let capture = () => {
  let texts: Bundle[] = []
  return {
    texts,
    apply: (rows: Bundle[]) => (texts.push(...rows), Promise.resolve(rows)),
  }
}

test('the carrier gets the code but the text row only records that a code was sent', async () => {
  let store = capture()
  let words = 'Your sign-in code is 123456.'
  await sendPlatformText(
    store,
    (asked) => {
      equal(asked.text, words)
      equal(store.texts, [])
      return Promise.resolve({ id: 'one', sent: words, from: '+18885550100' })
    },
    { to: PHONE, text: words },
    'sign-in code',
    now,
  )
  let [{ text, doc, delivered, deliver }] = store.texts
  equal(text, {
    to: PHONE,
    at: AT,
    message_id: 'one',
    from: '+18885550100',
    cut: true,
  })
  equal(doc, { body: 'yaks.app sent a sign-in code. The code is omitted.' })
  equal(delivered, { at: AT })
  equal(deliver, undefined)
})

test('a carrier refusal leaves no platform text in history', async () => {
  let store = capture()
  await throws(
    () =>
      sendPlatformText(store, () => Promise.reject(new Error('refused')), {
        to: PHONE,
        text: 'Welcome',
      }),
    'refused',
  )
  equal(store.texts, [])
})
