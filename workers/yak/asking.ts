// Who is asking (@yaks/identity/asking) over this Worker's directory and its
// OAuth provider, which is loaded only for an agent's token.
import { askingOf } from '@yaks/identity/asking'
import { copyOf } from '@yaks/directory/directory-copy'
import * as dirPart from './directory.ts'
import { bound, type Env } from './env.ts'
import { held } from '@yaks/identity/connector-grants'
import { sessionAt } from './session.ts'

export let { asking, withAuth, adminWho } = askingOf<Env>({
  directory: (env) =>
    dirPart.directory(bound(env.DIRECTORY, dirPart.fetch, env), {
      copy: copyOf(env),
      time: env.CLOCK,
    }),
  sessionAt: (...asked) => sessionAt(...asked),
  unwrapped: async (...asked) =>
    await (await import('@yaks/identity/connector-grants')).unwrapped(...asked),
  granted: (...asked) => held(...asked),
})
