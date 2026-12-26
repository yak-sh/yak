// A person's writes to their own pages (@yaks/friends/account-writes), over this
// Worker's directory, sessions and tools.
import { accountApplyOf } from '@yaks/friends/account-writes'
import * as sessions from './browser-sessions.ts'
import type { Env } from './env.ts'
import { keepName } from './names.ts'
import { personRows } from './side.ts'
import { meta } from './speaks.ts'
import { TOOLS } from './tools.ts'

export let accountApply = accountApplyOf<Env>({
  keepName: (env, person, name) =>
    keepName(meta(env), person, name, 'said', { by: person }),
  sessions,
  rows: async (...asked) => await personRows(...asked),
  tool: (ctx, name, args) => TOOLS.find((t) => t.name == name)!.run(ctx, args),
})
