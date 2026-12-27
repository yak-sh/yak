// The Worker lends invitation routes their mail, news and page rendering.
import { invitations } from '@yaks/member/invite'
import { stamp } from './directory.ts'
import { reachChanged } from '@yaks/connector/app-views'
import type { Env } from './env.ts'
import { owe } from './mail-host.ts'
import { closed, lost } from '@yaks/site/status-pages'
import { invited, joinPage } from './signin-pages.ts'
import { tell } from './build-door.ts'
import { hear } from './owner-news.ts'
import { keepName } from './names.ts'
import { meta } from './speaks.ts'

export let { allowed, send, again, door, taken, linkMade, joining } =
  invitations<Env>({
    secret: (env) => env.SESSION_SECRET,
    stamp,
    owe,
    hear,
    reachChanged,
    tell,
    keepName: (env, person, name) =>
      keepName(meta(env), person, name, 'invite'),
    closed,
    lost,
    invited,
    joinPage,
  })
