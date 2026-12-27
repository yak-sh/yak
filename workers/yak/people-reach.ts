// The reach of the tools saying who a space or an app is for
// (@yaks/directory/people-reach), over this Worker's stores, releases, mail
// and Operators.
import { peopleReachOf } from '@yaks/directory/people-reach'
import { leftWith } from '@yaks/operator/operator-beyond'
import { r2RawObjects } from '@yaks/platform/bucket'
import { draftWord } from '@yaks/release/draft-word'
import { at } from '@yaks/store/store-reach'
import { declarationOf } from './declaration.ts'
import { reachChanged } from '@yaks/connector/app-views'
import { appRoleFor, appRoleRows, appStore } from './directory.ts'
import { linkMade, send } from './invite.ts'
import { meta } from './speaks.ts'
import { type Ctx, inSpace, owns } from './tool.ts'
import { appVocab } from './vocab.ts'

/** These tools' reach, as the caller of `ctx`. */
export let peopleReach = peopleReachOf<Ctx>({
  owns,
  inSpace,
  meta: ({ env }) => meta(env),
  store: ({ env }, space, app) => appStore(env.STORE, space, app, env),
  roleRows: ({ env }, space, app) => appRoleRows(env, space, app),
  roleFor: ({ env, dir }, space, app, person) =>
    appRoleFor(env, dir, space, app, person),
  vocab: async ({ env }, space, app) =>
    appVocab((await declarationOf(env, space, app)).vocab),
  drafted: ({ env, dir }, on, who, word) =>
    draftWord(r2RawObjects(env.BLOBS), dir, on.app, who, at(on), word),
  send: ({ env, dir }, invitation) => send(env, dir, invitation),
  linkMade: ({ env }, invitation) => linkMade(env, invitation),
  leftWith,
  reachChanged: ({ env }, person) => reachChanged(env, person),
})
