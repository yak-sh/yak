// The previews of an app's drafts (@yaks/release/app-preview), over this
// Worker's directory, stores, pages and app workers.
import { copyOf } from '@yaks/directory/directory-copy'
import { screen } from '@yaks/operator/screen-pair'
import { appPreviews } from '@yaks/release/app-preview'
import { woven } from './app-pages.ts'
import { previewDoor, storing } from './apps.ts'
import { connectedEnv } from './connections.ts'
import { declarationOf } from './declaration.ts'
import * as directoryPart from './directory.ts'
import { appStore, directory } from './directory.ts'
import { answering, ran } from './dispatch.ts'
import { bound, type Env } from './env.ts'
import { compiled } from './esbuild.ts'
import { storeApi } from './store-api.ts'
import { reacquire } from './tool.ts'
import { stated } from './vocab.ts'

export let {
  branches,
  branchWords,
  unbranched,
  unscripted,
  buildPreview,
  watching,
  linkOf,
  issued,
  preparedDraft,
  fetch,
} = appPreviews<Env>({
  directory: (env) =>
    directory(bound(env.DIRECTORY, directoryPart.fetch, env), {
      copy: copyOf(env),
      time: env.CLOCK,
    }),
  store: (env, space, app) => appStore(env.STORE, space, app, env),
  // Each is read when asked: these modules and this one load one another.
  stated: (...args) => stated(...args),
  declarationOf: (...args) => declarationOf(...args),
  connected: (...args) => connectedEnv(...args),
  compiled: (...args) => compiled(...args),
  reacquire: (ctx, space, app) => reacquire(ctx, space, app),
  screen,
  framePage: async (...args) =>
    (await import('./draft-frame-page.ts')).framePage(...args),
  feedback: async (...args) =>
    (await import('./feedback.ts')).pageFeedback(...args),
  forms: async (asked) => await (await import('./forms.ts')).forms(asked),
  platformDoor: (...args) => previewDoor(...args),
  storeApi: (...args) => storeApi(...args),
  answering: (...args) => answering(...args),
  ran: (...args) => ran(...args),
  woven: (...args) => woven(...args),
  storing: (...args) => storing(...args),
})
