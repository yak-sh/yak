import { equal, test } from '@yaks/testing'
import { letters, mailed, sending } from './testing.ts'

test('mailed returns the new delivery rather than a spent code', async () => {
  let mail = sending()
  let k = { mail }
  let to = 'probe@example.test'
  let sent = (code: string) =>
    mail.binding.send({ to, subject: `Code ${code}` })
  await sent('111111')
  let received = letters(k, to).length
  await sent('222222')
  equal(await mailed(k, to, received), '222222')
})

test('a delivered letter does not wait for an unrelated shared-kernel alarm', async () => {
  let mail = sending()
  let to = 'delivery@example.test'
  await mail.binding.send({ to, subject: 'Code 654321' })
  let k = {
    mail,
    deliveries: () => Promise.reject(new Error('unrelated delivery failed')),
  }
  equal(await mailed(k, to), '654321')
})

test('a delivery observer waits for this request without waiting for platform alarms', async () => {
  let mail = sending()
  let to = 'invite@example.test'
  let seen = 0
  let release = Promise.withResolvers<void>()
  try {
    let k = {
      mail,
      settled: () => new Promise<void>(() => {}),
      deliveries: async () => {
        seen++
        await mail.binding.send({ to, subject: 'Code 777777' })
        await release.promise
      },
    }
    equal(await mailed(k, to), '777777')
    equal(seen, 1)
  } finally {
    release.resolve()
  }
})
