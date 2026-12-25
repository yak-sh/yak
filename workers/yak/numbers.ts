// A number's order and its return (@yaks/phone/number-tools), over this
// Worker's directory, phones and budget.
import {
  type Carrying,
  purchaseConfirmed as confirmed,
  released as gaveBack,
} from '@yaks/phone/number-tools'
import { directoryOf, type PhoneLine, stamp } from './directory.ts'
import { erasure } from '@yaks/platform/erasure'
import type { Env } from './env.ts'
import { settled } from './model-spend.ts'
import { phoneNamed } from './phones.ts'

/** All of {@link carrying} but the directory, for a caller who has one. */
export let carrier = (env: Env): Omit<Carrying, 'directory'> => ({
  clock: env.CLOCK,
  stamp: (body) => stamp(env, body),
  phone: (via) => phoneNamed(env, via),
  settled: (order, dollars) => settled(env, order, dollars),
  erased: (line, now) =>
    erasure('number', line.eid, line.space, now, line.trashed),
})

export let carrying = (env: Env): Carrying => ({
  ...carrier(env),
  directory: directoryOf(env.STORE),
})

export let purchaseConfirmed = (
  env: Env,
  line: Parameters<typeof confirmed>[1],
  tracked: boolean,
) => confirmed(carrying(env), line, tracked)

export let released = (env: Env, line: PhoneLine) =>
  gaveBack(carrying(env), line)
