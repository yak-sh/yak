// What this Worker lends the Operator's personas
// (@yaks/operator/operator-persona): the directory that keeps the base, the
// text it is shipped as, and the voices a call here can speak in.
import { APP_CULTURE } from '../../plugins/yaks-app/content.ts'
import * as persona from '@yaks/operator/operator-persona'
import type { Settings } from '@yaks/operator/operator-worn'
import type { Reads } from '@yaks/persona'
import type { Space } from '@yaks/platform/directory-types'
import type { Host } from '@yaks/platform/host'
import { PERSONA } from './content.ts'
import type { Env } from './env.ts'
import { meta } from './speaks.ts'
import { choices, paceOf, type Speaking, voiceOf } from './speech.ts'

type Dir = Pick<Env, 'STORE' | 'META' | 'CLOCK'>

export let bases = (env: Dir): Reads => persona.bases(meta(env))

export let heldBases = (env: Dir): Reads =>
  persona.heldBases(meta(env), env.CLOCK)

export let based = (env: Dir & Pick<Env, 'APEX'>): Promise<void> =>
  persona.based(meta(env), PERSONA, APP_CULTURE, env)

export let checked = (set: Settings): Settings =>
  persona.checked(set, { voiceOf, paceOf })

export let spaced = (
  g: Reads,
  dir: Reads,
  from: Space,
  env?: Speaking & Host,
  share?: Promise<string | undefined>,
) =>
  persona.spaced(
    g,
    dir,
    from,
    env && { env, choices: (space) => choices(env, space) },
    share,
  )
