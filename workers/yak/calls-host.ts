// What this Worker lends the calls a space's Operator takes
// (@yaks/operator/operator-calls): its directory, chat bots, phones, speech
// account and spaces' objects. Callers load it as a call comes.
import type { CallsHost } from '@yaks/operator/operator-calls-host'
import { builderOf, spaceGraph } from './build-door.ts'
import { chatHost } from './chat.ts'
import { directoryOf } from './directory.ts'
import type { Env } from './env.ts'
import { ledger } from './model-spend.ts'
import { phoneAt, platformAt } from './phones.ts'
import { keyed } from './platform-keys.ts'
import { meta } from './speaks.ts'
import { speaking } from './speech.ts'

export let callsHost = (env: Env): CallsHost => ({
  env,
  keyed: () => keyed(env),
  directory: () => directoryOf(env.STORE),
  meta: () => meta(env),
  get chat() {
    return chatHost(env)
  },
  ledger: () => ledger(env),
  phoneAt: (...asked) => phoneAt(env, ...asked),
  platformAt: (...asked) => platformAt(env, ...asked),
  speaking: async (...said) => speaking(await keyed(env), ...said),
  // Read at the kernel's own word: whoever calls hears the space's voice, and
  // most who do have no seat there to read its settings by.
  settings: async (space) => {
    let { held, heldBases } = await import('@yaks/operator/operator-persona')
    let bases = heldBases(meta(env), env.CLOCK)
    return (await held(spaceGraph(env, space.eid), bases, space)).space
  },
  spaceFor: async (...asked) =>
    (await import('./operator-texts.ts')).spaceFor(env, ...asked),
  whereabouts: async () => (await import('./whereabouts.ts')).kept(env),
  builder: (space) => builderOf(env, space),
})
