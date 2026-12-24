// The directory, yak-letters and the kernel's sender, each reached only as its
// binding reaches it: a sign-in code is typed from the letter that arrived.
import { equal, test } from '@yaks/testing'
import { handing } from '@yaks/mail/handed'
import type { Env } from '../env.ts'
import { platformPost } from '../post.ts'
import { fresh, letters, signIn } from '../probe.ts'
import worker from './index.ts'

let rig = async () => {
  let line = { cut: 0, rings: 0, sent: 0 }
  let k = await fresh({}, (env: Env) => {
    let door = handing(platformPost(env))
    let bound = {
      STORE: env.STORE,
      ERRORS: env.ERRORS,
      MAIL: {
        ...door,
        send: (
          m: Parameters<typeof door.send>[0],
        ) => (line.sent++, door.send(m)),
      },
    } as unknown as Parameters<typeof worker.fetch>[1]
    env.LETTERS = {
      fetch: (request: Request) => {
        line.rings++
        if (line.cut-- > 0) return Promise.reject(new Error('ring dropped'))
        return worker.fetch(request, bound, { waitUntil: () => {} })
      },
    } as unknown as Env['LETTERS']
  })
  return { k, line }
}

test('a sign-in letter is sent by yak-letters, once', async () => {
  let { k, line } = await rig()
  line.sent = line.rings = 0
  let { email } = await signIn(k)
  equal(letters(k, email).length, 1)
  equal(line.sent, 1)
  equal(line.rings > 0, true)
})

test("a sign-in letter whose ring was dropped is sent by the alarm's ring", async () => {
  let { k, line } = await rig()
  Object.assign(line, { sent: 0, rings: 0, cut: 1 })
  let { email } = await signIn(k)
  equal(letters(k, email).length, 1)
  equal(line.sent, 1)
  equal(line.rings > 1, true)
})
