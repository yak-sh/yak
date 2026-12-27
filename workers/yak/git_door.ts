// The Git door of a space's hostname (@yaks/release/git-door), over this
// Worker's directory, sessions and object store.
import { gitLoan } from '@yaks/directory/directory-git'
import { gitDoor } from '@yaks/release/git-door'
import { r2RawObjects } from '@yaks/platform/bucket'
import * as dirPart from './directory.ts'
import { directory } from './directory.ts'
import { bound, type Env } from './env.ts'
import { lentStore } from '@yaks/platform/hosted-children'
import { whoIs } from './session.ts'
import { meta } from './speaks.ts'
import type { Ctx } from './tool.ts'

let opened = (env: Env) =>
  directory(bound(env.DIRECTORY, dirPart.fetch, env), {
    git: gitLoan(lentStore(env)),
  })

export let answer = gitDoor<Env>({
  realm: 'yaks.app',
  directory: opened,
  rows: meta,
  git: (env) => gitLoan(lentStore(env)),
  whoIs,
  // Loaded when a push arrives: a clone needs none of a release's modules.
  pushing: async (env, { dir, person, clock }) => {
    let [{ releaseHost }, { draftHost }, { reacquire }] = await Promise.all([
      import('./release-host.ts'),
      import('./draft-files.ts'),
      import('./tool.ts'),
    ])
    let ctx: Ctx = {
      env,
      dir,
      reopen: () => opened(env),
      person,
      clock,
      buildApp: 'member',
    }
    return {
      site: env,
      clock,
      // A getter, since reacquiring a target replaces the caller's directory.
      get directory() {
        return ctx.dir
      },
      reacquire: (space, app) => reacquire(ctx, space, app),
      rows: meta(env),
      git: gitLoan(lentStore(env))!,
      raw: r2RawObjects(env.BLOBS),
      drafting: () => draftHost(env, ctx.dir),
      releasing: () => releaseHost(ctx),
    }
  },
})
