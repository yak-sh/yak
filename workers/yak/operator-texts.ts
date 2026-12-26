// The Operator's texts (@yaks/operator/operator-texts) and the texts that
// arrive (@yaks/operator/operator-text-arrivals), over this Worker's directory,
// phones, budget and stores.
import { textArrivals } from '@yaks/operator/operator-text-arrivals'
import { texting } from '@yaks/operator/operator-texts'
import { directoryOf } from './directory.ts'
import type { Env } from './env.ts'
import { countedTexts } from './meter.ts'
import { ledger } from './model-spend.ts'
import { phoneAt, phoneNamed, phoneOf, platformAt } from './phones.ts'
import { meta } from './speaks.ts'
import type { Ctx } from './tool.ts'

export let { signingIn, textSend, operatorTexts, textPerson } = texting<
  Env,
  Ctx
>({
  meta: (env) => meta(env),
  ledger: (env) => ledger(env),
  phoneAt: (env, chosen) => phoneAt(env, chosen),
  phoneOf: (env, chosen) => phoneOf(env, chosen),
  outboundPhone: async (...asked) =>
    (await import('./operator-line.ts')).outboundPhone(...asked),
})

export let {
  spaceFor,
  phonedIn,
  arrived,
  textedOperator,
  textDoor,
  lineArrived,
} = textArrivals<Env>({
  directory: (env) => directoryOf(env.STORE),
  meta: (env) => meta(env),
  phoneOf: (env, chosen) => phoneOf(env, chosen),
  phoneNamed: (env, via) => phoneNamed(env, via),
  platformAt: (env, number) => platformAt(env, number),
  signup: (env) => env.TEXT_SIGNUP == 'on',
  textedIn: async (...said) =>
    (await import('./identity.ts')).textedIn(...said),
  ask: (env, space) => async (...asked) =>
    (await import('./build-door.ts')).kernelOf(env, space)(...asked),
  keepFile: async (...sent) =>
    (await import('./channels-host.ts')).keepFile(...sent),
  guestOf: async (env, thread) =>
    (await import('./chat.ts')).guestOf(env, 'text', thread),
  app: async (...came) => (await import('./app-texts.ts')).appArrived(...came),
  space: async (...came) =>
    (await import('./operator-signup.ts')).spaceArrived(...came),
  control: async (...came) =>
    (await import('./operator-signup.ts')).controlText(...came),
  controlReply: async (...came) =>
    (await import('./operator-signup.ts')).controlReply(...came),
  counted: (env, space, cost) => countedTexts(env, space, cost),
  present: async (env, person) =>
    (await import('./whereabouts.ts'))
      .present(env, { person, channel: 'text', state: 'used' }),
  rang: async (env, ...ring) => {
    let [{ rang }, { callsHost }] = await Promise.all([
      import('@yaks/operator/operator-call-doors'),
      import('./calls-host.ts'),
    ])
    return rang(callsHost(env), ...ring)
  },
})
