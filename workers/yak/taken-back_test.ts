// A space push that went live and was then refused, because another push
// moved the space's branch first, puts each app it put live back on the
// version it served before (git-push.ts, T-5730).
import { equal, test } from '@yaks/testing'
import type { Env } from './env.ts'
import { preparedPlatform } from './testing.ts'
import { operators } from '../../packages/operator/testing-kernel.ts'
import { seeded } from './serving-data-probe.ts'
import { ADA } from '../../packages/identity/testing.ts'
import { takenBack } from '@yaks/release/app-rerelease'
import { call, type Ctx } from './tools.ts'
import { releaseHost } from './release-host.ts'
import { reacquire } from './tool.ts'

let platform = (secret: string, vars: Partial<Env> = {}) =>
  preparedPlatform(secret, { BUILDER: operators, ...vars })

let p = platform('taken back')
let { dir } = await seeded(p.env, 'public', p.dir)
let ctx = { env: p.env, dir, person: ADA } as Ctx
let at = { space: 'ada', app: 'cookbook' }
let deploy = async (page: string) => {
  await call(ctx, 'app_files', {
    ...at,
    files: [{ path: 'index.html', content: page }],
  })
  await call(ctx, 'app_deploy', { ...at, message: page })
}
let again: Parameters<typeof takenBack>[1] = (space, app) =>
  reacquire(ctx, space, app)
let standing = async () => {
  let { space } = await reacquire(ctx, {
    eid: (await dir.space('ada'))!.eid,
  })
  return {
    space,
    app: (await dir.apps(space)).find((a) => a.slug == 'cookbook')!,
  }
}

test("a refused push's release goes back to the version the app served before", async () => {
  await deploy('<h1>one</h1>')
  let { space, app: before } = await standing()
  await deploy('<h1>two</h1>')
  let { app: live } = await standing()
  await takenBack(
    releaseHost(ctx),
    again,
    space,
    [before],
    new Map([[before.eid, live.version!]]),
  )
  equal((await standing()).app.version, before.version)
  let page = await call(ctx, 'app_files', {
    ...at,
    op: 'read',
    path: 'index.html',
  })
  equal(page.text.includes('<h1>one</h1>'), true)
})

test('an app something has moved on from since is left where it is', async () => {
  let { space, app: before } = await standing()
  await deploy('<h1>three</h1>')
  let { app: live } = await standing()
  await deploy('<h1>four</h1>')
  await takenBack(
    releaseHost(ctx),
    again,
    space,
    [before],
    new Map([[before.eid, live.version!]]),
  )
  let page = await call(ctx, 'app_files', {
    ...at,
    op: 'read',
    path: 'index.html',
  })
  equal(page.text.includes('<h1>four</h1>'), true)
})
