// A TV paired by a code (@yaks/operator/screen-door), over this Worker's
// directory, sessions and previews.
import { screenDoor } from '@yaks/operator/screen-door'
import * as dirPart from './directory.ts'
import { directory } from './directory.ts'
import { bound, type Env } from './env.ts'
import { issued, linkOf } from './preview.ts'
import { sessionAt } from './session.ts'

export let fetch = screenDoor<Env>({
  directory: (env) => directory(bound(env.DIRECTORY, dirPart.fetch, env)),
  person: async (req, env) => (await sessionAt(req, env))?.person ?? null,
  drafted: (env, dir, space, app, who, draft, screen) =>
    linkOf({ env, dir, person: who.person }, space, app, who, draft, screen),
  issued: (env, dir, person, space, app, of, screen) =>
    issued({ env, dir, person }, space, app, of, screen),
})
