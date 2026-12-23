// Attempts a person begins here and an outside service finishes
// (@yaks/platform/attempts), over this Worker's directory.
import { attempts } from '@yaks/platform/attempts'
import type { Env } from './env.ts'
import { meta } from './speaks.ts'

export let { hold, take, waiting, finish } = attempts<
  Partial<Env> & Pick<Env, 'STORE'>
>((env) => meta(env))
