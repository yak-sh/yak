// What the directory speaks, bound into @yaks/platform's doors for this
// Worker. The directory's vocabulary is composed from this Worker's config and
// generated loader (vocab.ts), so the platform's door is handed it rather than
// reaching for it: a refusal an older directory gave mid-deploy is checked
// against it. It loads only when a refusal is checked, so a cold start composes
// no vocabulary it never reads (T-37974).
import type { Clock } from '@yaks/fp'
import type { Recording } from '@yaks/connections/vault'
import { type Outbox, outbox } from '@yaks/directory/erasure-outbox'
import type { Directory } from '@yaks/platform/directory-client'
import { caught } from '@yaks/workerd/defects'
import type { Env } from './env.ts'
import type { Door, Namespace } from '@yaks/durable-object/door'
import type { Stored } from '@yaks/workerd/cache'
import {
  type QueryVocab,
  type Served,
  type SignedRead,
  storeOf as door,
} from '@yaks/store/door'
import {
  directoryStore as directoryDoor,
  type Meta,
  meta as directory,
} from '@yaks/store/meta'
import type { Child } from '@yaks/durable-object/kind'
import { childrenOf } from '@yaks/platform/hosted-children'

let speaks: QueryVocab = async () =>
  (await import('./vocab.ts')).platformVocab()

/** The directory's store (@yaks/store/meta `meta`). */
export let meta = (
  env: { STORE: Namespace; META?: Meta; CLOCK?: Clock },
): Meta =>
  directory({
    // An env that carries META alone has no store to reach.
    STORE: env.STORE && childrenOf(env.STORE),
    META: env.META,
    CLOCK: env.CLOCK,
  }, speaks)

/** The directory's backup erasure ledger, when recording is enabled. */
export let excluding = (env: Env, dir: Directory): Outbox | undefined =>
  env.BACKUP_ERASURES == '1'
    ? outbox({
      read: (query) => meta(env).query(query, { live: true }),
      apply: (entities, headers) => dir.stamp({ entities }, headers),
    }, { now: () => env.CLOCK?.now() ?? Date.now() })
    : undefined

/** Mark an erasure complete. The trash sweep retries if the write fails. */
export let finished = async (
  env: Env,
  dir: Directory,
  of: string,
): Promise<void> => {
  try {
    await excluding(env, dir)?.finish(of)
  } catch (why) {
    caught(why, { request: 'finish a backup erasure' })
  }
}

/** Where the vault records what it erases (@yaks/connections/vault). */
export let erasuresOf = (env: Env, dir: Directory): Recording | undefined => {
  let box = excluding(env, dir)
  return box && { record: box.record, finish: (of) => finished(env, dir, of) }
}

/** The directory's transport (@yaks/store/meta `directoryStore`). */
export let directoryStore = (
  env: { STORE: Namespace; CLOCK?: Clock },
): Door =>
  directoryDoor({ STORE: childrenOf(env.STORE), CLOCK: env.CLOCK }, speaks)

/** The door to one store (@yaks/store/door `storeOf`), the directory's
 * told what it speaks. */
export let storeOf = (
  ns: Namespace,
  store: string | Child,
  app?: Served,
  wait?: (ms: number) => Promise<void>,
  vocab?: QueryVocab,
  clock?: Clock,
  kept?: () => Promise<Stored>,
  signed?: SignedRead,
): Door =>
  door(
    childrenOf(ns),
    store,
    app,
    wait,
    typeof store != 'string' && store.kind == 'directory' ? speaks : vocab,
    clock,
    kept,
    signed,
  )
