// A death told to the space's other apps (@yaks/directory/deaths), over this
// Worker's directory, declarations and Store objects.
import { mourning } from '@yaks/directory/deaths'
import type { Namespace } from '@yaks/durable-object/door'
import { declarationOf } from './declaration.ts'
import { directoryOf } from './directory.ts'
import type { Env } from './env.ts'
import { storeOf } from './speaks.ts'

export let { mourned } = mourning<Partial<Env> & { STORE: Namespace }>({
  directory: (env) => directoryOf(env.STORE),
  declaration: (env, space, app) => declarationOf(env as Env, space, app),
  store: (env, name) => storeOf(env.STORE, name),
})
