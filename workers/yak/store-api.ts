// What yaks.app lends an app's store API (@yaks/serving/store-api).
import * as dirPart from './directory.ts'
import { appStore, directory } from './directory.ts'
import { bound, type Env } from './env.ts'
import { lentStore } from '@yaks/platform/hosted-children'
import { inviteFriend, queryFriends } from '@yaks/friends/app-friends-door'
import { titling } from '@yaks/identity/session'
import type { Who } from '@yaks/platform/caller'
import { noted, serving } from './unseen.ts'
import { belowFloor, blobDoor } from './uploads.ts'
import { full } from './usage.ts'
import { copyOf } from '@yaks/directory/directory-copy'
import { gitLoan } from '@yaks/directory/directory-git'
import { r2Objects } from '@yaks/platform/bucket'
import { type App } from '@yaks/platform/directory-types'
import { itsApp } from '@yaks/release/app-worker-grant'
import { type StoreApi, storeApis } from '@yaks/serving/store-api'

// What to call this person, for the store to write beside their rows: the
// write door's half of the vouch (session.ts `titling`), over this door's own
// directory. An app writing as itself (dispatch.ts `owning`, `env.APP`) is not
// a person, so the directory is not asked to name one — the store knows the
// app it holds and writes no person row for it (graph.ts `#vouching`).
export let named = (
  env: Env,
  who: Who,
  app?: App,
): Promise<Record<string, string>> => {
  if (app && itsApp(who, app)) return Promise.resolve({})
  if (who.title !== undefined) {
    return Promise.resolve<Record<string, string>>(
      who.title ? { 'x-yak-title': who.title } : {},
    )
  }
  return titling(
    directory(bound(env.DIRECTORY, dirPart.fetch, env), {
      git: gitLoan(lentStore(env)),
      copy: copyOf(env),
      time: env.CLOCK,
    }),
    who.person,
  )
}

export let { appRows, queried, queryStore, storeApi }: StoreApi<Env> =
  storeApis<
    Env
  >({
    store: (env, space, app) => appStore(env.STORE, space, app, env),
    named,
    noted,
    serving,
    belowFloor,
    blobDoor,
    queryFriends,
    inviteFriend,
    full: (env, space, bytes) => full(env, space, bytes),
    pageSpeaks: async (env, req, dir, space, app) =>
      (await import('@yaks/serving/page-speaks')).pageSpeaks(
        req,
        dir,
        r2Objects(env.BLOBS),
        space,
        app,
        (await import('./vocab.ts')).appDoc,
      ),
    lineAnswer: async (ask) => (await import('./app-texts.ts')).lineAnswer(ask),
    joinable: async (...asked) =>
      (await import('./join.ts')).joinable(...asked),
    join: async (...asked) => (await import('./join.ts')).join(...asked),
    formUpload: async (req, store) =>
      (await import('@yaks/serving/app-forms')).formUpload(req, store),
    repairStatus: async (...asked) =>
      (await import('./app-errors.ts')).repairStatus(...asked),
  })
