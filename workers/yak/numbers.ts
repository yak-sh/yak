// A number's order and its return (@yaks/platform/number-tools), over this
// Worker's directory, phones and budget.
import {
  type Carrying,
  purchaseConfirmed as confirmed,
  released as gaveBack,
} from '@yaks/platform/number-tools'
import { directoryOf, type PhoneLine, stamp } from './directory.ts'
import type { Env } from './env.ts'
import { settled } from './model-spend.ts'
import { phoneNamed } from './phones.ts'

export let carrying = (env: Env): Carrying => ({
  directory: directoryOf(env.STORE),
  clock: env.CLOCK,
  stamp: (body) => stamp(env, body),
  phone: (via) => phoneNamed(env, via),
  settled: (order, dollars) => settled(env, order, dollars),
})

export let purchaseConfirmed = (
  env: Env,
  line: Parameters<typeof confirmed>[1],
  tracked: boolean,
) => confirmed(carrying(env), line, tracked)

export let released = (env: Env, line: PhoneLine) =>
  gaveBack(carrying(env), line)
