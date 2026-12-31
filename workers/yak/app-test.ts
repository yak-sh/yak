// What an app's tests (@yaks/release/app-test-run) are lent here: its store's
// branches, the compiler, the isolated Workers and the tracker.
import type { Testing } from '@yaks/release/app-test-run'
import { mint } from '@yaks/graph'
import { RAN } from '@yaks/operator/operator-timing'
import { appStore } from './directory.ts'
import { compileEntry } from './esbuild.ts'
import { branches, branchWords } from './preview.ts'
import type { Ctx } from './tool.ts'
import { noted } from './unseen.ts'
import { uploadBlobs } from '@yaks/serving/app-uploads'
import { appVocab } from './vocab.ts'

export let testHost = (ctx: Ctx): Testing => {
  let { env, clock } = ctx
  let run = env.CODE_MODE
  return {
    clock,
    // A getter, since reacquiring a target replaces the caller's directory.
    get directory() {
      return ctx.dir
    },
    host: env,
    vocabOf: appVocab,
    uploads: (space, app) => uploadBlobs(env.BLOBS, space, app),
    store: (space, app) => appStore(env.STORE, space, app, env),
    branches: (space, app) => branches(env, space, app),
    branchWords: (...words) => branchWords(env, ...words),
    compile: (space, app, entry) => compileEntry(ctx, space, app, entry),
    evaluate: run &&
      ((space, modules, bridge, signal, part) =>
        run(modules, { ...bridge, prepare: (work) => work() }, signal, {
          bill: { space, person: ctx.person, call: mint(), ...part },
          isolated: true,
          // A file that computes would stop the object running the suite, and
          // every call it has out, until it is done.
          apart: true,
        })),
    // The app's own test code running, as sandbox_shell's command is: its
    // time is the app's doing, so the call's budget leaves it out.
    ran: (work) => clock ? clock.sum(RAN)(work) : work(),
    doing: (step) => ctx.doing?.(step),
    noted: (space, app, failure) =>
      noted({ ...failure, mirror: false }, {
        env,
        space,
        app,
        request: ctx.memberRequest,
        entrypoint: 'tests',
      }),
  }
}
