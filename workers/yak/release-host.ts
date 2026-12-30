// What a release (@yaks/platform/app-release) is lent here, as its caller.
// tools.ts is first: it and the modules below load one another, and its roster
// is made as it loads.
import { lentStore } from '@yaks/platform/hosted-children'
import { call } from './tools.ts'
import { TOOLKIT } from '../../plugins/yaks-app/content.ts'
import type { Releasing } from '@yaks/release/app-release'
import { r2Objects, r2RawObjects } from '@yaks/platform/bucket'
import { gitLoan, recordingIn } from '@yaks/directory/directory-git'
import { suiteRan, testsLanded } from '@yaks/release/app-test-run'
import { testHost } from './app-test.ts'
import { merges, tell } from './build-door.ts'
import { rebind } from './connections.ts'
import { copies } from './copy-files.ts'
import { declarationOf, keepDeclaration, releasedDoc } from './declaration.ts'
import { viewsMoved } from '@yaks/connector/app-views'
import { deployWorker } from './deploy_worker.ts'
import { appStore, draftStore } from './directory.ts'
import { retirementLetter } from './durable-retirement.ts'
import { compiled } from './esbuild.ts'
import { warm } from '@yaks/serving/file-reads'
import { unscripted, watching } from './preview.ts'
import { vocabAt } from './reach.ts'
import { meta } from './speaks.ts'
import { byCaller, type Ctx, reacquire } from './tool.ts'
import * as words from './vocab.ts'

export let releaseHost = (ctx: Ctx): Releasing => {
  let { env } = ctx
  let raw = r2RawObjects(env.BLOBS)
  return {
    clock: ctx.clock,
    // A getter, since reacquiring a target replaces the caller's directory.
    get directory() {
      return ctx.dir
    },
    rows: meta(env),
    reacquire: ctx.reopen
      ? (space, app, over) => reacquire(ctx, space, app, true, over)
      : undefined,
    raw,
    files: r2Objects(env.BLOBS),
    git: gitLoan(lentStore(env)),
    recording: recordingIn(lentStore(env), () => meta(env)),
    words,
    declarations: {
      of: (space, app) => declarationOf(env, space, app),
      keep: (space, app, release, value) =>
        keepDeclaration(env, space, app, release, value),
      released: (app) => releasedDoc(ctx.dir, raw, app),
    },
    store: (space, app) => appStore(env.STORE, space, app, env),
    draftStore: (space, app, release) =>
      draftStore(env.STORE, space, app, release),
    vocabAt: (space, app) => vocabAt(env, space, app),
    headers: (who) => byCaller(ctx, who),
    routing: (named) => async (homes, bundles) => {
      let { routed } = await import('./reach.ts')
      let reach = [...homes.map((app) => ({ ...named, app })), named]
      let { parts } = await routed(env, reach, named, bundles)
      return parts.map(({ r, entities }) => ({ app: r.app, entities }))
    },
    toolkit: TOOLKIT,
    compiler: env,
    compiled,
    deployWorker: (...args) => deployWorker(env, ...args),
    rebind: (space, app) => rebind(env, space, app),
    retirementLetter: (space, retirement) =>
      retirementLetter(env, ctx.dir, space, retirement),
    tests: env.CODE_MODE
      ? {
        run: (...args) => suiteRan(testHost(ctx), ...args),
        landed: (...args) => testsLanded(testHost(ctx), ...args),
      }
      : undefined,
    rollback: (args) => call(ctx, 'app_rollback', args),
    purger: env.PURGER,
    warm: (app, source, paths, dir) => warm(env, app, source, paths, dir),
    watching: (space, app) => watching(env, space, app),
    unscripted: (app, draft) => unscripted(env, app, draft),
    copies: () => copies(env),
    merges: () => merges(env, ctx.dir),
    viewsMoved: (space) => viewsMoved(ctx, space),
    tell: (space, telling) => tell(env, space, telling),
  }
}
