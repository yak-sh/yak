// The directory, yak-letters and the kernel's sender, each reached only as its
// binding reaches it: a sign-in code is typed from the letter that arrived.
import { equal, test, until } from '@yaks/testing'
import { mint } from '@yaks/graph'
import { consentEid, stash } from '@yaks/phone'
import { handing as texting } from '@yaks/phone/handed'
import { KERNEL } from '@yaks/platform/meta'
import { meta } from '../speaks.ts'
import { handing } from '@yaks/mail/handed'
import type { Env } from '../env.ts'
import { platformPost } from '../post.ts'
import { fresh, letters, signIn } from '../probe.ts'
import worker from './index.ts'

let rig = async () => {
  let line = { cut: 0, rings: 0, sent: 0 }
  let texts = stash()
  let env!: Env
  let k = await fresh({}, (given: Env) => {
    env = given
    let door = handing(platformPost(env))
    let bound = {
      STORE: env.STORE,
      ERRORS: env.ERRORS,
      TEXTS: texting(texts),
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
  return { k, line, texts, env }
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

test("the directory's text is sent by yak-letters, once", async () => {
  let { env, texts } = await rig()
  let person = mint(), eid = mint()
  await meta(env).apply([
    { entity: { eid: person }, phone: { number: '+12695550142' } },
    {
      entity: { eid: consentEid(person) },
      sms_consent: { person, consent: 'Text me.', at: '2026-12-01T00:00:00Z' },
    },
    {
      entity: { eid },
      doc: { body: 'Hello' },
      text: {},
      deliver: { to: person },
    },
  ], KERNEL)
  await until(() => texts.sent.length, { label: 'the text sent' })
  equal(texts.sent, [{ to: '+12695550142', text: 'Hello' }])
})
