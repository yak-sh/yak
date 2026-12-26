import { settingsDrafts } from '@yaks/connections/settings-drafts'
import type { Directory } from './directory.ts'
import type { Env } from './env.ts'
import type { Who } from '@yaks/platform/caller'
import { vouched } from '@yaks/platform/caller'
import { vaultOf } from '@yaks/connections/vault'

export let settingsDraft = (
  req: Request,
  dir: Directory,
  env: Env,
  who: Who & { person: string },
): Promise<Response> =>
  settingsDrafts(
    req,
    {
      read: dir.read,
      apply: (entities) => dir.apply({ entities }, vouched(who)),
      reread: dir.reread,
    },
    vaultOf(env),
    who.person,
  )
