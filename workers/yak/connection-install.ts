// The install door (@yaks/connections/connection-install), lent this Worker's
// pages, sign-in and Slack.
import {
  type ConnectionInstall,
  connectionInstall,
} from '@yaks/connections/connection-install'
import { domain } from '@yaks/slack'
import { observer } from '@yaks/workerd/defects'
import { finish, hold, waiting } from './attempts.ts'
import { ctxOf, dirOf, finishConnection } from './connections.ts'
import type { Env } from './env.ts'
import { page } from '@yaks/site/document'
import { whoIs } from './session.ts'

export let { choose, outside }: ConnectionInstall<Env> = connectionInstall<Env>(
  {
    ctxOf,
    finish,
    hold,
    waiting,
    finishConnection,
    directory: (env) => dirOf(env),
    account: (req, env, dir) =>
      whoIs(req, env, () => Promise.resolve(null), null, dir),
    workspace: (token) => domain(token, { observe: observer() }),
    page,
  },
)
