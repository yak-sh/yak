// Lend the space's approvals their tool catalog, signing secret and host doors.
import {
  approvals as pressing,
  checkApproval as checking,
} from '@yaks/operator/operator-approval-answer'
import { asker as asking } from '@yaks/operator/operator-approval-ask'
import { confirming as protecting } from '@yaks/operator/operator-approval-policy'
import {
  approvalDoor as answerLink,
  approvalLink,
} from '@yaks/operator/operator-approval-link'
import type { Space } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import { directoryOf } from './directory.ts'
import { needed } from './tools.ts'
import { page } from './pages.ts'
import { sessionAt } from './session.ts'

let secretOf = (env: Env) => {
  if (!env.SESSION_SECRET) throw new Error('SESSION_SECRET is not set')
  return env.SESSION_SECRET
}

export let confirming = (
  ...args: Parameters<typeof protecting> extends [...infer Head, unknown] ? Head
    : never
) => protecting(...args, needed)

export let checkApproval = (
  ...args: Parameters<typeof checking> extends [...infer Head, unknown] ? Head
    : never
) => checking(...args, needed)

export let approvals = (
  store: Parameters<typeof pressing>[0],
  run: Parameters<typeof pressing>[1],
  roleAt: Parameters<typeof pressing>[2],
  named: Parameters<typeof pressing>[3] = () => Promise.resolve('someone'),
) => pressing(store, run, roleAt, named, needed)

export let asker = (
  env: Env,
  store: Parameters<typeof asking>[1],
  space: Space,
  at: Parameters<typeof asking>[3],
  text: Parameters<typeof asking>[4],
  others?: Parameters<typeof asking>[5],
) =>
  asking(
    {
      directTo: async (...args) =>
        (await import('./chat.ts')).directTo(env, ...args),
      platform: async (via) => (await import('./chat.ts')).PLATFORMS.get(via),
      link: (...args) => approvalLink(env, secretOf(env), ...args),
    },
    store,
    space,
    at,
    text,
    others,
  )

export let approvalDoor = (req: Request, env: Env) =>
  answerLink(req, env, {
    secret: () => secretOf(env),
    person: async (req) => (await sessionAt(req, env))?.person ?? null,
    space: (eid) => directoryOf(env.STORE).at(eid),
    page: (at, ...parts) => page(env, at, ...parts),
    answer: async (eid, asked) => {
      let { builderOf, SPACE } = await import('./build-door.ts')
      let answer = await builderOf(env, eid)(() =>
        new Request('https://builder/operator/approval', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-yak-kernel': '1',
            [SPACE]: eid,
          },
          body: JSON.stringify(asked),
        })
      )
      if (!answer.ok) throw new Error(`approval: ${await answer.text()}`)
      return await answer.json() as Awaited<
        ReturnType<ReturnType<typeof pressing>>
      >
    },
  })

export {
  type Approval,
  digestOf,
  SETTLED,
} from '@yaks/operator/operator-approval-card'
export {
  askOf,
  type At,
  ROOM,
  waiting,
} from '@yaks/operator/operator-approval-ask'
export {
  answered,
  type Press,
  type Standing,
} from '@yaks/operator/operator-approval-answer'
export {
  acquainted,
  agreed,
  asksItself,
  ESCALATING,
  type Known,
  type Named,
  type Spending,
  spendingOf,
  type Turn,
  vouching,
} from '@yaks/operator/operator-approval-policy'
