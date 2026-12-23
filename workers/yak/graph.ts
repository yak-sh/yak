import { readBatch } from '@yaks/api/read-batches'
import { reset } from '@yaks/durable-object/door'
import { type Row as DirectoryRow } from '@yaks/platform/directory-row'
import { builtIn, PASS, passOpen, roleLevel, roleRows } from '@yaks/member'
import { TRASH_DOORS, trashDoor } from './graph-trash.ts'
import { marked } from '@yaks/cloudflare/alarm-logs'
import { formatted } from './query-text.ts'
export { formatted } from './query-text.ts'
import { servingAuthority, told } from './app-serving-authority.ts'
import {
  contract,
  fitOf,
  fitSchema,
  install,
  KV,
  ownStore,
  reshapeSlots,
  type Shape,
  shapeOf,
  slotsOf,
  stands,
  unmoved,
} from './store-schema.ts'
export { fitOf, KV, shapeOf, stands } from './store-schema.ts'
import {
  appCopyOf,
  COPY,
  copyOf,
  EPOCH,
  fenceTurns,
  FORMER,
  handover,
  LOWERED,
  MEND_PATH,
  RAISING,
  READS,
  regionalOf,
  type ServingCopyDoor,
  servingDirectory,
  Unfenced,
} from '@yaks/platform/directory-copy'
import {
  RegionalAuthority,
  type RegionalJournal,
} from '@yaks/platform/regional-route'
import { queryCache } from './query-cache.ts'
import { answers, recalling } from './answered.ts'
import {
  appListing,
  appRead,
  queryPage,
  sharedReads,
  storedWindow,
  subscriptionPages,
} from '@yaks/platform/app-read'
import { plainRead, storeListing } from '@yaks/platform/store-listing'
import { type Lend, lends, type Lent } from '@yaks/platform/lent'
import { eraseStore, weighing } from '@yaks/platform/app-storage'
import { reviveStore, suspendStore } from './app-dormancy.ts'
import {
  candidate,
  declarationSlot,
  heldDeclaration,
  keepPrior,
  priorSeed,
  redeclared,
  selectDeclaration,
  selectingDeclaration,
  stageDeclaration,
} from './app-declarations.ts'
import { sowing } from '@yaks/platform/reseed'
import { storageDoor } from './page-storage.ts'
import {
  APP_ROLES,
  appGuard,
  appReader,
  appStanding,
  authenticating,
  editing,
  PASSES,
  sessionAccess,
  signer,
  type Vouch,
  vouchOf,
  writer,
} from '@yaks/platform/app-authority'
import { ROUTE_MEMORY } from '@yaks/platform/route-memory'
export {
  appGuard,
  authenticating,
  FLOORS,
  floorsOf,
  VISIT,
  type Vouch,
  vouchOf,
} from '@yaks/platform/app-authority'
import { staleGrant, vouching } from '@yaks/platform/app-writes'
export { grantEid } from '@yaks/platform/app-writes'
import {
  type Context as AppContext,
  expired,
  expiring,
  type Expiry,
} from './expires.ts'
import {
  contractPaths,
  lensDocAt,
  sessionLens,
  sessionPackage,
  sessionRows,
  sessionStep,
  spoken,
} from '@yaks/platform/lenses'
import { sessionMove } from './session-move.ts'
import { job } from './jobs.ts'
import { statements } from '@yaks/sqlite'
import {
  CREDENTIAL_DRAFT_MOVE,
  type CredentialDraftMove,
  moveCredentialDrafts,
  prepareCredentialWrites,
} from '@yaks/platform/credential-draft-move'
import type { Context as Reported } from '@yaks/tracker/report'
import { installedProviders } from '@yaks/model/graph'
import { Unnamed } from '@yaks/session'
import { planting, providerRows } from './provider-names.ts'
import {
  APP_REWIND,
  bookmarks,
  RESTORING,
} from '@yaks/durable-object/bookmarks'
import { handoff } from '@yaks/durable-object/rewind'
import { mint, minted as mintedEid } from '@yaks/graph/mint'
import { replaySales, salesForRestore } from '@yaks/platform/sale-recovery'
import { embeddings } from './metered.ts'
import { attributed } from '@yaks/platform/attribution'
import { backed as journalBacked, type Choice, merge } from '@yaks/journal'
import { Stale } from '@yaks/graph/errors'
import { described } from '@yaks/code/described'
import {
  compile,
  described as describedLenses,
  lensesIn,
  packageEid,
} from '@yaks/lens'
import { lensRule } from './lenses.ts'
// The Store Durable Object, built out of the packages (T-33810, D-33490): one
// app's graph, and nothing of the fleet's. It is composition, not code —
//
//   appVocab(manifest)          core + member + edge + the twelve relations +
//                               the app's own vocab.json          (vocab.ts)
//   storage(ctx.storage, vocab) the object's SQLite as @yaks/graph's Storage
//                               (@yaks/durable-object → @yaks/sqlite)
//   planned(config, load)       import this kind's graph and effect facets
//                               once an isolate (@yaks/durable-object)
//   (...)(words).bind(...)      graph plugins over the Store's capabilities
//   subscriptions(graph)        a saved query that keeps answering (@yaks/api)
//   api({graph, subs})          POST /apply, GET /query            (@yaks/api)
//   sockets(subs, ctx)          /ws, over hibernatable sockets
//                               (@yaks/durable-object)
//
// The Store owns the Durable Object boundary; plugins own the graph's words
// and behavior. Each kind's config selects its vocabulary and facets.
//
// It serves two roles, told apart by the name the kernel gives the object. An
// app's store wakes with the core plus its own `vocab.json`; the directory —
// the one object named `yak/platform` — wakes with the platform's own
// vocabulary, uniques and all (vocab.ts `platformDocs`, T-33814). One class,
// one composition, two vocabularies.
//
// This class carries the DO's own name, `Store`, so wrangler's migration list
// never moves: it took the name from the fleet-shaped object it replaced
// (T-33807).
//
// ## What the object remembers
// A Durable Object's memory does not survive an eviction, so everything this
// one is told rides in its own SQLite: the address it was born at, the app's
// `vocab.json` as deployed, the app entity it holds, what the directory says
// that app's access mode is, and the address its letters leave from
// (directory.ts `mailbox`). Each is learned from the header that first
// carries it — the kernel builds every request to a store from scratch, so a
// client can never send one — and each is written down, because the next
// request may reach a fresh incarnation.
//
// ## Who is asking (T-33813)
// one seam, and it is @yaks/api's `Authenticate` — the same value @yaks/mcp's
// mount takes, so the agent door and the page door cannot disagree about who
// is writing. {@link authenticating} is it: the vouch in, the `$actor` entity
// out, and a refusal for a caller this app's mode does not admit. Nothing else
// in this object reads a credential, and no bundle's own `$actor` survives
// (@yaks/api `signed`).
//
// The credential is verified once, at the edge. A session cookie, an OAuth
// bearer and a sealed grant are three things to check and one answer — a
// person and the level they hold — so the kernel checks them where they
// arrive (identity.ts `withAuth`, dispatch.ts `granted`) and says the answer
// in the vouch: `x-yak-person`, `x-yak-role`, `x-yak-title`, beside the app
// this store holds (`x-yak-app`) and what the directory says its access mode
// is (`x-yak-access`).
//
// Why the vouch is believed. Not because it is signed — it is not — but
// because nothing else can say it. A Durable Object is reachable only through
// its binding, from this Worker, and the one door onto a store (door.ts
// `storeOf`) strips the whole vouch set from any request it is handed before
// it stamps its own. So the set is the kernel's by construction, in one place
// that can be read, rather than by every caller remembering not to forward a
// visitor's headers. A shared secret would put a signature on a hop that has
// no other traveller; it would also have to reach this object, which would be
// one more thing to hold and rotate for no attacker it excludes.
//
// The `yak/vouch` plugin then mirrors that word into this store's own rows —
// the person, their name, and the level the kernel vouched — inside the
// batch's own transaction, so @yaks/member's guard has something to read when
// the batch reaches it and a refused batch takes the rows back with it.
import {
  api,
  type Applier,
  applier,
  type Applying,
  type Authenticate,
  decode,
  type Handler,
  json,
  type PeerWriter,
  poured,
  readBody,
  refuse,
  served,
  signed,
  type Subs,
  subscriptions,
  type Tags,
  type Timer,
  writeOptions,
} from '@yaks/api'
import { blobRead, sqliteBlobs, turns } from '@yaks/blob'
import {
  answer as faceAnswer,
  forget,
  paid,
  recognition,
} from '@yaks/face/host'
import { FACE_MODEL } from '@yaks/face/protocol'
import { RECOGNITION_TERMS } from '@yaks/platform/space-pages'
import type { Access as FaceAccess } from '@yaks/face/tools'
import { roomFor, Untaken } from '@yaks/blob/upload'
import { CallError } from '@yaks/tools/errors'
import { ModelError } from '@yaks/model'
import { blobKey, filed as fileUpload, keptAt } from './uploads.ts'
import { tabbed } from './model-spend.ts'
import {
  type Driver,
  populated,
  type Raw,
  revision,
  type Settled,
  type Statements,
  statements as storageStatements,
} from '@yaks/sql'
import {
  branchOf,
  inspect as inspectStorage,
  installed,
  moded,
  printed,
  requirements,
  requires,
  seeding,
  storage as sqliteStorage,
  Unseeded,
  wordColumns,
} from '@yaks/sqlite'
import { columns, occupied } from '@yaks/sqlite/physical'
import {
  clearStorage,
  driver,
  type DurableSql,
  type DurableStorage,
  type Hibernation,
  looped,
  LOOPED_WAIT,
  opaque,
  profile,
  queryMemory,
  type Sockets,
  sockets,
  type Wire,
} from '@yaks/durable-object'
import {
  fencedBindings,
  type Renewing,
  STALLED,
  unserved,
} from '@yaks/durable-object/resets'
import type { Work } from '@yaks/durable-object/alarm'
import {
  Durable,
  type Spec,
  type State as Held,
} from '@yaks/durable-object/object'
import { type Effects, effects } from '@yaks/effects'
import { settling } from '@yaks/effects/tools'
import {
  type Field,
  fields,
  find,
  indexedText,
  search,
  snapshotSearch,
  worded,
} from '@yaks/fts'
import { lexemes } from '@yaks/fts/lexicon'
import { fieldsSaid, lexiconOf, LIMIT } from './lexicon.ts'
import {
  type Field as Text,
  hasImages,
  type ImageIndex,
  imageIndex,
  remodel,
  semantic,
  type Sleeper,
  sleeper,
} from '@yaks/embedding'
import {
  after,
  type Clock,
  isPromise,
  lazy,
  sleep,
  system,
  together,
  within,
} from '@yaks/fp'
import { AsyncLocalStorage } from 'node:async_hooks'
import { setImmediate } from 'node:timers'
import {
  type Context,
  context,
  during,
  installContext,
  peek,
  record,
  shareChannel,
} from '@yaks/trace'
import { type RequestTraces, requestTraces } from '@yaks/timing/traced'
import {
  phases,
  physical as inspected,
  retained as inspectRetained,
} from './store-inspect.ts'
import { MOURN, MOURNED, mourned } from './deaths.ts'
import {
  announceRelease,
  broadcast,
  drafted,
  releaseVersion,
} from './page-notice.ts'
import { kinded, naming } from '@yaks/platform/app-subs'
import type {
  Actor,
  AdmitOpts,
  ApplyOpts,
  Bound,
  Bundle,
  Comp,
  Eid,
  Graph,
  NamedTool,
  Plugin,
  ReadOpts,
  Reduced,
  Taken,
  Tx,
} from '@yaks/graph'
import { argsOf, who } from '@yaks/graph/call'
import { comps, dead as deleted, TOMBSTONE } from '@yaks/graph/bundle'
import { hook, type HookContext } from '@yaks/graph/plugin'
import { doomed } from '@yaks/graph/read'
import {
  applyOptions,
  bereft,
  foreseen,
  graph,
  identityEid,
  REQUESTS,
} from '@yaks/graph'
import { actorOf as writerOf } from '@yaks/graph/provenance'
import { misfit, Refused, status } from '@yaks/graph/errors'
import { fetchEffect } from '@yaks/egress/effects'
import { workspaceEffects } from '@yaks/machine/effects'
import { recordedWorkspace } from '@yaks/machine/recorded'
import { bodyOf } from '@yaks/blob'
import { mailRequest } from '@yaks/platform/mail-request'
import { bound as boundService } from './env.ts'
import { fromApp } from './outbound.ts'
import { GRANT } from '@yaks/platform/routes'
import { owning } from '@yaks/platform/app-worker-grant'
import { storeWorkspace } from './sandbox.ts'
import { DELIVER, MAIL } from '@yaks/mail'
import { subscription } from './notices.ts'
import { door as formDoor, FORM } from '@yaks/forms/routes'
import { formsOptions } from './forms-host.ts'
import {
  Denied,
  type Level,
  type Mode,
  mode,
  type Personal,
  personalsIn,
  policy,
  reads,
  writes as mayWrite,
} from '@yaks/member'
import {
  and,
  eq as equals,
  fields as projecting,
  type Line,
  line,
  list,
  parse,
  present,
  retired,
  sub,
  whole as wholeLine,
} from '@yaks/query'
import { loadVocab, type Vocab, type VocabDoc, vocabFormat } from '@yaks/vocab'
import { type Anatomy, anatomy } from '@yaks/code/anatomy'
import { workerAnatomy } from './anatomy.ts'
import { answerOf, toolEid } from '@yaks/tools/result'
import { OPEN, runner } from '@yaks/tools'
import { commands, type ToolDef, type Tools } from '@yaks/tools/declared'
import { readTools } from '@yaks/platform/app-commands'
import { soonest, tick, type Ticked } from '@yaks/wake'
import { armed } from '@yaks/wake/cloudflare'
import {
  asking,
  listed,
  mentions,
  named,
  type Names,
  refsIn,
  type Row,
  screened,
} from '@yaks/platform/listing'
import { type Assembling, lent, planned } from '@yaks/durable-object/compose'
import { type Host as PluginHost, type Load } from '@yaks/host'
import type { Words } from '@yaks/host/words'
import { meet, overlaid } from '@yaks/host/config'
import { worker } from './config.ts'
import { appVersionsConfig, versions } from '@yaks/platform/config'
import { privacyRules } from './privacy-move.ts'
import { COPY as READ_OUT, copying } from './store-copy.ts'
import { freely } from '@yaks/durable-object/sql'
import { load } from './load.ts'
import { metering } from './metered.ts'
import { appTexter } from './app-texts.ts'
import { appChatters } from './chat.ts'
import { directoryDelivery } from './directory-delivery.ts'
import { expireDirect, nextDirect } from '@yaks/chat'
import { heldBy, mailTags, outgoing, platformPost } from './post.ts'
import { appAddress, sendsFrom } from './mail-sender.ts'
import { realtimeOf } from './rtc.ts'
import type { Env } from './env.ts'
import {
  pageWhereabouts,
  pageWord,
  type Row as WhereaboutsRow,
  type Tab,
  tabActivity,
  tabSaid,
  tabsState,
} from '@yaks/notify/whereabouts'
import { conditionalWakes } from './conditional-wakes.ts'
import { refusals, resumed } from './wake.ts'
import { ledger } from './ledger.ts'
import {
  ACROSS,
  BRANCH,
  branchRun,
  DIRECTORY_STALL,
  doorOf,
  GIT_STORE,
  HEARD,
  HEED,
  HEED_OPERATOR,
  left,
  placed,
  SENT,
  signedQuery,
  STATIC_QUERY,
  STORE_STALL,
  STORE_TIMEOUT,
  STORE_WAKE_TIMEOUT,
  WAKE,
  WARM,
  WHOLE,
} from '@yaks/platform/door'
import { storeOf } from './speaks.ts'
import {
  type Door as StoreDoor,
  doorOf as opened,
  IDEMPOTENCY,
  type Namespace,
  yielding,
} from '@yaks/durable-object/door'
import {
  borrowedDocs,
  type Homes,
  homesOf,
  personAtHome,
  reachIn,
  unlent,
} from './homes.ts'
import { type Reach, read, written } from './reach.ts'
import { UNREAD as UNREAD_ROWS } from '@yaks/api/headers'
import { readDeletions } from '@yaks/graph/trash'
import { type Who } from './session.ts'
import { vouched, vouchedAs } from '@yaks/platform/caller'
import {
  mailbox,
  SEED_DIRECTORY,
  stamp,
  whereaboutsAsked,
} from './directory.ts'
import type { Role } from '@yaks/platform/directory-types'
import { monthOf, rowDollars } from '@yaks/platform/meter'
import type { Payer } from '@yaks/durable-object/ceiling'
import { beside, computed, type Reached, reached } from '@yaks/api/reached'
import { recallFrom, type Shelf } from '@yaks/api/recall'
import { FILED } from '@yaks/api/refuse'
import { PLATFORM_SPACE, PLATFORM_STORE } from '@yaks/platform/names'
import { type Mark, type Stamp, type Standing } from '@yaks/platform/mover'
import { borrows, withBorrowedDocs } from '@yaks/reach'
import { BEAT, onceRead, skewed, versionOf } from '@yaks/platform/running'
import { type Relocating, relocation } from '@yaks/durable-object/relocate'
import { answered, KERNEL, type Meta, metaOf } from '@yaks/platform/meta'
import { BINARY } from '@yaks/vocab/wire'
import { minted } from '@yaks/platform/page-wire'
import {
  bound,
  caught,
  defect,
  deliverDefect,
  filed,
  invocationKey,
  refusing,
  reported as onRecord,
  stopped,
} from '@yaks/workerd/defects'
import { standing, tagged, waiting as waitingOn } from '@yaks/workerd/waits'
import { held, lateness, type Ran } from './lib/held.ts'
import { mask } from '@yaks/query/core'
import {
  ambient,
  apart,
  elapsed,
  heavy,
  HELD,
  hop,
  LOWER,
  reported,
  type Tally,
  tallying,
  waited,
  WAITS,
} from '@yaks/workerd/hops'
import { once, timed } from './lib/stage.ts'
import { headed } from '@yaks/workerd/upgrade'
import {
  batch,
  BATCHES,
  born,
  type Moving,
  owes,
  PAUSE,
  rehearse,
  type Rule,
  RULES,
  runs,
  SHARE,
  SIZE,
  step,
} from './mover.ts'
import { weighed } from './meter.ts'
import { embedder, ranking, SPACE, texts, withheld } from './embedding.ts'
import {
  directory,
  directoryRows,
  fetch as directoryFetch,
  inTrash,
  regionalPageAsked,
  regionalPageRows,
  url as appUrl,
} from './directory.ts'
import { UPDATE_WAITING } from '@yaks/platform/update-waiting'
import {
  PAGE_PRESENCE,
  personChanges,
  personLine,
  presenceWatches,
} from '@yaks/platform/person-lines'
import { movedSpace } from '@yaks/platform/connections-page'
import { GRANTS } from '@yaks/platform/agents'
import {
  type Committed,
  fenceActivity,
  type Fences,
  fences,
  type FenceWaits,
  fenceWaits,
  fenceWords,
  fenceWrite,
  raisedAt,
  unconfirmed,
} from '@yaks/platform/fence'
import { spaceLine } from '@yaks/platform/space-pages'
import {
  isRetired,
  returned,
  scheduleMark,
  scheduleRetired,
  scheduleUse,
  stale,
  useUntil,
  using,
} from './used.ts'
import {
  checkedInline,
  EIDS_INLINE,
  FILL,
  filterBackfill,
  filterReply,
  published,
} from '@yaks/platform/directory-eid-filter'
import { tell as tellEids } from './eid-filter.ts'
import { keeper } from '@yaks/platform/eid-keeper'
import { added, eids as everyEid } from '@yaks/sqlite/meta'
import { writeLog } from '@yaks/sqlite/writes'
import { instrumentActor, instrumentEid } from '@yaks/platform/instrument'
import { admits, commandReply, runsAs } from '@yaks/platform/app-command'
import { vaulted, vaultOf } from '@yaks/platform/vault'
import { connectionAccess } from '@yaks/connections/access'
import { decoded, INTENT, logged, rekey, replayed, writes } from '@yaks/api/log'
import { type Door, door } from '@yaks/api/receipts'
import { keyed } from './writes.ts'
import { apex } from '@yaks/platform/host'
import { faceInput } from '@yaks/platform/face-input'
import { IMAGE_INPUT_LIMIT, photoThumbnail } from '@yaks/platform/blob-images'
import { inAppWords } from '@yaks/platform/app-words'

import {
  appDerived,
  appDoc,
  appVocab,
  componentsOf,
  gitVocab,
  grew,
  lentDocs,
  meant,
  metaKeywords,
  numbered,
  platformVocab,
  taught,
  teach,
  widened,
} from './vocab.ts'

/**
 * Which words an object wakes with, from the one thing that decides it: which
 * object it is. Two names on this platform are not apps — the directory
 * (`yak/platform`) and the git object graph (`yak/git`, D-34943) — and each
 * speaks its own vocabulary instead of an app's `vocab.json`. Every other name
 * is an app.
 *
 * It is a function rather than branches because every place that builds a
 * store has to answer it the same way, and a third store would otherwise be a
 * word added in one of them and forgotten in the other.
 */
export let vocabOfStore = (name: string, declared: unknown = {}): Vocab =>
  name == PLATFORM_STORE
    ? platformVocab()
    : name == GIT_STORE
    ? gitVocab()
    : appVocab(declared)

// The doors a store answers across the homes of the words its app borrows
// (`#across`), and what each is answered with.
type Uses = Record<string, string>
// A directory request held this long is a stall worth saying (`#slow`), and
// one said stands for those behind it for as long again and more. One that
// only arrived late is the directory's when the directory took nothing else
// on for this long before it, and one piece of work read BUSY rows in that
// quiet: otherwise the time was the caller's, or the network's. The
// directory reads about 75 rows a millisecond (a page's 1,728 rows took 23 ms
// from the gateway), so the light requests of an ordinary second sum to BUSY
// and hold nobody for that second.
let SLOW = 1_000
let SLOW_TOLD = 5_000
// The wait for the storage to confirm a directory write, which `#slow`
// leaves out of the object's hold.
let CONFIRM_WAIT = 'apply_confirm_wait'
// How long a start waits on the bucket for a pending rewind before the object
// restarts (`#readRewind`). A healthy read takes under a second, and is asked
// again after one (@yaks/blob `HEDGE`); a caller's read waits 10 s in all.
let REWIND_WAIT = 5_000
// How long a bucket call or queue send may take before the object restarts
// instead of holding its callers (`fenced`). A read is asked again after a
// second (@yaks/blob `HEDGE`) and a caller waits 10 s in all.
// A body has the same wait, and the time its bytes take at 1 MB a second, so a
// large file still arriving is not taken for a hang. One read as a stream has
// 10 s for each chunk, however long the whole takes.
let bodyWaits = ({ size = 0 }: { size?: number }) => {
  let ms = 10_000 + size / 1_000
  return { arrayBuffer: ms, text: ms, json: ms, body: 10_000 }
}
// A put that lands can be slow: one took 13 s in a Store, and ones queued
// behind others in the `yak` Worker 22 s (December 2026). So it has 30 s, and
// the time its bytes take. One whose body is a stream has 30 s for each chunk,
// the first of which can queue as a put does, and 30 s to answer once the
// source has ended. The time a source takes to bring a chunk is not counted:
// one read from the bucket has a wait of its own (`bodyWaits`).
//
// A restart can cut a put or delete whose bytes land anyway, or never do. Each
// one the Store makes is safe to make again, and its rows say it is owed:
// - an eid filter's put is planned in `eids-remake` until it is told;
// - a rewind's pages count for nothing until the pointer with their count is
//   kept, which is before the file moves, and are dropped only once replayed;
// - an erase drops bytes while the trash still names them;
// - an upload's or a drawing's bytes are kept before any row names them, so
//   what is left names nothing missing: an effect that was keeping them runs
//   again, and a call or request that was fails to its caller, who holds them;
// - a hosted model call's frozen request is kept before its ask names it, and
//   is put only where none is kept.
let putWait = (
  _key: unknown,
  value: unknown,
): number | Renewing | undefined => {
  if (value instanceof ReadableStream) {
    let follow = turns(value)
    return follow &&
      ((wait) => follow((turn) => wait(turn == 'source' ? undefined : 30_000)))
  }
  let size = typeof value == 'string'
    ? value.length
    : (value as ArrayBuffer | ArrayBufferView).byteLength
  return 30_000 + size / 1_000
}
// A large stream goes up in parts (@yaks/blob `publishing`). A part's bytes are
// in hand, so it waits as a put of them does. Beginning, completing and
// aborting an upload carry none, and can queue behind parts being sent, so each
// has a put's 30 s. The slowest of each in the week to December 23, 2026 took
// under 1.3 s, all in the `yak` Worker. An upload a restart cuts shows no
// object at its key, and making it again begins a new one; the parts it sent
// stay in the bucket, unseen.
let uploadWaits = () => ({
  uploadPart: { answer: putWait },
  complete: 30_000,
  abort: 30_000,
})
let BUCKET_WAITS = {
  get: { answer: 10_000, body: bodyWaits, hedged: true },
  head: 10_000,
  list: 10_000,
  put: { answer: putWait },
  delete: 10_000,
  createMultipartUpload: { answer: 30_000, body: uploadWaits },
  resumeMultipartUpload: { body: uploadWaits },
}
let QUEUE_WAITS = { send: 10_000 }
// How long a stalled Store waits for its report to be taken before it
// restarts: the queue can be stuck along with the call that stalled.
let STALL_REPORT_WAIT = 1_000
let BUSY = 10_000

let ACROSSED = ['/query', '/apply', '/vocab.json', '/api/vocab']

// What a request or a subscription asked, as what this object ran says it
// (lib/held.ts): the query lines of its address, values hidden, so a stall
// names the query that read the rows and never what a person typed. A batch
// of reads (`/reads`) carries many; `ABOUT` keeps the said line short.
let ABOUT = 320

let asked = (url: URL): string =>
  url.searchParams.getAll('q').map(mask).join(' + ').slice(0, ABOUT)

// A write that may cross into a home: a batch in JSON, as a page's door sends
// one. A bulk load or a packed batch is the store's own wire, applied here.
let crosses = (request: Request) => {
  let type = request.headers.get('content-type') ?? ''
  return request.method == 'POST' && !type.includes('ndjson') &&
    type.split(';')[0].trim() != BINARY
}

// An answer's body read as JSON, as the `T` its door answers, or its refusal
// thrown as the store said it.
let whole = async <T>(r: Response): Promise<T> => {
  if (!r.ok) throw await answered(r)
  return await r.json()
}

// A wait an answer made after its headers were counted, added to them
// (`x-yak-waits`): the copy's confirmation of the revision it answers at.
let withWait = (answer: Response, name: string, ms: number): Response => {
  if (ms <= 0) return answer
  let headers = new Headers(answer.headers)
  let said = headers.get(WAITS)
  headers.set(WAITS, `${said ? `${said},` : ''}${name}=${ms}`)
  return headed(answer, headers)
}

let countedAnswer = (answer: Response, tally: Tally): Response => {
  let headers = new Headers(answer.headers)
  for (let [name, value] of Object.entries(reported(tally))) {
    headers.set(name, value)
  }
  return headed(answer, headers)
}

let listingDoor = (request: Request, url: URL, kernel: boolean): boolean =>
  request.method == 'GET' &&
  (kernel
    ? url.pathname == WAKE && !request.headers.has(WHOLE)
    : plainRead(url) && ![
      BRANCH,
      'x-yak-base-release',
      'x-yak-speaks',
      HEED,
      HEED_OPERATOR,
      'x-yak-observe',
      'x-yak-administrative',
    ].some((h) => request.headers.has(h)))

// A seq that names no write the store holds for review: what can be, and
// where its seq is found (store_writes).
let unheld = (seq: number, done: 'dry-run' | 'retried') =>
  new Refused(
    `write ${seq} is not held for review: only an interrupted, unreviewed ` +
      `or failed write can be ${done}, never an applied one. store_writes ` +
      `lists the held writes with their seq` +
      (done == 'dry-run' ? '; omit seq to inspect the store’s size' : ''),
  )

let storeKind = (name: string): keyof typeof worker.stores =>
  name == PLATFORM_STORE ? 'directory' : name == GIT_STORE ? 'git' : 'app'
// Which plan a store composes: its kind's, or, for an app store whose data
// requires @yaks/journal, `versions` (config.ts `appVersionsConfig`).
type PlanKind = keyof typeof worker.stores | 'versions'
let planKind = (name: string, versioned: boolean): PlanKind => {
  let kind = storeKind(name)
  return kind == 'app' && versioned ? 'versions' : kind
}
let configOf = (kind: PlanKind) =>
  kind == 'versions' ? appVersionsConfig : worker.stores[kind]
// Whether a composition meets what a store's data requires (@yaks/host `meet`).
let composes = (config: Parameters<typeof meet>[0], held: string[]) => {
  try {
    meet(config, held)
    return true
  } catch {
    return false
  }
}
// The words a shape's plan is assembled under: its own, read through what
// its storage reads a stored value through. Plans retain only declarations
// and modules (@yaks/durable-object `planned`), one a kind and words; each
// Store binds its own options, capabilities and observation state to it.
let shaped = new WeakMap<Shape, Words>()
let wordsOf = (shape: Shape): Words => {
  let words = shaped.get(shape)
  if (!words) {
    shaped.set(shape, words = { ...shape.words, derived: shape.derived })
  }
  return words
}

/**
 * The slice of a `DurableObjectState` this object needs: its storage, and its
 * hibernatable sockets. A Worker's own `DurableObjectState` satisfies it.
 *
 * Two things beyond @yaks/durable-object's own slice, because the platform asks
 * this object for them and no app ever does. `databaseSize` is how many bytes
 * it holds — the only per-app storage figure that exists, since Cloudflare's
 * storage dataset has no per-object dimension (the store tells the directory,
 * `#tell`). `deleteAll` is the one way to empty an object: dropping the tables
 * leaves metadata behind, and an object whose storage is empty ceases to exist.
 */
export type State = Held & {
  id?: { toString(): string }
  // Detached work belongs to this incarnation's runtime context, which keeps
  // its storage alive until that work has finished.
  waitUntil?(work: Promise<unknown>): void
  // How long this runtime takes to send an answer on once its caller has read
  // it, which work behind the answer waits out (running.ts `BEAT`, workerd's
  // when unset). A stand-in that has sent it by then says 0.
  beat?: number
  // A host's page sizes for deferred work, and pages per seeding pass.
  work?: { seedRows?: number; seedPages?: number; moveRows?: number }
  storage: DurableStorage & {
    sql: DurableSql & { databaseSize: number }
    deleteAll(): Promise<void>
    // Cloudflare's point-in-time recovery, which is a whole store's way back
    // (recover.ts, T-34507): where this object's SQLite stands now, the
    // bookmark for a moment in the last thirty days, and the one to restore to
    // when it next starts. Optional because a back-end may not offer them —
    // local workerd answers the first and refuses the other two — and the door
    // says so rather than pretending.
    getCurrentBookmark?(): Promise<string>
    getBookmarkForTime?(at: number | Date): Promise<string>
    onNextSessionRestoreBookmark?(bookmark: string): Promise<string>
    // The object's key-value memory: what it knows before it opens its SQL,
    // whether it is dormant or when it expires. Its alarm (`Held`) is this
    // store's whole clock (D-37562): every wake row it holds is owed at an
    // instant, and the earliest of them is what the runtime is asked to come
    // back for.
    get?<T>(key: string): Promise<T | undefined>
    put?(key: string, value: unknown): Promise<void>
    // Whatever was written, made durable before the object restarts itself
    // (`#relocation`): a restart drops writes still in flight.
    sync?(): Promise<void>
  }
  // Restarting the object on the spot, which is how a recovery takes effect
  // now rather than at the next wake (`#recovery`). Optional for the same
  // reason: the stand-in has no session to end.
  abort?(reason?: string): void
  // A socket's tags, as the runtime holds them across hibernation: a page on
  // a branch is tagged with it (`#onBranch`), so each branch's sockets are
  // its own and main's are the untagged. A closed socket's tags are gone.
  acceptWebSocket(ws: Wire, tags?: string[]): void
  getWebSockets(tag?: string): Wire[]
  getTags?(ws: Wire): string[]
}

// What a page reaches of one graph (`#pages`).
type Pages = {
  graph: Graph
  subs: Subs
  live: Sockets
  route: Handler
  reading: Handler
  /** its pages' watches of lines naming a borrowed word (`#afar`) */
  afar: Reached
}

// What a page's socket holds that its store reads: who opened it (`sockets`'
// `read`), and what it last said of its tab (`#framed`).
type Paging = { read?: ReadOpts; tab?: Tab; page?: true }
let QUIET_TAB: Tab = { visible: false, focused: false }

let pageTag = (person: string) => `page:${person}`

// The tag a branch's sockets are held under (`State`), and the word its
// declaration is kept under (`Word`).
let tagOf = (id: number) => `branch:${id}` as const
// The branch a socket is held for, null for main's. It is written on the
// socket (`#socketsOn`), which still answers once the socket has closed and
// its tags are gone. A socket opened before carries only its tag.
let branchOfSocket = (ctx: State, ws: Wire): number | null => {
  let held = ws.deserializeAttachment() as { branch?: number } | null
  if (typeof held?.branch == 'number') return held.branch
  if (ws.readyState != 1) return null
  let tag = ctx.getTags?.(ws).find((t) => t.startsWith('branch:'))
  return tag ? Number(tag.slice('branch:'.length)) : null
}

/** The Worker's store capabilities lent to its own facets: what any host
 * lends an app store's (@yaks/platform/lent), and the Worker's own. The
 * address and commands arrive on later requests, so a facet reads them when
 * it runs. */
export type Stored = Lent & {
  /** The app view this temporary store runs, separate from live routing. */
  context?: AppContext
  env: Bindings
  /** the platform's own directory store, rather than an app's */
  meta: boolean
  /** the app this store holds, or null while it holds none */
  app: string | null
  /** the address a letter leaves this store under, asked at send time */
  mail: () => string | null
  /** the store's graph, whose writes are the kernel's own: the platform's
   * bookkeeping, which no person's level is asked about */
  graph: Graph
  /** a write as somebody (null: nobody signed in), held to what they may
   * write here as if they had sent it themselves; `via` is what it came
   * through, which its rows' `created.via` names: the transcript whose turn
   * a model's command ran in */
  as: (
    who: string | null,
    bundles: Bundle[],
    via?: string,
  ) => Promise<Bundle[]>
  /** the app's own commands, as its manifest declares them now
   * (@yaks/tools/declared) */
  commands: () => Tools
  /** A model's recorded call, authorized as the author of its turn. */
  command: (
    name: string,
    def: ToolDef,
    call: Bundle,
    input: Bundle,
  ) => Promise<Bundle[]>
  /** a failure noted in the app's break log and reported, never thrown */
  broke: (what: string, error: unknown) => void
  /** the store's clock (`Time`), which its own decisions read the hour by */
  now: () => number
}

/** The Worker's bindings: outgoing mail for every store, and `#Env` for the
 * directory's platform rules. The rules in app
 * stores receive no platform bindings, even if an app declares matching tags.
 * A stand-in may supply only the bindings its operations need. */
export type Bindings = Partial<Env> & {
  STORE?: Namespace
}

/** A Store's clock: the time its traces, row profile and write log are
 * stamped with, its wakes, alarms and effects keep, and the time and timers
 * its live queries and their sockets run on (@yaks/api `subscriptions`), its
 * directory reads and its model's deadline wait on; unset, the kernel's
 * (env.ts `CLOCK`), else the runtime's. Every Store in a process shares the
 * runtime's clock, so a test that moves one Store's time gives it a clock of
 * its own instead of faking the runtime's. */
export type Time = { now?: () => number; timer?: Timer }

// How long work that failed waits before it is tried again: `ms`, or the rest
// of the window of an object that refused it for the rows it spent.
let resting = (error: unknown, ms: number) =>
  stopped(error) ? Math.max(ms, error.retry.after) : ms

// The kernel's clock as a Store's time, and a Store's time as a clock.
let timeOf = (clock?: Clock): Time =>
  clock ? { now: clock.now, timer: (fn, ms) => clock.after(ms, fn) } : {}
let clockOf = ({ now, timer }: Time): Clock => ({
  now: now ?? system.now,
  after: timer ? (ms, fn) => timer(fn, ms) : system.after,
})

// What the object remembers about itself, and the table it remembers it in.
// One row per word — the object's SQLite is the only memory that survives an
// eviction, and this is smaller than asking @yaks/graph to hold configuration
// as data.
// Who a commit here is told to (`#herald`).
type Listening = 'borrowers' | 'operators'

type Word =
  | 'directory-revision'
  // The newest revision the serving copy has confirmed (directory-copy.ts
  // `fenceTurns`), kept across incarnations.
  | 'directory-confirmed'
  // The committed fences it has not confirmed (`#outlasted`).
  | 'directory-fences'
  | 'app-copy-revision'
  // The eid filter this store last made and told (eid-filter.ts `Kept`).
  | 'eids'
  | 'eids-remake'
  | 'regional-route-leases'
  | 'rewind'
  // The serving copy the directory fences (directory-copy.ts `handover`).
  | 'serving-copy'
  | 'policy'
  | 'name'
  | 'vocab'
  | 'uses'
  | 'tools'
  | 'release'
  | `vocab:${string}`
  | `uses:${string}`
  | `tools:${string}`
  | `seed:${string}`
  | 'seeded'
  | `seeded:${string}`
  | 'app'
  | 'space'
  | 'access'
  | 'mail'
  // The app's own number (app-texts.ts), empty when it has none.
  | 'phone'
  // Where the owner's copy of its mail goes, empty unless they turned it on.
  | 'bcc'
  | 'schema'
  // The Worker version, words and stamp of the last schema pass that left
  // nothing undone (`#schema`).
  | 'fitted'
  // The same three, where a listing found the schema unmoved under them
  // (`#unmoved`); the pass itself is still the next full start's.
  | 'unmoved'
  // The vocabulary the platform's own stores last described in rows.
  | 'descriptions'
  // That a deployment pass (`#deployed`) has run here.
  | 'deployed'
  | 'wakes'
  | 'effect-migrated'
  // The store this object was copied from (relocate.ts `copy`), until the
  // copy has forgiven what that store owed (`#forgiven`).
  | 'copied'
  // How far each rule of the mover got here (mover.ts), under its mark.
  | Mark
  | typeof CREDENTIAL_DRAFT_MOVE
  // The bytes it last told the directory it holds (`#tell`).
  | 'weighed'
  // The embedding outage its drains are riding out (`#vectors`).
  | 'embedding-outage'
  // The searchable fields its whole lexicon was last read under (`#lexing`).
  | 'lexicon'
  // The lines its query door answered under the words it holds (answered.ts).
  | 'answered'
  // The stores whose pages watch the words this app homes (`#heed`), told
  // of each commit here (`#herald`).
  | 'borrowers'
  // The spaces whose Operators hold a subscription reading this app
  // (`#heed`), told of each commit here (`#herald`).
  | 'operators'
  // One person's localStorage in a walled page (page-storage.ts): their keys
  // as one JSON object, kept here rather than as rows, which the app's other
  // readers could query.
  | `storage:${string}`
// The most tables one alarm analyzes (`#analyzing`). The object yields between
// them, so this bounds the alarm, not a request's wait; a deploy owes a few,
// and only growth or a store's first statistics owe every table holding rows.
let ANALYSES = 50
// The object yielded between pieces of a long run, so the requests waiting on
// it are let in: the next task, not a zero timer, since a timer set five
// timers deep waits at least 4 ms (HTML's timer rule, which Deno keeps), and a
// run yields once a piece.
let yielded = () => new Promise<void>((turn) => void setImmediate(turn))
// The most pages of first versions one alarm or one first branch takes
// (`#seeding`): each fits a window's share on its own, and the alarm comes
// back for the rest.
let SEEDS = 8
// The longest a first branch waits on its store's first versions (`#seeded`).
let SEEDED = 20_000

/// earliest(5, null, 3) -> 3
/// earliest(null, undefined) -> null
/** The soonest of the instants given, or null for none. */
export let earliest = (...at: (number | null | undefined)[]): number | null => {
  let first = Math.min(...at.map((a) => a ?? Infinity))
  return Number.isFinite(first) ? first : null
}

// A hibernatable socket the runtime will also close for us.
type Closable = Wire & { close?(code: number, reason: string): void }

// The views a tools manifest names (see the `/tools` door). It reads the JSON
// as written and says nothing about whether it is a manifest at all: what is
// in the slot is whatever the kernel put there.
let entries = (manifest: string): [string, Record<string, unknown>][] => {
  try {
    let held = JSON.parse(manifest)
    return held && typeof held == 'object' && !Array.isArray(held)
      ? Object.entries(held as Record<string, Record<string, unknown>>)
      : []
  } catch {
    return []
  }
}

let viewed = (manifest: string): string =>
  [...new Set(entries(manifest).map(([, t]) => t?.view).filter(Boolean))]
    .map(String).sort().join('\n')

// Request paths become profile labels only for known Store doors. An arbitrary
// caller path or method must not create a new label.
let routes = new Set([
  '/',
  '/vocab',
  '/vocab.json',
  '/uses',
  '/storage',
  '/tools',
  '/graph',
  '/restore',
  APP_REWIND,
  '/writes',
  '/effects',
  MOURN,
  '/alarm',
  '/expires',
  '/move',
  '/call',
  '/recover',
  ...TRASH_DOORS,
  '/ws',
  '/person/ws',
  '/apply',
  '/query',
  READS,
])
let mending = (request: Request, url: URL) =>
  request.method == 'POST' && url.pathname == MEND_PATH ||
  request.method == 'GET' && url.pathname == '/query' &&
    url.searchParams.get('mend') == '1'

let routeKind = (request: Request): string => {
  let url = new URL(request.url), path = url.pathname
  if (
    request.headers.get('x-store') == PLATFORM_STORE && mending(request, url)
  ) {
    return 'serving copy mend'
  }
  return routes.has(path) &&
      ['GET', 'POST', 'PUT', 'DELETE'].includes(request.method)
    ? `${request.method} ${path}`
    : 'http other'
}

let traceContext = new AsyncLocalStorage<Context | undefined>()
installContext({
  get: () => traceContext.getStore(),
  run: (ctx, work) => traceContext.run(ctx, work),
})

// A directory write that changes nothing an authorization reads raises no
// serving fence. Each word says whether it does where it is declared, with
// the `fence` keyword (@yaks/platform/fence): a use receipt (used.ts), a
// listing's order and test mark, an archetype descriptor, and the rows only
// the directory's own work reads, such as an effect's run or a sign-in code,
// raise none; nor does the delete of an entity holding nothing else. So the
// receipts each hour's first use writes, and the runs the directory's effects
// leave, hold back no serving check (T-131212, T-147454). A word that says
// nothing fences.
//
// A write is tried under no fence when what it names raises none, and run
// again under a fence when it commits what does (`Unraised`): a rule can
// write more than its request names, such as the directory index's marks on
// a receipt's app and space. A word declared with no `fence` then costs that
// write a fence, never the write itself.
//
// A request a plugin decides inside the write carries none of the rows it
// writes until it runs, so what it will decide is foreseen first, by a read
// of committed state outside any transaction (@yaks/graph `foreseen`): a
// guess that opens writes the person signing in only when it mints or names
// them (@yaks/platform/signin-graph), and a wrong one writes nothing but sign-in
// rows. One foreseen to name what a copied line does takes its fence before
// it writes. Trying it under no fence instead would cost the fence a wait:
// a transaction rolled back still holds the object's output until storage
// confirms the commit it opened, the fence's `begin` included (workerd
// `transactionSync` notes a write before its savepoint). `$own` mints a
// person's space and seat (@yaks/platform/directory-graph) whenever it is asked,
// so it fences from the start.
let DECIDED = ['$own', '$appTransfer', '$domainTransfer', SEED_DIRECTORY]
let CORE = new Set(REQUESTS)
let deciding = (bundles: Bundle[]) =>
  bundles.some((b) => Object.keys(b).some((k) => k[0] == '$' && !CORE.has(k)))

/** A write raised no serving fence and committed what a copied line names.
 * Nothing of it was written. */
class Unraised extends Error {}

// `write`, else `fence` when it committed nothing for want of a fence.
let refenced = <T>(write: () => T | Promise<T>, fence: () => Promise<T>) => {
  let raise = (e: unknown) =>
    e instanceof Unraised ? fence() : Promise.reject(e)
  try {
    let out = write()
    return isPromise(out) ? out.catch(raise) : out
  } catch (e) {
    if (e instanceof Unraised) return fence()
    throw e
  }
}
let UNREAD = -2
// Whether a write raises no fence (in a budget hold, with `held`), by what its
// words declare. A request decided inside fences from the start.
let unfenced = (f: Fences, bundles: Bundle[], held?: boolean): boolean =>
  !decided(bundles) && f.unfenced(bundles, held)
let decided = (bundles: Bundle[]) =>
  bundles.some((b) => DECIDED.some((request) => request in b))
// The entities a batch deletes.
let killed = (bundles: Bundle[]): Eid[] => [
  ...new Set(bundles.filter(deleted).map((b) => b.entity.eid)),
]

// A hold on a space's budget raises no fence either (T-141144): a `held`
// spend the directory's own transaction refuses past the budget
// (@yaks/platform/meter-graph `spend`), and what that rule commits with it.
let HOLD = -3

// A letter's envelope, and the eid a reference property names (a read hands
// one back bare or as `{eid, name}`).
let mailOf = (b: Bundle) => b[MAIL] as Comp | null | undefined
let refOf = (v: unknown): string | null =>
  typeof v == 'string'
    ? v
    : v && typeof v == 'object' && 'eid' in v
    ? String((v as { eid: unknown }).eid)
    : null

// A write's answer waits on the effects it runs before answering (@yaks/graph
// `observing`), so their time is summed on its request as
// `apply_effects_wait` (timing.ts), apart from the commit before them.
let effectsTimed = <T>(run: () => T): T => {
  let out = run()
  return (isPromise(out) ? elapsed('apply_effects_wait', () => out) : out) as T
}

// A write a request waits on answers once it commits. The directory's
// effects call other objects (Operators, stores, the mail queue), and some of
// those read the directory back before they answer, so a write that waited on
// them held every request behind it (bug 73244693). There, only an effect
// that finishes the write itself runs before the answer: a key's seal, whose
// writer is told it is saved (@yaks/secrets). The rest run after it, kept
// alive past the answer by the object's own state, as all its work past an
// answer is, and counted on no request's waits (lib/hops.ts `apart`). The
// object's own work, such as a job its alarm's write starts, runs in that
// work as before (`answering` holds only a request's write).
let answering = new AsyncLocalStorage<boolean>()
let FINISHING = new Set(['@yaks/secrets'])
let directoryApart =
  (keep: (work: Promise<void>) => void) => (plugin: string) =>
    answering.getStore() && !FINISHING.has(plugin)
      ? (run: () => Promise<void>) => keep(apart(run))
      : undefined

export class Store extends Durable {
  #load: Load
  #ctx: State
  #vocab!: Vocab
  #personal: Personal = {}
  #graph!: Graph
  #subs?: Subs
  #anatomy: ReturnType<typeof workerAnatomy> | null = null
  // The object's SQLite, as the driver every statement here runs through.
  #sql!: Driver
  #profile: ReturnType<typeof profile> | null = null
  // Constructor work belongs to the first fetch that woke this incarnation.
  #pending: Tally = new Map()
  // Its requests' traces (@yaks/timing/traced), steered at `/trace`.
  #traces!: RequestTraces
  // What this object ran lately and the rows each read (lib/held.ts), so a
  // request it held long says what held it (`#slow`).
  #lately = held()
  #doing = new AsyncLocalStorage<Ran>()
  #fenceWaits = new WeakMap<Ran, FenceWaits>()
  // How long each request waited on confirmations the runtime owes it: the
  // storage's that its write is durable, and the serving copy's that it holds
  // the revision answered (`#confirming`).
  #confirms = new WeakMap<Ran, number>()
  // The writes the storage is confirming now, and when it last confirmed one:
  // the runtime holds this object's answers meanwhile (`#unsynced`).
  #syncing = 0
  #synced = -Infinity
  // When this object last said a request was held, so the requests queued
  // behind one stall say it once.
  #slowSaid = -Infinity
  #slowFence = false
  #time: Time
  #now = () => this.#time.now?.() ?? Date.now()
  #measure = (
    rowsRead?: number,
    rowsWritten?: number,
    shape?: () => string,
  ) => {
    hop('stmts')
    if (rowsRead != null) hop('rows', rowsRead)
    if (rowsRead != null && shape) heavy(rowsRead, shape)
    let doing = this.#doing.getStore()
    if (doing && rowsRead) {
      this.#lately.read(doing, rowsRead, this.#now(), shape)
    }
    if (rowsWritten != null) hop('rowsWritten', rowsWritten)
    this.#traces.counted(rowsRead, rowsWritten, shape)
  }
  #people = new Map<string, string | null>()
  #live!: ReturnType<typeof sockets>
  #afar!: Reached
  // Opens this graph's raw feed to the news it owes (`#pages`).
  #feed: () => void = () => {}
  #route!: Handler
  #reading!: Handler
  #auth!: Authenticate
  #meta!: Meta
  // The serving fence a directory write commits under: its revision, -1 for
  // none, or UNREAD for a write no authorization reads (`unfenced`).
  #copyWrite = new AsyncLocalStorage<number>()
  // The entities an UNREAD write deletes, by its transaction, once read in
  // it to hold nothing an authorization reads (`unheld`).
  #unheld = new WeakMap<object, Set<Eid>>()
  #copyBatch = new AsyncLocalStorage<number>()
  // The fences raised for writes foreseen to withdraw nobody's access, under
  // which the copy may stand on earlier answers (@yaks/platform/fence `keeps`).
  #keeping = new Set<number>()
  // This object's write turns and the fences they hold: the isolate can
  // outlive the object, and a turn the reset one held must not hold this one
  // (directory-copy.ts `fenceTurns`).
  #turns = fenceTurns({
    // Only the directory keeps one: an app store's copy has none to read.
    read: () => {
      try {
        return Number(this.#get('directory-confirmed') ?? 0)
      } catch {
        // Unread, the copy is asked again, as before it was kept.
        return undefined
      }
    },
    write: (revision) => {
      try {
        if (this.#get('name') != PLATFORM_STORE) return
        let before = Number(this.#get('directory-confirmed') ?? 0)
        this.#put('directory-confirmed', String(revision))
        this.#outlasted(before, revision)
      } catch (error) {
        // Unkept, the next incarnation asks the copy, as before it was kept.
        if (!stopped(error)) {
          caught(error, { request: 'keep confirmed directory revision' })
        }
      }
    },
  })
  #regionalHeld = new Map<number, () => void>()
  // When the copy was asked for each fence a write holds.
  #raised = new Map<number, number>()
  #regionalRoutes?: RegionalAuthority
  #bind: Bindings
  // The mover's rules (mover.ts `RULES`), and the ones whose batch failed in
  // this incarnation: those wait for the next one, which fixed code arrives
  // as.
  #rules: Rule[]
  #lensMove: Rule | null = null
  // The pass that writes each entity's privacy under this vocabulary's
  // declarations (privacy-move.ts).
  #privacyMoves: Rule[] = []
  #halted = new Set<Mark>()
  // Why this object's schema would not stand, when it would not. The rows are
  // as they were: the boot ran in one transaction and it unwound.
  #refused: string | null = null
  // When a store the runtime failed as it started (`#failed`) may start again.
  // Null for one whose schema refused, which waits for fixed code.
  #startAgain: number | null = null
  // The releases this incarnation could not select (`#select`). The store
  // serves the one before, and tries one again only as fixed code, which
  // arrives as the next incarnation.
  #unselectable = new Set<string>()
  #effects!: Effects
  #effectsReady = false
  #effectWork = new Set<Promise<void>>()
  #workingPool?: Effects
  // The text this object embeds, over the storage it was built on, how the
  // store narrows a search by a filter line, and the drains of its queue
  // (`#vectors`).
  #texts!: {
    statements: Statements
    fields: Text[]
    screen: (line: string, opts?: ReadOpts) => Raw | null
  }
  // What this app store's lexicon is read under and off (lexicon.ts): its
  // searchable fields, as fields and as one word, the text each index is
  // kept from, and the entries this incarnation has told the Lexicon. None
  // where there is no Lexicon, or the store is not an app's.
  #lexis: {
    searchable: Field[]
    fields: string
    texts: () => Iterable<string[]>
    told: Set<string>
  } | null = null
  // The planner statistics a deployment pass owed (@yaks/sqlite `analyze`),
  // a table at a time, answering how many stay owed; and whether any do, once
  // asked this incarnation (`#analyzing`).
  #analyze: (tables: number) => number = () => 0
  // One unit of the schema work a store owes past its install, admitted by
  // its estimated writes (@yaks/sqlite `maintain`): here, the first versions
  // of a store that made its first branch (`#seeding`).
  #maintain: (admit: (written: number) => boolean) => boolean = () => false
  #unanalyzed: boolean | null = null
  #host!: PluginHost
  // The write log's door (@yaks/api/receipts `door`): what this object could
  // not commit is kept beside the graph and replayed in order, one replay at
  // a time, and its hook completes each write in its batch's transaction.
  // What it reads of this object is read as it is needed: each incarnation
  // opens storage and words of its own.
  #log: Door = ((store: Store) =>
    door({
      get log() {
        return store.#writes
      },
      get vocab() {
        return store.#vocab
      },
      now: () => store.#now(),
      window: {
        refusal: () => store.ceiling.refusal(true),
        free: (body) => store.ceiling.free(body),
        stops: stopped,
      },
      ready: (request) =>
        elapsed('apply_ready_wait', () => store.#ready(request)),
      serve: (request) => store.#serve(request),
      commit: async (request, mark) => {
        if (request.headers.has(ROUTE_MEMORY)) {
          try {
            await store.#learn(request)
          } catch (error) {
            if (
              error instanceof Refused &&
              (error as Refused & { status?: number }).status != 503
            ) {
              return refuse(error)
            }
            throw error
          }
        }
        return store.#routeStanding(request, () =>
          store.#apply.apply(request, mark))
      },
      authorize: async (request) => {
        if (request.headers.has(ROUTE_MEMORY)) {
          await store.#learn(request)
        }
        await store.#routeStanding(
          request,
          () =>
            store.#apply.authorize(request),
        )
      },
      keeps: (told) => !keyed(told),
      answer: (request, response) => store.#apply.answer(request, response),
      refused: () => store.#refused,
      writer,
      arm: (at, why) => store.#arm(at, why),
      report: (e, request) => defect(e, { request, store: store.#name() }),
      stage: (name, work) => store.#stage(name, work, name != 'settle'),
      retry: Store.RETRY,
    }))(this)
  // The apply door (@yaks/api `applier`): `#route`'s `/apply`, and what the
  // write log commits each write it lands through, over the graph of the
  // incarnation that asks. `x-yak-kernel` is the platform writing about its
  // own data: the server-owned properties are admitted and @yaks/member's
  // guard stands down (`#kernelGraph`). The flag is the kernel's by
  // construction: a store is only ever reached through a request the Worker
  // builds from scratch, and door.ts `storeOf` strips the whole vouch set from
  // any request it is handed, so it can never arrive from outside.
  #applying: Applying = ((store: Store) => ({
    get graph() {
      return store.#graph
    },
    authenticate: (request) => store.#auth(request),
    read: (request) => store.#callerRead(request),
    write: (request, rows) => store.#spokenWrites(request, rows),
    trust: (request) =>
      request.headers.get('x-yak-kernel') == '1'
        ? {
          graph: store.#kernelGraph(store.#graph),
          actor: writer(request),
        }
        : undefined,
    tags: () => store.#tags(),
    authorize: (request) =>
      editing(
        policy(store.#graph.storage, { ignore: store.#staleGrant }),
        () => store.#get('app'),
        store.#auth,
        (req) => store.#vouchOf(req),
      )(request),
    log: store.#log,
  }))(this)
  #apply: Applier = applier(this.#applying)
  // The object's own memory (`yak_kv`), as this incarnation last read or
  // wrote it. Only this object writes that table, so once a word is read the
  // copy here is what the table says, and a request that asks it again costs
  // no statement. A transaction that fails forgets the copy (`#atomic`),
  // since what it wrote there rolled back.
  #kv = new Map<Word, string | null>()
  // A draft changes the Store's in-memory graph while one request prepares it.
  // Other requests and alarms wait for that request to restore the serving
  // release; ordinary requests still run together.
  #visits = 0
  #quiet: (() => void) | null = null
  #draft: Promise<void> | null = null
  #restoring = 0
  #rewound = false
  #useScope = new AsyncLocalStorage<
    {
      kernel: boolean
      administrative: boolean
      observe?: boolean
      maintenance?: boolean
    }
  >()

  #used(domain = false): void {
    let ns = this.#bind.STORE, app = this.#get('app')
    let scope = this.#useScope.getStore()
    if (
      !ns || !app ||
      this.#expires?.context ||
      storeKind(this.#get('name') ?? '') != 'app' ||
      scope?.maintenance ||
      (!domain && (scope?.administrative || scope?.kernel || scope?.observe))
    ) return
    scheduleUse(this.#bind, app, (work) => this.#ctx.waitUntil?.(work))
  }

  // A query this app's code sent in a retired spelling (T-123000): the grammar
  // reads it, and the platform store notes who still sends it. A line that does
  // not parse is the door's to refuse, not this one's.
  #spoke(line: unknown): void {
    let ns = this.#bind.STORE, app = this.#get('app')
    if (
      typeof line != 'string' || !ns || !app ||
      storeKind(this.#get('name') ?? '') != 'app'
    ) return
    let old: string[]
    try {
      old = retired(parse(line))
    } catch {
      return
    }
    if (!old.length) return
    scheduleRetired(
      this.#bind,
      app,
      old,
      (work) => this.#ctx.waitUntil?.(work),
    )
  }

  #maintenance<T>(run: () => T): T {
    return this.#useScope.run({
      kernel: true,
      maintenance: true,
      administrative: this.#useScope.getStore()?.administrative ?? false,
    }, run)
  }

  constructor(
    ctx: State,
    bind: Bindings = {},
    rules: Rule[] = RULES,
    time: Time = timeOf(bind.CLOCK),
    facetLoad: Load = load,
  ) {
    super(ctx)
    this.#load = facetLoad
    this.#time = time
    this.#born = this.#now()
    this.#ctx = ctx
    // Every bucket and queue call the Store makes, its traces, eid filter,
    // uploads and mover included, answers within its wait or the object
    // restarts (bug 9e9b3e3e). Read live, so a binding swapped in later is fenced.
    bind = fencedBindings(
      bind,
      {
        BLOBS: BUCKET_WAITS,
        MODEL_RECEIPTS: BUCKET_WAITS,
        ERRORS: QUEUE_WAITS,
      },
      clockOf(time),
      (binding) => (call, key, error) =>
        this.#stall(`${binding}.${call}`, key, error),
    )
    this.#bind = bind
    this.#rules = rules
    this.#traces = requestTraces({
      owner: this,
      package: 'workers/yak',
      now: this.#now,
      off: bind.STORE_TRACING == 'off',
      deliver: bind.ERRORS && ((rows) => {
        let queue = bind.ERRORS!, store = this.#name()
        // A trace is already complete. Queue latency must not hold the
        // response it describes. Deliver the whole capture in one send.
        this.#behind(async () => {
          try {
            await queue.send(rows)
          } catch (error) {
            defect(error, { request: 'trace delivery', store })
          }
        })
      }),
      // HTTP already carries vouched scope. Alarms/sockets can use metadata
      // planted by deploy/control, but only selected work pays for that lookup.
      scope: (request) => ({
        space: request?.headers.get('x-yak-space') ??
          (this.#started.ran ? this.#said('space') : null),
        app: request?.headers.get('x-yak-app') ??
          (this.#started.ran ? this.#said('app') : null),
      }),
      // The directory has no app scope for a tracker trace. The operator who
      // asked for this capture can still see the statement costs in its log.
      requested: (name, spans, rowsRead) => {
        if (this.#name() != PLATFORM_STORE || rowsRead < 10_000) return
        let costs = profile(({ total, statements }) =>
          console.log(
            'yak directory request rows',
            name,
            JSON.stringify({ total, statements }),
          )
        )
        for (let span of spans) {
          if (span.kind != 'sql' || span.stage != 'end') continue
          costs.observe({
            shape: span.name,
            rowsRead: span.counts?.rowsRead ?? 0,
            rowsWritten: span.counts?.rowsWritten ?? 0,
          })
        }
        costs.flush()
      },
    })
    // What this object's statements may cost before it stops until a window
    // ends (@yaks/durable-object `bounded`, refusing as defects-runtime.ts
    // `instrument` made it): its doors ask it first, so a stopped store
    // answers there (`#door`, `#write`), and a stopped alarm comes back when
    // the window ends. Named before the store's own driver, which counts
    // against it.
    this.ceiling
  }

  #started = once()
  #listing?: ReturnType<typeof storeListing>
  #listingExpiry?: Promise<Expiry | undefined>
  #startedDormant = false
  // Each kind's plan, once its facets are imported (`#prepare`), and an app
  // store's that keeps versions, under `versions`.
  #plans = new Map<string, Assembling>()
  // Whether this store's data requires @yaks/journal, which an app store's
  // first branch records (`#branches`): read once an incarnation (`#start`),
  // it is what makes the store compose `appVersionsConfig`.
  #versioned = false
  // Each branch's graph this incarnation composed (`#build`), and the doors
  // its pages reach it through (`#doorsOn`).
  #forks = new Map<number, Graph>()
  #branchDoors = new Map<number, Promise<Pages>>()
  #dormant: boolean | null = null
  #moveOnly = false
  #checking: Promise<boolean> | null = null
  #expires: Expiry | undefined

  async #ensureStarted(request?: Request): Promise<void> {
    // The refusal stands until the new start has built the graph (`#open`),
    // so nothing meanwhile reads a store half started.
    if (
      this.#refused && this.#startAgain != null &&
      this.#now() >= this.#startAgain
    ) {
      this.#startAgain = null
      this.#started.forget()
    }
    await this.#started.run(() =>
      tallying(this.#pending, async () => {
        try {
          await this.#stage(
            'start',
            () => this.#maintenance(() => this.#start(request)),
          )
        } catch (e) {
          this.#failed(e)
        }
      })
    )
    if (!this.#refused && !this.#dormant) {
      await this.#restored.run(() =>
        this.ceiling.free(() => this.#replayRewind()).catch((error) => {
          this.#restored.forget()
          caught(error, { request: 'replay app rewind', store: this.#name() })
          throw error
        })
      )
    }
  }

  // A start, a settle or a replay (lib/stage.ts) is a phase of the store's
  // trace (store_trace), and one that took a second or more says so in the
  // Workers log too, where a run nobody traced is still seen. `log` is off for
  // a settle, whose time is its replay's, already logged.
  #stage<T>(
    name: 'start' | 'settle' | 'replay',
    work: () => Promise<T>,
    log = true,
  ): Promise<T> {
    let traced = () =>
      during(
        peek(this)?.begin({ kind: 'phase', name, package: 'workers/yak' }),
        work,
      )
    if (!log) return traced()
    return timed(this.#now, traced, (ms) =>
      console.log(
        'yak store slow',
        JSON.stringify({ store: this.#name(), [name]: ms }),
      ))
  }

  #prepare(name: string): Promise<void> {
    let kind = planKind(name, this.#versioned)
    if (this.#plans.has(kind)) return Promise.resolve()
    return planned(configOf(kind), this.#load)().then((plan) =>
      void this.#plans.set(kind, plan)
    )
  }

  // The shape of this store's words, `declared` (its own `vocab.json`, as
  // held), kept with versions where its data requires them.
  #shape(declared = this.#get('vocab')): Shape {
    let name = this.#get('name') ?? ''
    return shapeOf(
      name,
      declared,
      planKind(name, this.#versioned) == 'versions',
    )
  }

  // Dormancy is object metadata. Ordinary dormant requests never open SQL;
  // an explicit mover permit authorizes only maintenance alarms.
  #awake(): boolean | Promise<boolean> {
    if (this.#dormant != null) return !this.#dormant
    if (!this.#ctx.storage.get && !this.#bind.STORE) {
      this.#dormant = false
      return true
    }
    return this.#checking ??= (async () => {
      let dormant = await this.#ctx.storage.get<boolean>?.('dormant')
      if (dormant) {
        this.#moveOnly = !!await this.#ctx.storage.get<boolean>?.('moving')
        if (this.#moveOnly) this.#dormant = true
        else await this.#sleep()
      } else this.#dormant = false
      return !this.#dormant
    })().finally(() => this.#checking = null)
  }

  async #sleep() {
    this.#dormant = true
    this.#moveOnly = false
    await suspendStore(
      this.#ctx.storage,
      this.#ctx.getWebSockets() as Closable[],
    )
  }

  // Asleep in the trash: the caller is told the call that wakes it, at the
  // address the kernel says the app has now (door.ts `Served.at`).
  #missing(request: Request) {
    let message = inTrash(request.headers.get('x-yak-at'))
    return json({ error: 'NotFound', message }, 404)
  }

  async #start(request?: Request) {
    // Opening the store writes (its key-value table, the write log, the
    // rekey, what the waking request tells it), and a ceiling's windows
    // outlive its instance: one restarted into a window it spent past its
    // writes opens free, or none of its reads is answered until the window
    // ends. The work it then joins is charged, as any other.
    await this.ceiling.free(() => this.#open(request))
    if (!this.#refused && !this.#dormant) {
      // Join this incarnation without discovering or starting work. Its own
      // writes can then persist attempts in the transaction that owes them.
      await this.#effects.work(this.#stored(this.#graph).graph, undefined, 0)
      // An alarm this object owes may have been spent by an instance that
      // died before arming the next (`#holding`). Nobody waits for it: it is
      // recovered behind the answer that woke this object, which would
      // otherwise wait on this query, the first an isolate compiles, before
      // its own (T-148354). So is the day's decision on planner statistics:
      // the alarm works off what it owes, and a store that holds no wake or
      // effect has no alarm to make it, so one analyzed at a few rows scanned
      // its tables for every probe once it held hundreds (bug 79a23127).
      let owed = new Promise<void>((turn) => setTimeout(turn, 0))
        .then(() =>
          this.#maintenance(async () =>
            this.#arm(
              earliest(
                await this.#owed(this.#now()),
                this.#analyze(0) ? this.#soon() : null,
              ),
            )
          )
        )
        .catch((e) => defect(e, { request: 'owed alarm', store: this.#name() }))
      this.#ctx.waitUntil?.(owed)
      // A lexicon not yet read is the alarm's to read, never this request's.
      if (this.#unread()) await this.#arm(this.#soon(), 'lexicon')
    }
  }

  // The store's housekeeping before it serves: its storage brought to this
  // deploy's shape, its graph built, and a copy's runs forgiven.
  async #open(request?: Request) {
    this.#listing = undefined
    this.#expires = await (this.#listingExpiry ??
      this.#ctx.storage.get<Expiry>?.('expires'))
    this.#listingExpiry = undefined
    this.#startedDormant = !!this.#dormant
    let ctx = this.#ctx
    this.#sql = driver(ctx.storage, undefined, this.#measure)
    this.#slots.raise()
    // The write log, before anything that can refuse the object: a store
    // whose graph cannot boot still keeps what it is sent (@yaks/api/log). What
    // the last incarnation set aside waits again, for this one's code.
    this.#writes.raise()
    if (!this.#dormant) {
      this.#writes.interrupted()
      this.#writes.revived()
      // A key kept as its sender said it, by code before the log named each
      // by its writer (T-166122), is named so before anything reads it.
      rekey(this.#writes, writer)
    }
    this.#reshaping()
    this.#versioned = requirements(this.#sql).includes(versions.use)
    let remembered = this.#get('name')
    let name = request?.headers.get('x-store') ?? remembered ?? ''
    if (!this.#dormant) this.#pendingRewind(name)?.catch(() => {})
    // The directory is never stopped, only told of: every door reads it, so
    // stopping it would stop the whole platform. The runtime's object is
    // spared before its first statement, by its id (defects-runtime.ts
    // `instrument`); an object whose id names nothing, as a platform in
    // memory makes them, is spared here by the name its store answers to.
    if (name == PLATFORM_STORE) this.ceiling.spare()
    else this.#paying(name)
    await this.#prepare(name)
    await this.#mutateApp('open app data', () =>
      this.#atomic(() => {
        // The waking request supplies the capabilities the first binding needs.
        // Remember them before building, rather than replacing that binding in
        // #ready when the same request teaches it its app and access mode.
        let heard = new Map(request ? this.#heard(request) : [])
        for (let [key, value] of heard) this.#put(key, value)
        this.#build()
        this.#refused = null
        told(heard, { read: (k) => this.#get(k), mode: (m) => this.#mode(m) })
      }))
    if (!this.#refused && this.#get('copied') != null) await this.#forgiven()
  }

  // What an object keeps is in the one shape a deploy takes now. A store that
  // last accepted an older one remembers it that way, and nothing converts one
  // at the door any more — so it is rewritten here, before anything above the
  // storage reads it: the vocabulary as the document (T-37546, migrate.ts
  // `documented`), and the tools with `$arg` for `{{arg}}` (migrate.ts
  // `unholed`), a JSON Schema for each argument (T-38021, migrate.ts
  // `unworded`) and each query clause in its one spelling (T-39341, migrate.ts
  // `respelled`), and each declaration its branches say once (store-schema.ts
  // `gather`). After one wake no old shape is left in the object.
  #reshaping() {
    reshapeSlots(
      (key) => this.#get(key as Word),
      (key, value) => this.#put(key as Word, value),
    )
    this.#tx(() => this.#slots.gather())
  }

  // Waking on whatever this object holds. Everything above the storage is
  // rebuilt from the remembered vocabulary, which is why a deploy is a write
  // and a reboot rather than a migration: a table the store has never seen is
  // created, a column a word grew is added, and what changed is which words the
  // graph admits. Only a word that holds nothing is dropped or retyped by
  // `prepare` (the vocab door); a text eid becoming a reference is converted
  // by schema fitting while the old rows stay in place until it succeeds.
  #boot(prepare = () => {}) {
    this.#atomic(() => {
      prepare()
      this.#build()
    })
  }

  // A transaction over this object's storage, through the driver its graph
  // reads with, so the storage beneath sees where each one begins and ends
  // (@yaks/sql `revision`, @yaks/sqlite's memory of entities).
  #tx<T extends Settled>(body: () => T): T {
    return this.#sql.tx!(body)
  }

  // One transaction over this object's storage. A failure forgets the
  // memory's copy, which may hold a word the rollback took back, and refuses
  // the object (`#failed`) unless the caller answers it another way.
  #atomic(body: () => void, failed = (e: unknown) => this.#failed(e)) {
    try {
      this.#tx(body)
    } catch (e) {
      this.#kv.clear()
      failed(e)
    }
  }

  // A write that fails forgets the memory's copy, as `#atomic` does: a commit
  // hook may have remembered a word the rollback took back. The serving fence
  // remembers the directory revision a refused write raised, and a read that
  // answered it would set the copy at a revision the directory never holds.
  #forgetting<T>(body: () => T): T {
    let forget = (e: unknown): never => {
      this.#kv.clear()
      throw e
    }
    try {
      let out = body()
      return (isPromise(out) ? out.catch(forget) : out) as T
    } catch (e) {
      return forget(e)
    }
  }

  // A store follows its vocabulary through its print, as the box does
  // (@yaks/sqlite `follow`, D-121389): a wake whose print the store recorded
  // runs no DDL, and one whose print is new adds what is missing and records
  // it. An unnamed object raises nothing yet; its first named request picks
  // its kind.
  //
  // The release before prints kept only the stamp, and a rollback can still
  // run it; it installs over whatever a print stands for. So until it can no
  // longer run, the stamp decides when the pass runs: where it is not this
  // one, the print is forgotten and the pass runs again, and where it is, a
  // print the store lacks is recorded with no pass. Each pass writes the stamp.
  //
  // What the pass leaves undone (a table whose rows do not fit, a unique index
  // they break) is answered for the caller: a wake reports it and serves the
  // shape the store holds, and a draft's deploy is refused with it. The print
  // stays unrecorded, so the next wake tries again.
  //
  // A pass that leaves nothing undone is remembered as fitted: this Worker
  // version, these words, and the stamp it left. A wake that finds all three
  // as they were renders no schema at all, and one that finds any moved (a
  // deploy, a new vocabulary, a rollback's pass) asks the print again.
  //
  // The pass is the store's to take whatever it costs, as a deploy's install
  // is (`#installDeployment`): it runs on whichever request first wakes the
  // store under a new print, opened `free` (`#start`), and an index it builds
  // over a populated table writes a row per row, once. Taken, it stops
  // nothing and is told only as a scan (@yaks/durable-object `take`).
  #schema(shape: Shape, report?: typeof defect): Error[] {
    return this.ceiling.take(() =>
      fitSchema(
        this.#sql,
        shape,
        (key) => this.#get(key as Word),
        (key, value) => this.#put(key as Word, value),
        () => this.#version(),
        report,
      )
    )
  }

  // The schema this store's file holds: its own words, and every word a
  // branch adds to them (`#branchWords`), so a draft's new component or
  // property has its table and column beside main's, which main neither
  // speaks nor writes.
  //
  // Kept on the object while main's words and the branches' stay the same:
  // since the listing reader checks this fit on every read (`#plain`), working
  // it out again parsed each branch's declaration, widened them and asked the
  // isolate's shape cache, whose few entries the isolate's other stores evict,
  // so the shape's print was rendered again too. printbound's store spent
  // 150-300 ms of CPU on each one-row read, and a page's dozen reads at once
  // queued past the gateway's deadline (bug 9e9b3e3e, 2026-12-21 16:10 UTC).
  #fittedHeld?: { said: string; shape: Shape }
  #fitted(shape: Shape): Shape {
    if (storeKind(this.#name() ?? '') != 'app') return shape
    let branches = this.#slots.branches()
    if (!branches.length) return shape
    let said = [shape.key, this.#get('vocab') ?? '{}', ...branches].join('\n')
    let held = this.#fittedHeld
    if (held?.said === said) return held.shape
    let fitted = this.#shape(JSON.stringify(widened(
      appDoc(this.#get('vocab') ?? '{}'),
      branches.map((text) => appDoc(text)),
      (name) => shape.vocab.def(name),
    )))
    this.#fittedHeld = { said, shape: fitted }
    return fitted
  }

  #fit(shape: Shape): string {
    return fitOf(this.#version(), shape.key, this.#get('schema'))
  }

  #stood(shape: Shape): boolean {
    return stands(this.#get('fitted'), this.#fit(shape))
  }

  // Whether the tables stand as this version's schema has them, though no full
  // start has fitted them under it (store-schema.ts `unmoved`). Asking renders
  // the whole schema, about 170 ms of CPU for printbound's in a new isolate, so
  // a yes is kept for the wakes after it, written once the answer has left.
  #unmoved(shape: Shape): boolean {
    let fit = this.#fit(shape)
    if (stands(this.#get('unmoved'), fit)) return true
    if (!unmoved(this.#sql, shape, (key) => this.#get(key as Word))) {
      return false
    }
    this.#slots.hold('unmoved', fit)
    this.#unwritten.add('unmoved')
    return true
  }

  #build(teachUnknown?: string) {
    let rebinding = !!this.#subs
    let ctx = this.#ctx
    this.#people.clear()
    // Which words this object speaks is a question of which object it is
    // (`vocabOfStore`). One store on the platform is the directory (the meta
    // space, T-33814); one is the git object graph (D-34943); every other
    // object is an app, and wakes with the core plus whatever its `vocab.json`
    // declared.
    let name = this.#get('name') ?? ''
    let declaration = meant(this.#get('vocab'))
    if (name == 'yourname/vale.f52dc2' && !this.#profile) {
      this.#profile = profile(
        (summary) =>
          console.log(
            'yak store rows',
            JSON.stringify({ store: name, ...summary }),
          ),
        this.#now,
      )
    }
    let observe = this.#profile?.observe
    let meta = name == PLATFORM_STORE
    // Neither of the platform's own two stores is an app, which is what the
    // app-shaped extras below are for: `task.status` is an expression over
    // words a git object graph does not have, and `vocab.json` is not a
    // sentence to say to a caller of either one.
    let shape = this.#shape()
    let { vocab, own, derived, searchable } = shape
    let fencing = fences(vocab)
    let said = fieldsSaid(worded(searchable))
    this.#lexis = this.#bind.LEXICON && !own && storeKind(name) == 'app' &&
        !name.startsWith('preview/')
      ? {
        searchable: worded(searchable),
        fields: said,
        // Only the indexes standing: a component's is made by its first
        // write (@yaks/sqlite).
        texts: () => indexedText(this.#sql, searchable, blobRead(vocab)),
        told: this.#lexis?.fields == said ? this.#lexis.told : new Set(),
      }
      : null
    this.#lensMove = lensRule(name, declaration, (path) => {
      let [comp, prop] = path.split('.')
      return prop ? !!vocab.prop(comp, prop) : !!vocab.comp(comp)
    })
    this.#privacyMoves = vocab.comp('_privacy') ? privacyRules(vocab) : []
    let drive = this.#sql = driver(ctx.storage, observe, this.#measure)
    let bytes = sqliteBlobs(statements(drive))
    let store!: ReturnType<typeof sqliteStorage>
    this.#texts = {
      get statements() {
        return store.statements
      },
      fields: texts(vocab, derived),
      screen: (line, opts) => store.screen(line, opts),
    }
    this.#analyze = (tables) => store.analyze(tables)
    this.#maintain = (admit) => store.maintain(admit, ctx.work?.seedRows)
    // The schema this object stands at is one word (`shapeOf`): a wake under
    // the same vocabulary runs no DDL at all, and a deploy that added a
    // component raises its table on the next request. Every index the
    // vocabulary declares is in it — the directory's uniques included, since
    // they are words of the composed directory vocabulary.
    //
    // An unnamed object raises nothing yet. Its first named request selects
    // the store kind before boot, so an app's tables never land in a newborn
    // directory or Git store. `#learn` rebuilds when later metadata changes.
    let fitted = this.#fitted(shape)
    let stood = this.#stood(fitted)
    let blank = !!name && installed(drive) == null
    this.#schema(fitted, defect)
    if (blank && installed(drive) != null) this.#bornMoved()
    let app = this.#get('app')
    let catalogue = app && !meta
      ? [installedProviders(() => providerRows(this.#bind))]
      : []
    // Each incarnation binds declared effects to its host capabilities.
    // An effect writes back through the kernel's own door — a new batch
    // through this graph's `apply()`, trusted — so what a letter came to is
    // journaled, cast to every open socket, and seen by whatever else is
    // watching, instead of a row a page finds on its next query (T-34044).
    // It is unsigned unless its handler signed it: a run writing on its
    // commit's behalf, such as a call a builder asks for, signs as that
    // commit's writer (@yaks/effects `Event.actor`), so the call runs as it
    // would from a tool door. `#asIs` is the same door `x-yak-kernel` and the
    // runner write through; the graph it names is whichever one this object
    // last built, which is the only one that could be committing.
    // A handler or hook that fails after its batch committed is sent to
    // the tracker rather than to the console the packages default to. Not noted in
    // this store as `#broke` does: the note is a write, and a hook that fails
    // on every write would answer it with another break, forever.
    let fx = effects(vocab, {
      write: (b) => this.#asIs(b),
      clock: clockOf(this.#time),
      singleOwner: true,
      // App effects can hold R2 ranges, parsed documents and model replies
      // across I/O. Bound them across alarm passes, including bulk imports.
      max: name && storeKind(name) == 'app' ? 4 : undefined,
      startup: 'manual',
      // How a run ended is written while this object is stopped too, so a
      // run that finished never runs again (`#ceiling`).
      free: (write) => this.ceiling.free(write),
      // A write owes its runs and the alarm starts them (`#owedEffects`):
      // none starts in the request that wrote it.
      defer: true,
      // A run cut off by a deploy runs again free; one this version's store
      // crashed under spends an attempt.
      version: this.#version() ?? undefined,
      // A builder output (2) starts a downstream builder call (3). The
      // registered tool then opens its ordinary session through the runner.
      // Keep the chain bounded, but let that owed call run. A chain of
      // builders is not: the runner writes each answer at generation zero,
      // so every step starts the count again (workflow_test.ts).
      depth: 3,
      // How many runs go at once is the pool's to judge by how promptly its
      // thread comes back (@yaks/effects pool.ts): steps of a workflow that
      // require none of each other run together (workflow_test.ts).
      nudge: () => this.#owedEffects(),
      // No request waits on the pool, so none counts its trips (hops.ts).
      apart,
      report: (error, { handler }) =>
        defect(error, { request: `effect ${handler}`, store: name }),
    })
    let handle = fx.handle.bind(fx)
    fx.handle = (handlers) =>
      handle(Object.fromEntries(
        Object.entries(handlers).map(([name, run]) => [
          name,
          // Each run is its own among what this object ran lately, apart
          // from the alarm or request that set it off.
          Object.assign((...args: Parameters<typeof run>) =>
            this.#ran(`effect ${name}`, async () => {
              await this.#holding()
              try {
                if ('maintenance' in run && run.maintenance === true) {
                  return await this.#maintenance(() => run(...args))
                }
                let result = await run(...args)
                this.#used(true)
                return result
              } catch (e) {
                // The runtime's own internal error is outside this handler, so
                // the pool tries it again and reports it only if it persists:
                // a minute apart, so its tries outlast a deploy moving the
                // objects it calls, which can refuse them for minutes. A call
                // refused as too deep took the depth of a request in flight
                // beside it (`looped`), and the next alarm makes it at the
                // store's own.
                if (opaque(e)) {
                  throw Object.assign(e, { retry: { after: Store.RETRY } })
                }
                if (looped(e)) {
                  throw Object.assign(e as Error, {
                    retry: { after: LOOPED_WAIT },
                  })
                }
                throw e
              }
            }), run),
        ]),
      ))
    // Where the directory keeps a connection's credential (vault.ts). A key
    // comes out of a write before anything else reads it, and is sealed once
    // the write commits, by the same plugin; an app's store keeps none.
    let kind = planKind(name, this.#versioned), config = configOf(kind)
    let observed = workerAnatomy(config)
    let host!: PluginHost
    // Keep one env for the directory's key cache. The local door is ready
    // once the store can run its effects and jobs.
    let local = () => this.#meta
    let directory = {
      get META() {
        return local()
      },
    }
    let env = meta ? overlaid(this.#bind, () => directory) : this.#bind
    let kernelGraph: Graph | undefined
    let kernel = () => kernelGraph ??= this.#kernelGraph(host.graph)
    let context = () => this.#expires?.context
    let at: Stored = {
      ...this.#stored(this.#graph),
      // Only the directory keeps the platform's schedules and runs its jobs.
      ...meta
        ? { job: (name: string, row: Bound) => job(env as Env, name, row) }
        : {},
      get context() {
        return context()
      },
      env,
      get graph() {
        return kernel()
      },
    }
    if (at.app && !meta) {
      // Bind on the first model effect, not while serving a release's files.
      at.appModels = lazy(async () =>
        (await import('./models.ts')).appModels(at)
      )
    }
    let plan = this.#plans.get(kind)!(wordsOf(shape))
    // A store refuses a composition that lacks a plugin its data requires
    // (@yaks/host `meet`), and a named one records each plugin the rows this
    // composition writes will need. Asked where the fit moved, since a fit
    // this Worker made already did both.
    if (!stood) {
      let held = requirements(drive)
      meet(config, held)
      try {
        if (name) {
          requires(
            drive,
            plan.required.filter((p) => !held.includes(p)),
          )
        }
      } catch (e) {
        defect(e, { request: 'schema requirements', store: name })
      }
    }
    // The commands the manifest declares, told to the anatomy with what the
    // runner binds of them.
    let commanded = () => {
      let declared = readTools(this.#get('tools') ?? '{}')
      observed.commands(declared, () => host.runner.tools)
      return declared
    }
    // What each plugin is given beside its configured options, the store's
    // own given `stored`.
    let optionsOf = (stored: Stored): Lend => {
      let lend = lends(stored)
      return (plugin, options) => {
        if (plugin == '@yaks/mail') {
          return {
            ...options,
            domain: apex(this.#bind),
            from: () => this.#get('mail'),
            // The owner's copy (directory `bcc`), which also turns on
            // `mail_copy`: a change rebuilds (app-serving-authority.ts).
            bcc: [this.#get('bcc')].filter((a): a is string => !!a),
          }
        }
        if (plugin == '@yaks/forms') return { ...options, ...formsOptions(at) }
        if (plugin == '@yaks/face') {
          return {
            ...options,
            access: this.#faces,
            clock: clockOf(this.#time),
          }
        }
        if (plugin == '@yaks/rtc') {
          return { ...options, realtime: realtimeOf(this.#bind) }
        }
        return lend(plugin, options)
      }
    }
    // What the store's storage is opened with, main's and each branch's.
    let opened = {
      // A number is @yaks/id's, and only the platform's own stores loaded it
      // (vocab.ts): the directory's memories are ordered by the number it
      // minted, while an app's entities are pointed at by the eid its client
      // minted and never by a number, so nothing mints one for them.
      number: numbered(vocab),
      counts: 'lazy' as const,
      report: (error: unknown) =>
        defect(error, { request: 'store', store: name }),
      // A body is stored as its address (@yaks/blob `store: "blob"`), so the
      // reads and the `doc_value` view resolve it as prose. The FTS schema
      // receives the same resolution, keeping hashes out of the index
      // (T-33978).
      derived,
    }
    // Each branch's graph, composed the first time a door names it: this
    // store's plan over a driver of its own reading the branch (@yaks/sqlite
    // `moded`, one mode a driver), each plugin bound to it, and no effect
    // run, since nothing outside the branch acts on what it holds until it
    // is merged. Its writes still grow the file, so they are weighed; they
    // rouse no wake, embed no text and keep no keyed answer of main's.
    // Its pages observe commits through the branch's subscription registry.
    let forks = this.#forks = new Map<number, Graph>()
    this.#branchDoors = new Map()
    let onBranch: Stored = Object.assign(Object.create(at) as Stored, {
      rouse: (bundles: Bundle[]) => Promise.resolve(bundles),
      embed: (bundles: Bundle[]) => bundles,
      tell: undefined,
      log: { name: 'yak/log', hooks: {} },
    })
    // A branch a draft gave words of its own (`#branchWords`) speaks them,
    // under the plan they assemble; any other speaks main's.
    let forked = (id: number): Graph => {
      let made = forks.get(id)
      if (made) return made
      let mode = branchOf(drive, id)
      if (!mode) throw new Refused(`no branch ${id}`)
      let said = this.#slots.said(id)
      let words = said ? this.#shape(said) : shape
      let planned = said ? this.#plans.get(kind)!(wordsOf(words)) : plan
      let quiet = effects(words.vocab, {
        write: () => Promise.reject(new Error('a branch runs no effects')),
        singleOwner: true,
        startup: 'manual',
        defer: true,
      })
      let bound = planned.bind({
        options: optionsOf(onBranch),
        host: { ...lending, duties: () => Promise.resolve() },
        storage: (_host, extend, _words, history) =>
          moded(driver(ctx.storage, observe, this.#measure), words.vocab, {
            ...opened,
            number: numbered(words.vocab),
            derived: words.derived,
            over: (layout) => words.overFor(layout),
            history: history!,
            extend,
          }, mode),
        extend: (host) => [
          snapshotSearch(
            words.searchable,
            () => storageStatements(host.storage),
            words.derived,
          ),
          semantic(statements(drive), null, {
            image: () => this.#faceReads.getStore(),
          }),
        ],
        effects: () => quiet,
        graph: (options) =>
          graph({
            ...options,
            plugins: [
              ...options.plugins ?? [],
              ...catalogue,
              ...app
                ? [
                  sessionAccess(
                    app,
                    (actor) => this.#authority(actor),
                    options.vocab,
                  ),
                ]
                : [],
            ],
            clock: clockOf(this.#time),
            report: (error, { phase, plugin }) =>
              defect(error, {
                request: `branch ${plugin} ${phase}`,
                store: name,
              }),
          }),
        unobserved: true,
      })
      forks.set(id, made = bound.host.graph)
      return made
    }
    // What the store lends its plugins, main's graph and each branch's.
    let lending = {
      ...lent(app ?? name, bytes),
      vault: vaultOf(this.#bind),
      senders: {
        worker: metering(
          this.#bind,
          () => this.#get('mail'),
          outgoing(env, mailTags(name)),
          () => ({ app: this.#get('app'), space: this.#get('space') }),
        ),
        // The platform's own letters, which only the directory sends
        // (config.ts): unmetered, from the platform's address or a space's
        // Operator's.
        platform: platformPost(env),
      },
      texters: {
        worker: appTexter(
          env as Env,
          () => this.#get('phone'),
          () => this.#get('space'),
          () => this.#get('app'),
        ),
        ...meta
          ? {
            platform: (() => {
              let phone = async () => {
                let [{ phoneAt }, { inStore }, { Unsent }] = await Promise.all([
                  import('./phones.ts'),
                  import('./facets/directory-effects.ts'),
                  import('@yaks/host/senders'),
                ])
                let phone = await phoneAt(env as Env, undefined, inStore(at))
                if (!phone) throw new Unsent('waiting for a configured phone')
                return phone
              }
              return {
                send: async (text: import('@yaks/phone').Text) =>
                  await (await phone()).send(text),
                went: async (
                  text: import('@yaks/phone').Text,
                  since: string,
                ) => await (await phone()).went?.(text, since) ?? null,
              }
            })(),
          }
          : {},
      },
      // An app's chat messages, posted by its connection's bot into that
      // connection's server alone (chat.ts).
      chatters: appChatters(this.#bind as Env, () => ({
        space: this.#get('space'),
        app: this.#get('app'),
      })),
      duties: async () => {
        await this.#effects.work(this.#stored(this.#graph).graph)
      },
      end: () => {
        throw new Error('a store does not host processes')
      },
      report: (error: unknown, context?: Partial<Reported>) =>
        defect(error, {
          request: context?.during?.request ?? 'plugin',
          store: name,
        }),
      meaning: ranking(() => this.#embedder(), this.#texts),
    }
    let composed = plan.bind({
      observed: observed.composition,
      options: optionsOf(at),
      host: lending,
      storage: (_host, extend, _words, history) => {
        store = sqliteStorage(
          drive,
          vocab,
          {
            ...opened,
            // The versions an app store keeps once it made a branch (config.ts
            // `versions`), its live rows taken as their first a page at a
            // time by its alarm (`#seeding`).
            ...history ? { history, paced: true } : {},
            schemaReady: () =>
              this.#stood(fitted) || printed(drive, fitted.print),
            // A component's search index and queue triggers are made with its
            // table, by the write that first names it.
            over: (layout) => fitted.overFor(layout),
            extend,
            ...(vocab.comp('_tx')
              ? { backed: journalBacked(vocab, derived) }
              : {}),
          },
        )
        return store
      },
      extend: () => [
        search(searchable, drive),
        semantic(statements(drive), { model: SPACE }, {
          fields: this.#texts.fields,
          image: () => this.#faceReads.getStore(),
        }),
      ],
      effects: () => fx,
      operations: (made) => {
        if (!app || !env.STORE || storeKind(name) != 'app') return {}
        let graph = this.#kernelGraph(made.graph)
        let caller = async (actor: Actor | undefined) => {
          let dir = this.#directory()
          let held = await dir.appAt(app)
          if (!held || held.app.trashed || held.space.trashed) {
            throw new Refused('The app is unavailable.')
          }
          let authority = this.#authority(actor)
          let person = runsAs(app, actor, authority?.person, false)
          let level = person == app
            ? 'editor' as const
            : person && !authority?.visit
            ? await dir.role(held.space, person) ??
              (await dir.grant(held.app, person))?.access ?? null
            : null
          return { held, person, level }
        }
        return {
          fetch: async (args, context) => {
            let { actor, id } = context
            let { held, person, level } = await caller(actor)
            let { space, app: target } = held
            let base = appUrl(space, target, env)
            let mail = new URL('api/mail/send', base).href
            let fetch = fetchEffect(
              async (req) => {
                if (req.url == mail) {
                  if (!mayWrite(level)) {
                    throw new Refused('Sending mail requires an app editor.')
                  }
                  return mailRequest(
                    req,
                    mailbox(space, target, env),
                    lending.senders.worker,
                    id,
                  )
                }
                return await fromApp(
                  req,
                  env as Env,
                  { app, person, level },
                  async (asked) => {
                    if (!mayWrite(level)) {
                      throw new Refused(
                        'Calling as the app requires an app editor.',
                      )
                    }
                    let api = new URL('api/', base)
                    let at = new URL(asked.url)
                    if (
                      env.SESSION_SECRET && at.origin == api.origin &&
                      at.pathname.startsWith(api.pathname) &&
                      !asked.headers.has(GRANT)
                    ) {
                      let headers = new Headers(asked.headers)
                      headers.set(
                        GRANT,
                        await owning(env.SESSION_SECRET, name, target),
                      )
                      asked = new Request(asked, { headers })
                    }
                    return boundService(
                      env.APPS,
                      (await import('./apps.ts')).fetch,
                      env as Env,
                    ).fetch(asked)
                  },
                )
              },
              env.BLOBS
                ? async (response, limit) => {
                  let file = await fileUpload(
                    env as Env,
                    space,
                    target,
                    { query: async (line) => await graph.read(line as Line) },
                    bodyOf(response),
                    response.headers.get('content-type') ??
                      'application/octet-stream',
                    '',
                    undefined,
                    { limit },
                  )
                  await graph.apply(file.bundles, { trusted: true })
                  return {
                    blob: file.sha,
                    size: file.bytes,
                    url: new URL('api/blob/' + file.path, base).href,
                  }
                }
                : made.artifacts,
            )
            return await fetch(args, context)
          },
          ...workspaceEffects(graph, async (workspace, actor, run) => {
            let { held, level } = await caller(actor)
            if (!mayWrite(level)) {
              throw new Refused('Workspace access requires an app editor.')
            }
            let [row] = await graph.get([workspace], [
              'workspace',
              'released',
            ])
            if (!row?.workspace || row.released) {
              throw new Refused('Workspace is unavailable.')
            }
            return await storeWorkspace(
              env as Env,
              held.space,
              app,
              (port) => run(recordedWorkspace(graph, workspace, port)),
            )
          }),
        }
      },
      branches: (made) => {
        let kept = made.storage.branches
        if (!kept) return undefined
        return {
          make: async () => await kept.make(),
          list: async (trash) => await kept.list(trash),
          restore: async (id) => await kept.restore(id),
          changes: async (id) => await kept.changes(id),
          drop: async (id) => {
            forks.delete(id)
            await kept.drop(id)
            this.#unbranch(id)
          },
          on: (id) => Promise.resolve().then(() => forked(id)),
        }
      },
      graph: (options) => {
        let g = graph({
          ...options,
          clock: clockOf(this.#time),
          observing: (effects) => {
            let revision = this.#copyBatch.getStore() ??
              this.#copyWrite.getStore()
            if (revision != null) this.#turns.committed(revision)
            return effectsTimed(effects)
          },
          ...meta
            ? { apart: directoryApart((work) => this.#ctx.waitUntil?.(work)) }
            : {},
          report: (error, { phase, plugin }) =>
            defect(error, { request: `${plugin} ${phase}`, store: name }),
          ...(own ? {} : {
            teach: teachUnknown ??
              (() => teach(this.#bind, undefined, this.#released())),
          }),
          plugins: [
            ...(meta && this.#bind.SERVING_COPY
              ? [{
                name: 'yak/serving-fence',
                hooks: {
                  // What an UNREAD write deletes, cascades included, is read
                  // while it stands.
                  precondition: hook(
                    ['$delete', TOMBSTONE],
                    (bundles, tx, _err, context) => {
                      let at = context?.transaction
                      let gone = killed(bundles)
                      if (
                        !at || !gone.length ||
                        this.#copyWrite.getStore() !== UNREAD
                      ) return bundles
                      return after(
                        doomed(tx, vocab, gone),
                        (all) =>
                          after(tx.get(all), (rows) => {
                            if (fencing.unheld(rows)) {
                              this.#unheld.set(at, new Set(all))
                            }
                            return bundles
                          }),
                      )
                    },
                  ),
                  commit: (
                    bundles: Bundle[],
                    _tx: unknown,
                    _err: unknown,
                    context?: HookContext,
                  ) => {
                    // A mover's retired vocabulary has its own graph, sharing
                    // these hooks and the synchronous batch's serving fence.
                    let revision = this.#copyBatch.getStore() ??
                      this.#copyWrite.getStore()
                    if (revision === -1) return bundles
                    if (
                      revision === HOLD && unfenced(fencing, bundles, true)
                    ) {
                      return bundles
                    }
                    if (revision === UNREAD || revision === HOLD) {
                      let read = context?.transaction &&
                        this.#unheld.get(context.transaction)
                      let rest = bundles.filter((b) => !read?.has(b.entity.eid))
                      if (unfenced(fencing, rest)) return bundles
                      let named = rest.flatMap((b) =>
                        deleted(b) ? ['$delete'] : comps(b).map(([n]) => n)
                      )
                      throw new Unraised(
                        `An unfenced write committed ${named}`,
                      )
                    }
                    if (
                      revision == null ||
                      revision < Number(this.#get('directory-revision') ?? 0)
                    ) {
                      throw new Unfenced()
                    }
                    // A rule can write more than its request named. What may
                    // withdraw access commits only once the copy has dropped
                    // its earlier answers.
                    if (
                      this.#keeping.has(revision) && !fencing.keeps(bundles)
                    ) {
                      throw new Unraised(
                        'A write that may withdraw access kept earlier answers',
                      )
                    }
                    this.#put('directory-revision', String(revision))
                    this.#fenceCommitted(revision, fenceWords(vocab, bundles))
                    // The transaction commits synchronously from here, so
                    // the write holds its fence no longer, though its
                    // effects may run on for a while (directory-copy.ts).
                    this.#releasedFence(revision)
                    return bundles
                  },
                },
              }]
              : []),
            ...(!meta && app && this.#bind.SERVING_COPY
              ? [{
                name: 'yak/app-serving-fence',
                hooks: {
                  commit: (bundles: Bundle[]) => {
                    if (
                      !this.#appCopy() || this.#copyBatch.getStore() != null
                    ) {
                      return bundles
                    }
                    let at = this.#copyWrite.getStore()
                    // A dry run commits nothing, so it holds no fence.
                    if (at === -1) return bundles
                    if (at == null) {
                      throw new Unraised('App write needs its serving fence')
                    }
                    if (at <= this.#committed()) {
                      throw new Unfenced('App write')
                    }
                    this.#put('app-copy-revision', String(at))
                    this.#turns.released(at)
                    return bundles
                  },
                },
              }]
              : []),
            ...options.plugins ?? [],
            ...catalogue,
            // The Store lends the caller's standing.
            this.#vouching,
            ...(meta
              ? [
                using(() => !this.#useScope.getStore()?.administrative),
                connectionAccess(
                  (actor) => this.#authority(actor)?.person ?? actor.by ?? null,
                  PLATFORM_SPACE,
                ),
              ]
              : []),
            ...(app
              ? [
                this.#guarding(app, vocab, meant(this.#get('vocab'))),
                sessionAccess(app, (actor) => this.#authority(actor), vocab),
              ]
              : []),
            ...(!meta && app ? [this.#posting()] : []),
            {
              name: 'yak/names',
              hooks: {
                effect: (bundles) => {
                  for (let b of bundles) this.#people.delete(b.entity.eid)
                  return bundles
                },
              },
            },
          ],
        })
        // Trusted plugin writes use the same kernel boundary as store bookkeeping.
        let trusted = <T>(opts: ApplyOpts | undefined, body: () => T): T => {
          let was = this.#kernelling
          if (opts?.trusted) this.#kernelling = true
          try {
            return body()
          } finally {
            this.#kernelling = was
          }
        }
        let apply = g.apply, admit = g.admit, book = g.book
        if (!meta && app && this.#bind.SERVING_COPY) {
          g.book = (...args) =>
            this.#mutateApp('book app data', () => {
              let written = book(...args)
              if (isPromise(written)) {
                throw new Error('App bookkeeping must be synchronous')
              }
              return written
            })
        }
        g.apply = (bundles, opts) => {
          applyOptions(opts)
          let run = () =>
            this.#forgetting(() => trusted(opts, () => apply(bundles, opts)))
          if (!meta) {
            if (
              !app || opts?.branch != null ||
              this.#copyBatch.getStore() != null
            ) return run()
            // A dry run rolls back before its commit, so it takes no fence;
            // its commit hooks still run when a plugin can't rehearse it.
            if (opts?.check) return this.#copyWrite.run(-1, run)
            let copy = this.#appCopy()
            let fenced = () => {
              let copy = this.#appCopy()
              if (!copy) return Promise.resolve(run())
              return this.#fenced(
                copy,
                (at) => this.#copyWrite.run(at, run),
                fenceWrite(vocab, bundles),
              )
            }
            return copy ? fenced() : refenced(run, fenced)
          }
          let under = (revision: number) => this.#copyWrite.run(revision, run)
          let batch = this.#copyBatch.getStore()
          if (batch != null) return under(batch)
          let copy = opts?.check ? undefined : this.#copy()
          if (!copy) return under(-1)
          // Effects may themselves write the directory and acquire a newer
          // fence. Only explicit synchronous mover batches reuse an epoch.
          let raise = (standing: boolean) =>
            this.#fenced(
              copy,
              async (at) => {
                if (standing) this.#keeping.add(at)
                try {
                  return await under(at)
                } finally {
                  this.#keeping.delete(at)
                }
              },
              fenceWrite(vocab, bundles),
              standing,
            )
          // A write that commits more than it names may withdraw access.
          let strict = () => raise(false)
          let fence = async () =>
            !decided(bundles) && fencing.keeps(bundles)
              ? await refenced(() => raise(true), strict)
              : await strict()
          // A write no authorization reads raises no fence (`unfenced`), and
          // one decided inside raises it as foreseen (`deciding`). Either
          // raises it once it turns out to.
          let unraised = () => refenced(() => under(UNREAD), strict)
          let unread = () =>
            deciding(bundles)
              ? after(
                foreseeing(bundles, opts?.trusted),
                (raises) => raises ? strict() : unraised(),
              )
              : unraised()
          // Whether what a batch's requests decide names what a copied line
          // does, as foreseen. A foresight that fails foresees nothing: the
          // write decides again, and says why.
          let foreseeing = (b: Bundle[], trusted?: boolean) => {
            let raises = (decided: Bundle[]) => {
              let kept = decided.filter((d) => !deleted(d))
              if (!unfenced(fencing, kept)) return true
              let gone = killed(decided)
              return !!gone.length &&
                after(g.get(gone), (rows) => !fencing.unheld(rows))
            }
            try {
              let out = after(foreseen(g, b, trusted), raises)
              return isPromise(out) ? out.catch(() => false) : out
            } catch {
              return false
            }
          }
          let gone = killed(bundles)
          if (unfenced(fencing, bundles.filter((b) => !deleted(b)))) {
            if (!gone.length) return unread()
            return after(
              g.get(gone),
              (rows) => fencing.unheld(rows) ? unread() : fence(),
            )
          }
          if (fencing.hold(bundles)) {
            return refenced(() => under(HOLD), strict)
          }
          return fence()
        }
        g.admit = (bundles, opts) => {
          let run = () => trusted(opts, () => admit(bundles, opts))
          return meta || app ? this.#copyWrite.run(-1, run) : run()
        }
        return g
      },
      ready: (made) => {
        host = made
      },
      // The app's commands, beside its plugins' tools, made again when a
      // deploy moves the manifest they come from (T-37605). A call is a row
      // here (what was asked, the claim while it runs, and the answer beside
      // it), so a call wearing a wake is work asked for later, and nothing
      // outside this object has to be awake for it. The generic graph tools
      // are not among them: a caller reaches this graph through its doors.
      tools: {
        package: 'worker/store',
        generic: false,
        revision: () => this.#get('tools') ?? '{}',
        offer: (made) => this.#commands(made.graph, commanded()),
      },
      // A call is recorded as the store's own bookkeeping (`#asIs`); one in
      // a transcript is the transcript runner's, run in the order its model
      // asked (@yaks/session, models.ts).
      // Its claims name this incarnation, and any other holder is over: one
      // object runs at a time, so a claim an earlier incarnation left
      // `running` (evicted, reset, cut off by a deploy) has nobody coming
      // back to finish it, and is taken again (`#calls`).
      calls: (made) => ({
        records: this.#records(made.graph, app),
        takes: (call) => !call.entry,
        report: (error) => void this.#broke('tool', error),
        owner: this.#incarnation,
        gone: (holder) => holder != this.#incarnation,
      }),
    })
    host = this.#host = composed.host
    let g = host.graph
    observed.graph(g.plugins)
    // The object's own clock (D-37562). A `wake` row says when something is
    // owed; the runtime's one alarm is how this object comes back for it. A
    // write that moves a wake arms the alarm, `alarm()` fires what is due, and
    // the tick's own write of the next instant arms it again — so a store
    // holding no schedule sleeps, and one holding a schedule needs no
    // heartbeat to keep it. Every store has this, the directory included: its
    // sweeps are wake rows like anybody's.
    let wakeRegistered = observed.registration('worker/store', fx)
    fx.on('wake', {
      doc: 'arm this object for the wake a write just moved',
      created: (e) => this.#armAt(e.comp?.at),
      changed: { at: (e) => this.#armAt(e.comp?.at) },
    })
    fx.on('snoozed', {
      doc: 'arm this object for the time a snooze ends',
      created: (e) => this.#armAt(e.comp?.until),
      changed: { until: (e) => this.#armAt(e.comp?.until) },
    })
    if (this.#get('name') == PLATFORM_STORE) {
      fx.on('chat_dm', {
        created: (e) => this.#armAt(e.comp?.until),
        changed: { until: (e) => this.#armAt(e.comp?.until) },
      })
    }
    wakeRegistered()
    // The app's own commands are run by the host's runner (`#commands`), and
    // the calls nobody waits on by the two effects @yaks/tools declares, which
    // the assembly handles: a page writes a `call` wearing a `wake{at}`, the
    // object comes back at that instant, the firing makes the second hold,
    // and the answer lands beside the ask, once this store's pool works the
    // run (`#workingEffects`).
    commanded()
    observed.effects(fx.slots())
    this.#effectsReady = true
    this.#effects = fx
    // Calls an earlier incarnation left claimed are taken up by the alarm
    // (`#works.calls`), which nothing else may have armed. Only a store
    // holding one arms it: an idle store still sleeps. It looks among the
    // calls still open (@yaks/tools `OPEN`), never the ones that ended: a
    // store whose schedule fires every minute holds 100,000 of those
    // (bug 8c264d7a).
    if (!this.#recovered && storeKind(name) == 'app') {
      this.#ctx.waitUntil?.(
        Promise.resolve(
          g.read(line`${sub(OPEN)}&.execution.state=running&.limit=1`),
        )
          .then((held) =>
            held.length ? this.#arm(this.#soon(), 'calls') : undefined
          )
          .catch((e) =>
            defect(e, { request: 'call recovery arm', store: name })
          ),
      )
    }
    this.#conditionalWakes = undefined
    this.#vocab = vocab
    this.#personal = personalsIn(vocab)
    shareChannel(g, this)
    this.#graph = g
    this.#anatomy = observed
    // One per incarnation, like the graph: directory.ts seeds once per Meta.
    // Its own writes are not writes reaching it, so they skip the log (and
    // never wait on a replay they may be part of). Each call waits a turn, so
    // a job asking read after read lets every door waiting on the directory in
    // between (@yaks/durable-object `yielding`).
    this.#meta = metaOf(
      doorOf(
        yielding(
          async (req) => await this.#ready(req) ?? this.#serve(req),
          yielded,
        ),
        PLATFORM_STORE,
      ),
    )
    let subs = subscriptions(g, {
      ...this.#time,
      refused: (error, query) => this.#mistook(error, query),
      readWindow: storeKind(this.#name() ?? '') == 'app'
        ? this.#subscriptionPages
        : undefined,
      yieldRecovery: own ? undefined : yielded,
    })
    this.#subs = subs
    // A relayed arrival rouses the wakes it makes hold once the registry has
    // released, with nobody waiting on it: work past the message's answer,
    // held by the runtime like the rest (`waitUntil`). The registry reports
    // its failure.
    subs.observe((bundles) => {
      let roused = this.#rouse(bundles)
      this.#ctx.waitUntil?.(roused.catch(() => {}))
      return roused
    })
    // The one `Authenticate` (T-33813). The app is read at request time — the
    // object may learn which app it holds from the request being answered —
    // and the mode with it, so a store told its access changed follows the
    // new word without a reboot.
    this.#auth = authenticating(
      policy(g.storage, { ignore: this.#staleGrant }),
      () => this.#get('app'),
      (v) => {
        if (!this.#rememberedVouch.getStore()) this.#vouch(v)
      },
      (req) => this.#vouchOf(req),
    )
    ;({
      live: this.#live,
      route: this.#route,
      reading: this.#reading,
      afar: this.#afar,
    } = this.#pages(g, subs, own, this.#socketsOn(null), this.#applying))
    if (this.#told('borrowers').length || this.#told('operators').length) {
      this.#feed()
    }
    // Attach inherited sockets to the new registry when it is built, so
    // socket events can reach one another. Static snapshots deferred on a
    // cold start may use other Stores. Restore them outside the HTTP path.
    let live = this.#live
    let defer = !rebinding || !own
    let restored = this.#dormant ? undefined : apart(() => live.wake(defer))
    this.#pageWatchesReady = restored
    if (!this.#dormant && (isPromise(restored) || defer)) {
      let kept = apart(async () => {
        await restored
        if (defer) {
          await yielded()
          while (this.#draft) await this.#draft
          if (live == this.#live) await live.wake()
        }
      }).catch((error) =>
        defect(error, { request: 'socket restore', store: name })
      )
      this.#ctx.waitUntil?.(kept)
    }
  }

  // What a page reaches of one graph, main's or a branch's: its sockets over
  // `subs`, held on `at`, and its write and read doors, each through `g`.
  #pages(
    g: Graph,
    subs: Subs,
    own: boolean,
    at: Hibernation,
    applying: Applying,
    branch?: number,
  ) {
    let name = this.#name() ?? ''
    let spared = screened((w) => !!g.vocab.comp(w), own)
    // The lines naming a word another app homes are answered across those
    // homes (`#lending`), and asked again on each commit here and on each
    // home's word (`/heard`), which this graph's raw feed says first.
    let fed = false
    let feed = () => {
      if (fed) return
      fed = true
      subs.open(
        (frame) => {
          if (!frame.bundles?.length) return
          let heard = afar.watching() ? afar.hear() : undefined
          if (heard) this.#ctx.waitUntil?.(heard)
          if (branch == null) this.#herald()
        },
        'news',
        true,
      )
    }
    let afar = this.#lending(branch, feed)
    if (branch == null) this.#feed = feed
    let local = policy(g.storage, { ignore: this.#staleGrant })
    let watching = beside(
      this.#naming(subs, spared),
      afar,
      (line) => borrows(line, this.#uses()),
    )
    let directory = branch == null && name == PLATFORM_STORE
    if (directory) {
      let pending = computed(g, {
        yieldRecovery: yielded,
        // Lines a door reads something else again on (reach.ts `rereading`):
        // commits asked about together may leave one as it was last said,
        // after the door read what they made between.
        signals: (line) => movedSpace(line) != undefined || line == GRANTS,
        affects: (bundles) => {
          let changes = personChanges(bundles)
          let apps = changes.scopedApps.length
            ? g.get(changes.scopedApps, ['app'])
            : []
          let credentials = changes.credentials.length
            ? g.get(changes.credentials, ['connection'])
            : []
          return after(
            together([
              apps,
              credentials,
              presenceWatches(g.read, changes.presence),
            ]),
            ([rows, credentials, friends]) => {
              let spaces = new Set(
                rows.map((b) => refOf((b.app as Comp)?.space)),
              )
              let owners = new Set(
                credentials.map((b) => refOf((b.connection as Comp)?.owner))
                  .filter((owner) => owner != null),
              )
              return (line, read) =>
                changes.affects(line, spaces, {
                  owners,
                  person: read?.person,
                }) ||
                friends(line, read)
            },
          )
        },
        clock: clockOf(this.#time),
        hold: (work) => this.#ctx.waitUntil?.(work),
        readBatch: () => {
          // Several tabs and views can ask for the same seats during a
          // refresh. Share their snapshot within this batch and read again
          // if a write lands while the views are being composed.
          let rowsFor = async (q: Line) => {
            let at = this.#committed()
            let rows = await g.read(q) as DirectoryRow[]
            return rows.map((row) => ({ ...row, policy: { revision: at } }))
          }
          let version: number | undefined
          let answers = new Map<Line, ReturnType<typeof rowsFor>>()
          let dir = directoryRows({
            query: (q) => {
              let current = revision(this.#sql, 'data')
              if (version !== current) {
                version = current
                answers.clear()
              }
              let answer = answers.get(q)
              if (!answer) {
                answer = rowsFor(q)
                answers.set(q, answer)
              }
              return answer
            },
            apply: async (rows) => await g.apply(rows, { trusted: true }),
            whereabouts: (people) => this.#pageWhereabouts(g, people),
          })
          // What these lines take from outside the graph (a domain's DNS and
          // its certificate) is read as a page loads and kept through this
          // object's sleep, so a write elsewhere redraws without asking.
          let shelf: Shelf = {
            get: <T>(key: string) =>
              this.#ctx.storage.get<T>?.(`outside:${key}`),
            put: (key, value) =>
              this.#ctx.storage.put?.(`outside:${key}`, value),
          }
          return async (line, read, _writer, load) => {
            if (!read?.person) return []
            let recall = recallFrom(shelf, load)
            if (spaceLine(line)) {
              let { spaceRows } = await import('./space-pages.ts')
              let env = this.#bind as Env
              return await spaceRows(env, dir, read.person, line, recall)
            }
            if (line != UPDATE_WAITING) {
              let { personRows } = await import('./side.ts')
              return await personRows(
                dir,
                read.person,
                line,
                this.#bind as Env,
                { recall },
              )
            }
            let { updatesDesk } = await import('./updates.ts')
            let { waitingSeats } = await import('@yaks/platform/updates-across')
            return (await waitingSeats(
              updatesDesk(this.#bind as Env, dir),
              read.person,
            ))
              .map(({ bundle }) => bundle)
          }
        },
        tags: { request: 'directory read of a person' },
      })
      this.#friendsWatch = pending
      watching = beside(
        watching,
        pending,
        personLine,
      )
    }
    let live = sockets(
      watching,
      at,
      (error) => defect(error, { request: 'socket restore', store: name }),
      {
        deferStatic: true,
        read: (read, writer) => {
          // The reach's kernel-only directory socket opens without a writer.
          if (directory && !writer) return read ?? {}
          let actor = writer?.actor
          let authority = this.#authority(actor)
          return {
            ...read,
            ...appReader({
              person: read?.person ?? authority?.person ?? actor?.by ?? null,
              via: authority?.via ?? (actor?.via && instrumentEid(actor.via)) ??
                null,
              level: authority?.roles
                ? this.#roleLevel(authority.roles)
                : authority?.level ?? null,
              roles: authority?.roles,
              browsers: authority?.browsers,
              passes: authority?.passes,
            }),
            administrative: false,
          }
        },
        authorize: (read, writer, held) =>
          directory && !writer ? !!read?.person : this.#socketStanding(
            local,
            read?.person ?? null,
            writer?.actor,
            held,
          ),
      },
    )
    let read = (request: Request) => this.#callerRead(request)
    let route = api({
      ...applying,
      graph: g,
      subs,
      list: appListing({
        vocab: g.vocab,
        read,
        // The live index cannot supply a draft's ranks or snippets.
        found: branch == null
          ? (text, opts, limit) => this.#found(text, opts, { limit })
          : undefined,
        speak: this.#speak,
      }),
    })
    let reading = appRead({
      graph: g,
      vocab: g.vocab,
      route,
      authenticate: this.#auth,
      read,
      own,
      spoke: (line) => this.#spoke(line),
      trusted: () => this.#kernelGraph(g, branch),
      taught: (answer) => this.#taught(answer, g.vocab),
    })
    return { graph: g, subs, live, route, reading, afar }
  }

  // The sockets of a branch (`tagOf`), or main's, the untagged, as the
  // runtime holds them.
  #socketsOn(id: number | null): Hibernation {
    let ctx = this.#ctx
    return {
      storage: ctx.storage,
      waitUntil: (work) => ctx.waitUntil?.(work),
      acceptWebSocket: (ws, tags) => {
        if (id == null) return ctx.acceptWebSocket(ws, tags)
        let held = ws.deserializeAttachment() as object | null
        ws.serializeAttachment({ ...held, branch: id })
        ctx.acceptWebSocket(ws, [...tags ?? [], tagOf(id)])
      },
      getWebSockets: () =>
        id == null
          ? ctx.getWebSockets().filter((ws) => branchOfSocket(ctx, ws) == null)
          : ctx.getWebSockets(tagOf(id)),
    }
  }

  /** What this object holds, and the seam that says who is asking it — the
   * values @yaks/mcp's mount is built out of, so the agent door is the same
   * graph under the same `Authenticate` as the page door (T-33812).
   *
   * The third is where a call is recorded (ledger.ts). @yaks/tools writes one
   * as the transcript of having asked, and an app's store speaks its own app's
   * words — not `call`, `result` or `tool` — so the record lives in a graph of
   * its own for the life of this door rather than as three tables in
   * everybody's app. */
  get door(): Promise<{
    graph: Graph
    authenticate: Authenticate
    calls: Graph
    anatomy: () => Anatomy
  }> {
    return this.#ensureStarted().then(() => ({
      graph: this.#graph,
      authenticate: this.#auth,
      calls: ledger(this.#graph),
      anatomy: this.anatomy,
    }))
  }

  /** Value-free metadata captured by this incarnation, never a graph read. */
  anatomy = (): Anatomy =>
    this.#anatomy?.read() ?? anatomy({
      host: 'worker/store',
      scope: 'worker',
      observed: {},
    })

  #slots = slotsOf(() => this.#sql, this.#kv)
  // The write log beside the graph, on the object's own connection.
  get #writes() {
    return writeLog(this.#sql)
  }

  #get(k: Word): string | null {
    return this.#slots.read(k)
  }

  /** The directory's door to its serving copy, handed over from the one it
   * fenced before: a directory that has committed under a fence and holds no
   * mark of which copy fenced it under the former one. */
  #copy = () =>
    handover(
      this.#bind as Env,
      () =>
        this.#get('serving-copy') ??
          (this.#get('directory-revision') ? FORMER : null),
      () => this.#put('serving-copy', COPY),
    )

  #appCopy = (): ServingCopyDoor | undefined => {
    if (!this.#bind.SERVING_COPY || this.#get('app-copy-revision') == null) {
      return
    }
    let store = this.#get('name')
    if (!store || storeKind(store) != 'app') return
    return appCopyOf(this.#bind.SERVING_COPY, store)
  }

  #copyClosed = false
  async #forgetAppCopy(store?: string) {
    let copy = store && storeKind(store) == 'app'
      ? appCopyOf(this.#bind.SERVING_COPY, store)
      : !store
      ? this.#appCopy()
      : undefined
    if (!copy) return
    this.#copyClosed = true
    try {
      await copy.begin(this.#sql && !store ? this.#committed() : undefined)
    } catch (error) {
      this.#copyClosed = false
      throw error
    }
  }

  /** The Store's synchronous mutations that do not enter through graph.apply. */
  #mutateApp = <T extends Settled>(
    name: string,
    write: () => T,
  ): T | Promise<T> => {
    let copy = this.#appCopy()
    if (!copy || this.#copyBatch.getStore() != null) return write()
    return this.#fenced(copy, (at) => {
      let result = this.#copyBatch.run(
        at,
        () =>
          this.#forgetting(() =>
            this.#tx(() => {
              if (at <= this.#committed()) throw new Unfenced('App write')
              this.#put('app-copy-revision', String(at))
              return write()
            })
          ),
      )
      this.#turns.released(at)
      this.#turns.committed(at)
      return result
    }, name)
  }

  get #regional(): RegionalAuthority {
    return this.#regionalRoutes ??= new RegionalAuthority({
      read: () => {
        let body = this.#get('regional-route-leases')
        return body ? JSON.parse(body) as RegionalJournal : undefined
      },
      write: (journal) =>
        this.#put('regional-route-leases', JSON.stringify(journal)),
      committed: this.#committed,
      door: (region) => {
        let door = regionalOf(this.#bind.SERVING_COPY, region)
        if (!door) throw new Error(`Regional route door missing in ${region}`)
        return door
      },
      clock: clockOf(this.#time),
      failed: (e, region) =>
        caught(e, { request: 'regional route invalidation', region }),
    })
  }

  #fenced<T>(
    copy: ServingCopyDoor,
    write: (revision: number) => T | Promise<T>,
    name: string,
    standing = false,
  ) {
    let doing = this.#doing.getStore()
    let activity = fenceActivity(doing?.entry ?? 'store work', name, this.#now)
    let waits = doing && this.#fenceWaits.get(doing)
    if (doing && !waits) {
      this.#fenceWaits.set(doing, waits = fenceWaits(this.#now))
    }
    waits?.mine(activity)
    if (this.#get('name') != PLATFORM_STORE) {
      return this.#turns.fenced(
        copy,
        write,
        this.#committed,
        clockOf(this.#time),
        { activity, waits },
      )
    }
    // The regional copies are fenced beside the write's turn, not in it: a
    // trip to each region holding a lease, across an ocean, which every write
    // queued behind this one would wait on too. The hold taken first keeps
    // any lease from being granted until this write commits, so the fence it
    // starts, or joins, covers every lease it must.
    let release = this.#regional.hold()
    let regional = elapsed('regional_fence_wait', () => this.#regional.fence())
    regional.catch(() => {})
    let at: number | undefined
    return this.#turns.fenced(
      copy,
      async (revision) => {
        if (at !== undefined) this.#regionalHeld.delete(at)
        if (at !== undefined) this.#raised.delete(at)
        at = revision
        this.#raised.set(revision, raisedAt(activity))
        this.#regionalHeld.set(revision, release)
        activity.step('regional fence', revision)
        await regional
        activity.step('write', revision)
        return await write(revision)
      },
      this.#committed,
      clockOf(this.#time),
      { activity, waits, standing },
    ).finally(() => {
      if (at !== undefined) this.#regionalHeld.delete(at)
      if (at !== undefined) this.#raised.delete(at)
      release()
    })
  }

  // Kept in the commit's own transaction, so a directory that stops before
  // the copy confirms the fence still knows when it was raised.
  #fenceCommitted(revision: number, words: string[]) {
    let now = this.#now()
    this.#put(
      'directory-fences',
      JSON.stringify(unconfirmed(
        this.#unconfirmed(),
        {
          revision,
          words,
          raised: this.#raised.get(revision) ?? now,
          committed: now,
        },
        Number(this.#get('directory-confirmed') ?? 0),
      )),
    )
  }

  // Read past a rolled-back write's memory of it, as `#committed` is.
  #unconfirmed = (): Committed[] => {
    this.#kv.delete('directory-fences')
    return JSON.parse(this.#get('directory-fences') ?? '[]')
  }

  // The fences just confirmed that stood past RAISING, each kept as a row, so
  // a withdrawal can be held against the time its fence was unconfirmed
  // (T-8720). The row raises no fence of its own, and is written outside the
  // write whose effects may have lowered this one.
  #outlasted(before: number, revision: number) {
    let now = this.#now(), iso = (ms: number) => new Date(ms).toISOString()
    let rows = this.#unconfirmed().filter((f) =>
      f.revision > before && f.revision <= revision && now - f.raised > RAISING
    ).map((f) => ({
      entity: { eid: mint() },
      serving_fence: {
        revision: f.revision,
        words: f.words.join(', '),
        raised: iso(f.raised),
        committed: iso(f.committed),
        confirmed: iso(now),
      },
    }))
    if (!rows.length) return
    this.#ctx.waitUntil?.(
      this.#copyBatch.run(
        undefined as unknown as number,
        async () => void await this.#trust(rows, null),
      ).catch((e) => caught(e, { request: 'keep slow serving fence' })),
    )
  }

  #releasedFence(revision: number) {
    this.#regionalHeld.get(revision)?.()
    this.#regionalHeld.delete(revision)
    this.#turns.released(revision)
  }

  /** The revision the directory holds committed, read past a rolled-back
   * write's memory of it. */
  #committed = () => {
    let key: Word = this.#get('name') == PLATFORM_STORE
      ? 'directory-revision'
      : 'app-copy-revision'
    this.#kv.delete(key)
    return Number(this.#get(key) ?? 0)
  }

  // A copy owes none of the work its source owed (relocate.ts `copy`): every
  // effect run came across with the rows, and each is the source's to do or
  // to have done, so a mail it sent is not sent again from every copy.
  async #forgiven() {
    let runs = this.#vocab.comp('effect')
      ? await this.#graph.read('.effect')
      : []
    for (let at = 0; at < runs.length; at += 100) {
      await this.#trust(
        runs.slice(at, at + 100).map((r) => ({
          entity: { eid: r.entity.eid },
          $delete: true,
        })),
        null,
      )
    }
    this.#slots.del('copied')
  }

  #put(k: Word, v: string) {
    this.#slots.write(k, v)
  }

  // The words a read learned and answered under before writing them
  // (app-serving-authority.ts `unchanged`), written once its answer has left.
  #unwritten = new Set<Word>()
  #writeHeld = () =>
    this.ceiling.free(() => {
      for (let k of this.#unwritten) {
        let v = this.#get(k)
        if (v != null) this.#put(k, v)
      }
      this.#unwritten.clear()
    })

  // Work behind an answer, a beat after its caller read it through (running.ts
  // `BEAT`, `onceRead`), so the answer never waits on that work's CPU or for
  // its writes to be confirmed.
  #behind(work: () => void | Promise<void>) {
    let beat = this.#ctx.beat ?? BEAT
    this.#ctx.waitUntil?.(
      (beat ? sleep(beat, undefined, clockOf(this.#time)) : Promise.resolve())
        .then(work),
    )
  }

  // What the kernel told this object about itself, on any request that carries
  // it. The address it was born at never moves; the app it holds and that
  // app's access mode are the directory's to say, so a changed mode is
  // followed rather than argued with. Almost every request says what the
  // object already holds, and that costs a look at its memory: only news
  // opens a transaction.
  //
  // The kernel read what it says from the directory at a revision, and the
  // store takes it at that word: it was the directory's answer when the
  // request asked. Only an answer older than one this store already acted on
  // is read again, so what the store holds never goes back in time.
  #serving = servingAuthority({
    read: (key) => this.#get(key),
    write: (key, value) => this.#put(key, value),
    hold: (key, value) => {
      this.#slots.hold(key, value)
      this.#unwritten.add(key)
    },
    copy: () => this.#bind.SERVING_COPY,
    directory: () => this.#bind.STORE,
    now: () => this.#now(),
    transport: () => this.#directoryTransport(),
    vouch: (value) => this.#vouch(value),
    roles: (names) => this.#roleLevel(names),
    passes: (eids) => this.#passesOpen(eids),
    // Learning the directory's authority is store bookkeeping. A read
    // must be able to follow a new policy even when app writes are stopped.
    atomic: (run) => this.ceiling.free(() => this.#atomic(run)),
    bind: () => this.#build(),
    mode: (value) => this.#mode(value),
  })

  #learn = (req: Request) => this.#serving.learn(req)

  #recheck = (req: Request) => this.#serving.recheck(req)

  // Draft declarations and seed wait for the directory's release pointer,
  // including the first release from an empty store.
  #candidate = candidate

  #prepared(next: string): string {
    let was = this.#get('vocab') ?? '{}'
    if (next == was) return next
    let changed = grew(
      appDoc(was),
      appDoc(next),
      (name, prop) => this.#rows(name, prop),
    )
    contract(this.#sql, [...changed.dropped, ...changed.retyped])
    return JSON.stringify(vocabFormat.write(changed.doc))
  }

  // A deploy prepares declarations in this store before the directory moves
  // the app's declaration pointer. That pointer is the serving decision:
  // every request selects its declarations here, so a failed release keeps
  // answering with the old vocabulary and commands even after preparation.
  //
  // So does a release whose words throw as they are built, or whose seed will
  // not apply: its transaction takes the pointer back, the tracker hears it,
  // and the release before is built again, since the failed build may have
  // replaced part of this incarnation's graph. The store stays open, so the
  // deploy that fixes the release is staged and selected like any other.
  #select(req: Request) {
    if (
      req.headers.has(ROUTE_MEMORY) &&
      Number(req.headers.get('x-yak-policy')) < Number(this.#get('policy'))
    ) {
      req.headers.delete('x-yak-release')
    }
    let standing = {
      read: (key: string) => this.#get(key as Word),
      own: ownStore(this.#name() ?? ''),
      unselectable: this.#unselectable,
    }
    let select = () =>
      selectDeclaration(req, {
        ...standing,
        write: (key, value) => this.#put(key as Word, value),
        deployed: () => this.#deployedOnce(),
        prepare: (next) => this.#prepared(next),
        bind: () => this.#build(),
        seed: (bundles, actor, effects, previous) => {
          this.#providing()
          return this.#asIs(
            signed(sowing(this.#graph, bundles, previous).bundles, actor),
            { deferEffects: (run) => effects.push(run) },
          )
        },
        atomic: (run, failed) =>
          this.#releasing(() => this.#atomic(run, failed)),
        failed: (error, release) => {
          defect(error, {
            request: 'select release',
            store: this.#name(),
            release,
          })
          this.#boot()
        },
      })
    return selectingDeclaration(req, standing)
      ? this.#mutateApp('serve release', select)
      : select()
  }

  async #enter(draft: boolean): Promise<() => void> {
    while (this.#draft) await this.#draft
    if (this.#rewound) {
      throw Object.assign(new Error(RESTORING), {
        retryable: true,
        durableObjectReset: true,
      })
    }
    if (!draft) {
      this.#visits++
      return () => {
        if (--this.#visits == 0) {
          this.#quiet?.()
          this.#quiet = null
        }
      }
    }
    let done!: () => void
    this.#draft = new Promise((resolve) => (done = resolve))
    if (this.#visits) {
      await new Promise<void>((resolve) => (this.#quiet = resolve))
    }
    return () => {
      this.#draft = null
      done()
    }
  }

  // What a request says about this object that it does not already hold.
  //
  // Which app this object holds is an app's question. The directory is not
  // one — it speaks the platform's vocabulary, which has no `grant` and no
  // `access`, and the kernel decides who may read and write it before the
  // request arrives (vocab.ts, `platformDocs`). A caller that names an app on
  // its way to the directory is naming an app whose row lives here, not the
  // object it is talking to, so the word is ignored rather than believed:
  // believing it installs @yaks/member's guard on a store with no seats and
  // writes a grant into a table that does not exist.
  #heard = (req: Request) => this.#serving.heard(req)

  // The app's access mode, in this store's own rows — what @yaks/member reads
  // to answer "and everyone else?". It is written straight through storage,
  // not through apply(): the platform's word about who may write is not an
  // application write and does not pass the application's guard, which would
  // refuse it (only an owner may write an `access`). The storage unit keeps
  // the app's archetype pointer in step with the row (@yaks/sqlite `ledger`),
  // since @yaks/member reads the mode only from the tables that pointer names.
  #mode(m: Mode) {
    let app = this.#get('app')
    if (!app) return
    this.#patch([{ entity: { eid: app }, access: { mode: m } }])
  }

  // Socket recovery checks several readers in one invocation. Their reads
  // can travel together while their answers and revisions stay separate.
  #directoryTransports = new WeakMap<
    object,
    ReturnType<typeof servingDirectory>
  >()

  #directoryTransport() {
    let owner = invocationKey()
    let held = owner && this.#directoryTransports.get(owner)
    if (held) return held
    let ns = this.#bind.STORE
    if (!ns) throw new Refused('directory unavailable')
    let time = clockOf(this.#time)
    let transport = servingDirectory(
      {
        fetch: (req) =>
          directoryFetch(req, { STORE: ns, CLOCK: time }, 'invocation'),
      },
      {
        copy: this.#bind.SERVING_COPY ? copyOf(this.#bind as Env) : undefined,
        time,
      },
    )
    if (owner) this.#directoryTransports.set(owner, transport)
    return transport
  }

  // An erased upload's bytes, out of the app's own prefix in the bucket
  // (uploads.ts `blobKey`), answering how many that freed.
  async #dropUploads(shas: string[]): Promise<number> {
    let app = this.#get('app'), bucket = this.#bind.BLOBS
    if (!app || !bucket) return 0
    let held = await this.#directory().appAt(app)
    if (!held) throw new Refused('The app is unavailable.')
    let [{ dropUploads }, { r2Objects }, { blobPrefix }] = await Promise.all([
      import('@yaks/platform/upload-erase'),
      import('./lib/objects.ts'),
      import('./blob-key.ts'),
    ])
    return await dropUploads(
      r2Objects(bucket),
      blobPrefix(held.space, held.app),
      shas,
    )
  }

  #directory() {
    let ns = this.#bind.STORE
    if (!ns) throw new Refused('directory unavailable')
    return directory({ fetch: (req) => directoryFetch(req, { STORE: ns }) }, {
      git: this.#bind,
      copy: this.#bind.SERVING_COPY ? copyOf(this.#bind as Env) : undefined,
      time: clockOf(this.#time),
    })
  }

  // The attachment keeps the identity across wakes. The directory supplies
  // current standing for each frame, including a browser's visit to the app.
  async #socketStanding(
    local: ReturnType<typeof policy>,
    person: string | null,
    actor?: Actor | null,
    held?: ReadOpts,
  ) {
    let app = this.#get('app')
    if (!this.#bind.STORE || !app) return false
    let via = instrumentActor(actor)?.via
    let req = new Request('http://store', {
      headers: {
        'x-yak-app': app,
        ...(person ? { 'x-yak-person': person } : {}),
        ...(person && actor?.by && actor.by != person
          ? { 'x-yak-actor': actor.by }
          : {}),
        ...(via ? { 'x-yak-via': via } : {}),
        ...(held?.passes?.length ? { [PASSES]: held.passes.join(',') } : {}),
      },
    })
    try {
      await this.#recheck(req)
      await this.#learn(req)
      let v = this.#vouchOf(req)
      let access = mode(req.headers.get('x-yak-access'))
      if (
        (held?.roles || v.roles) &&
        (held?.level != v.level ||
          (held?.roles ?? []).length != (v.roles ?? []).length ||
          held?.roles?.some((role) => !v.roles?.includes(role)))
      ) return false
      if (
        reads(access, v.level, v.friend) ||
        !v.roles && reads(access, await local.levelOf(person, app))
      ) {
        this.#vouch(v)
        return true
      }
    } catch (error) {
      caught(error, { request: 'socket authorize', store: this.#name() })
    }
    if (person) this.#forget(actor, person)
    return false
  }

  #vouched = new Map<string, Vouch>()
  #rememberedVouch = new AsyncLocalStorage<Vouch | undefined>()
  #routeStanding<T>(request: Request, answer: () => T): T {
    // A dry run can rehearse a visitor's write with editor standing on the
    // sample. That standing must never outlive the request.
    let url = new URL(request.url)
    let check = request.method == 'POST' && url.pathname == '/apply' &&
      url.searchParams.has('check')
    let vouch = request.headers.has(ROUTE_MEMORY) || check
      ? this.#vouchOf(request)
      : undefined
    return vouch || this.#rememberedVouch.getStore()
      ? this.#rememberedVouch.run(vouch, answer)
      : answer()
  }
  #delegated = new Map<string, Vouch>()
  // What the kernel vouched for a browser with nobody signed in, by its
  // instrument: a visitor reading the sample or in a store of their own.
  #browsers = new Map<string, Vouch>()

  #writerKey(actor: Actor) {
    return JSON.stringify([actor.by, actor.via ?? null])
  }

  #vouch(v: Vouch) {
    if (!v.person) {
      if (v.via && v.level) this.#browsers.set(v.via, v)
      else if (v.via) this.#browsers.delete(v.via)
      return
    }
    this.#vouched.set(v.person, v)
    if (v.actor && v.actor != v.person) {
      this.#delegated.set(
        this.#writerKey({
          by: v.actor,
          via: v.via ?? undefined,
        }),
        v,
      )
    }
  }

  #authority(actor: Actor | null | undefined): Vouch | undefined {
    let route = this.#rememberedVouch.getStore()
    if (
      route && actor &&
      (actor.by
        ? actor.by == (route.actor ?? route.person) &&
          actor.via == (route.via ?? undefined)
        : actor.via && instrumentEid(actor.via) == route.via)
    ) return route
    return actor?.by
      ? this.#delegated.get(this.#writerKey(actor)) ??
        this.#vouched.get(actor.by)
      : actor?.via
      ? this.#browsers.get(instrumentEid(actor.via))
      : undefined
  }

  #forget(actor: Actor | null | undefined, person: string) {
    this.#vouched.delete(person)
    if (actor) this.#delegated.delete(this.#writerKey(actor))
  }

  #staleGrant = (row: Bundle): boolean =>
    staleGrant(row, (person) => this.#vouched.get(person))

  #vouching = vouching({
    app: () => this.#get('app'),
    authority: (actor) => this.#authority(actor),
  })

  /**
   * An app's letters: the address they leave from, and who may ask for one.
   *
   * The `from` is the platform's word, stamped over whatever the batch said.
   * The address is a claim about who wrote — a letter from
   * `ada.cookbook@yaks.app` is DKIM-signed by us and read by the world as ours
   * — and a property a client may write is a property a client may forge. So
   * a letter that leaves keeps the `from` it names only when the address is
   * the app's own (`heldBy`, at an attached domain) and the platform can send
   * from that domain (`sendsFrom`): PrintBound's `hello@printbound.net`. A
   * letter the kernel writes is left alone unless it asks to leave: an arrival
   * (T-33687) keeps the sender's own `from`, out on the web, and the receipt
   * the platform files beside a sale (sell.ts) leaves from the app like any
   * other letter. A batch written as it is (`stamp: false`: a store merge, a
   * row back from the trash) carries letters stamped when they were first
   * written, and they keep that sender and connection.
   *
   * Who may ask for one to leave is `FLOORS` below, not this plugin.
   */
  #posting(): Plugin {
    let sending = (b: Bundle) => !!(b[DELIVER] as Comp | undefined)?.to
    let letter = (b: Bundle): Bundle => {
      let mail = mailOf(b)
      if (
        mail === null || (!mail && (!sending(b) || b.text || b.chat_message))
      ) {
        return b
      }
      let { connection: _, from, ...given } = mail ?? {}
      let own = this.#get('mail') ?? ''
      // A letter leaving keeps the address it asks for until `replying` has
      // read whether it may.
      let asked = sending(b) && typeof from == 'string' ? from : own
      return {
        ...b,
        [MAIL]: { ...given, from: asked },
      }
    }
    // The selected transport and its address are stamped on the letter
    // before it is queued. Gmail uses its primary address. A reply through
    // the platform's mail transport can use a custom domain the app holds.
    let replying = async (
      bundles: Bundle[],
      tx: Tx,
      _err?: unknown,
      context?: HookContext,
    ): Promise<Bundle[]> => {
      if (context?.stamp === false) return bundles
      let own = this.#get('mail') ?? '',
        app = this.#get('app'),
        space = this.#get('space')
      let letters = bundles.filter((b) =>
        mailOf(b)?.from == own || sending(b) && mailOf(b)
      )
      if (!letters.length) return bundles
      let ours = new Set(letters)
      let stamped = (b: Bundle, from: string, connection?: string): Bundle => ({
        ...b,
        [MAIL]: { ...mailOf(b), from, ...(connection ? { connection } : {}) },
      })
      if (!own || !app || !this.#bind.STORE) {
        return bundles.map((b) => ours.has(b) ? stamped(b, own) : b)
      }
      let box = space && letters.some(sending)
        ? await (await import('./gmail-mailbox.ts')).activeMailboxFor(
          { ...this.#bind, STORE: this.#bind.STORE },
          space,
        )
        : undefined
      let gmail = box && box.app == app ? box : undefined
      let drafted = letters.filter((b) => !mailOf(b)?.reply_to)
      let kept = new Map(
        (drafted.length
          ? await tx.get(drafted.map((b) => b.entity.eid), [MAIL])
          : []).map((r) => [r.entity.eid, mailOf(r)?.reply_to]),
      )
      let answers = (b: Bundle) =>
        refOf(mailOf(b)?.reply_to ?? kept.get(b.entity.eid))
      let asked = [...new Set(letters.map(answers).filter((e) => e != null))]
      let dir = this.#directory()
      let sentFrom = space && !gmail && letters.some(sending)
        ? await appAddress(this.#bind, dir, space, app)
        : undefined
      let chosen = new Map<Bundle, string>()
      for (let b of space && !gmail ? letters.filter(sending) : []) {
        let asked = mailOf(b)?.from
        if (
          typeof asked == 'string' && asked != own &&
          await heldBy(asked, app, dir, this.#bind) &&
          await sendsFrom(this.#bind, dir, asked)
        ) chosen.set(b, asked)
      }
      let from = new Map<string, string>()
      for (
        let row of asked.length ? await tx.get(asked, [MAIL, DELIVER]) : []
      ) {
        let { to, message_id, connection } = mailOf(row) ?? {}
        if (!message_id || row[DELIVER] || typeof to != 'string') continue
        if (gmail && connection == gmail.connection) continue
        if (await heldBy(to, app, dir, this.#bind)) {
          from.set(row.entity.eid, to)
        }
      }
      return bundles.map((b) => {
        if (!ours.has(b)) return b
        let reply = answers(b) ?? ''
        if (gmail && sending(b) && !from.has(reply)) {
          return stamped(b, gmail.address, gmail.connection)
        }
        return stamped(b, chosen.get(b) ?? from.get(reply) ?? sentFrom ?? own)
      })
    }
    return {
      name: 'yak/post',
      // Reading who holds an address leaves nothing behind, so a check that
      // only admits a batch may run it.
      admission: () => true,
      hooks: {
        normalize: (bundles, _tx, _err, context) =>
          context?.stamp === false
            ? bundles
            : bundles.map((b) =>
              this.#kernelling && !b[DELIVER] ? b : letter(b)
            ),
        prepare: hook([MAIL, DELIVER], replying),
      },
    }
  }

  // Whether the batch running right now came in at the kernel's door. A Durable
  // Object is single-threaded and its storage is synchronous, so `#trust()`
  // below runs `apply()` from the line that sets this to the line that clears
  // it without ever yielding: no other batch can be between the two. And the
  // failure it could have is the safe one — a flag cleared too early leaves the
  // guard on, which refuses a write rather than admitting one.
  #kernelling = false

  /**
   * @yaks/member's guard, with the one writer it is not about taken out.
   *
   * The guard asks whether the actor may write this app. The platform is not an
   * actor — it writes about the app rather than in it: the break it noted
   * (unseen.ts `noted`), the mark on a line it served. That door is
   * {@link Store.fetch}'s `x-yak-kernel` branch, which no client can reach
   * (door.ts `storeOf` strips the whole vouch set), and a batch through it
   * carries no person to hold a level — so the rule as written would refuse
   * exactly the writes the platform must always be able to make.
   *
   * The rule itself stays @yaks/member's, and so do the floors and paces an
   * app's own words declare (`vocab`). Only who it is asked about is ours, and
   * which of this platform's words ask a level of their own (`FLOORS`), and
   * those a visitor's writes are held below (`VISITING`).
   */
  #guarding(app: string, vocab: Vocab, manifest: VocabDoc): Plugin {
    let standing = {
      level: (_who: unknown, writer: Actor) => {
        let held = this.#authority(writer)
        return held?.roles
          ? this.#roleLevel(held.roles)
          : held?.level ?? undefined
      },
      holder: (writer: Actor) => {
        let held = this.#authority(writer)
        return held?.person && held.roles
          ? { person: held.person, roles: held.roles }
          : undefined
      },
      ignore: this.#staleGrant,
      now: () => this.#now(),
    }
    let plugin = appGuard(app, vocab, manifest, standing)
    let guard = plugin.hooks?.precondition
    let visitor = appGuard(app, vocab, manifest, standing, true).hooks
      ?.precondition
    return {
      ...plugin,
      hooks: {
        ...plugin.hooks,
        precondition: (bundles, tx, err, context) =>
          this.#kernelling || !guard
            ? bundles
            : this.#authority(writerOf(bundles))?.visit && visitor
            ? visitor(bundles, tx, err, context)
            : guard(bundles, tx, err, context),
      },
    }
  }

  // One batch, applied as the caller the door decided it is. `trusted` is two
  // things at once and they are the same thing: @yaks/graph admits the
  // server-owned properties, and the guard above stands down.
  #trust(bundles: Bundle[], who: Actor | null, opts: ApplyOpts = {}) {
    return this.#asIs(signed(bundles, who), opts)
  }

  // The same door, keeping whatever signature the batch already carries: what
  // the runner writes through (`#runner`). A call reached this store by the
  // ordinary door and @yaks/member's guard has already had its say about who
  // wrote it; the claim and the result beside it are the server's own
  // bookkeeping, and a tool's answer is the caller's own write, already signed
  // as them.
  #asIs(bundles: Bundle[], opts: AdmitOpts = {}, admission = false) {
    let was = this.#kernelling
    this.#kernelling = true
    try {
      return this.#graph[admission ? 'admit' : 'apply'](
        bundles.map((b) =>
          b.$actor ? { ...b, $actor: instrumentActor(b.$actor)! } : b
        ),
        {
          ...opts,
          trusted: true,
        },
      )
    } finally {
      this.#kernelling = was
    }
  }

  // On a branch's graph, `branch` names it, so the kernel's writes land
  // there and not on main.
  #kernelGraph = (g: Graph, branch?: number): Graph => ({
    ...g,
    apply: (bundles, opts) =>
      this.#asIs(bundles, branch == null ? opts : { ...opts, branch }),
    admit: (bundles, opts) =>
      this.#asIs(bundles, branch == null ? opts : { ...opts, branch }, true),
  })

  // A builder opens a transcript through the tool runner. Sign an
  // otherwise unsigned turn here, where we know it came from automation.
  // An unsigned turn from an open app's page belongs to nobody.
  #records(g: Graph, app: string | null): Graph {
    let records = this.#kernelGraph(g)
    if (!app) return records
    return {
      ...records,
      apply: (rows, options) => {
        let turn = rows.some((b) => b.entry && b.using && !b.ask)
        let automatic = turn && !rows.some((b) => b.$actor)
        return records.apply(
          automatic ? signed(rows, { by: app }) : rows,
          options,
        )
      },
    }
  }

  // What a facet may know about this store (`Stored`), over the
  // graph it is built with. Its kernel door is `#asIs`, as the runner's is,
  // and a write as somebody goes through `apply()` the way their own request
  // would, guard and all.
  #stored = (g: Graph): Stored => ({
    context: this.#expires?.context,
    env: this.#bind,
    meta: this.#get('name') == PLATFORM_STORE,
    ...(this.#get('name') == PLATFORM_STORE
      ? { directory: directoryDelivery(this.#bind) }
      : {}),
    app: this.#get('app'),
    mail: () => this.#get('mail'),
    graph: this.#kernelGraph(g),
    as: async (who, bundles, via) => {
      let applied = await this.#graph.apply(
        signed(bundles, {
          ...(who ? { by: who } : {}),
          // Only a model's command says what it came through: its turn.
          ...(via ? { via, turn: via } : {}),
        }),
      )
      this.#used(true)
      return applied
    },
    commands: () => readTools(this.#get('tools') || '{}'),
    command: (name, def, call, input) =>
      this.#command(this.#graph, name, def, call, input),
    manifest: () => meant(this.#get('vocab')),
    broke: (what, error) => void this.#broke(what, error),
    now: () => this.#now(),
    name: this.#get('name') ?? '',
    weigh: this.#weigh,
    rouse: this.#rouse,
    embed: (bundles) => {
      // Its triggers queued the text in the write's own statement, so finding
      // whether anything is owed is a single-row seek, asked only of a write
      // that names what a trigger watches.
      return this.#vectors.wrote(bundles)
    },
    ...(this.#lexis ? { tell: this.#telling } : {}),
    log: this.#log.plugin,
  })

  #patch(bundles: Bundle[]) {
    this.#graph.storage.tx((tx) => tx.patch(bundles))
  }

  #faceReads = new AsyncLocalStorage<ImageIndex>()
  #faceIndexes = new WeakMap<Graph['storage'], ImageIndex>()

  #faceIndex(graph: Graph): ImageIndex {
    let index = this.#faceIndexes.get(graph.storage)
    if (!index) {
      index = imageIndex(
        storageStatements(graph.storage as { statements?: Statements }),
        FACE_MODEL,
      )
      this.#faceIndexes.set(graph.storage, index)
    }
    return index
  }

  async #faceMatches(request: Request, graph: Graph): Promise<Response> {
    if (request.headers.get('x-yak-kernel') != '1') {
      return json({ error: 'NotFound', message: 'no route' }, 404)
    }
    let actor = signer(vouchOf(request))
    try {
      let store = await this.#faces({
        entity: { eid: crypto.randomUUID() },
        ...actor ? { $actor: actor } : {},
      }, graph)
      let query = new URL(request.url).searchParams
      return Response.json(await faceAnswer(query, graph, store))
    } catch (error) {
      if (!(error instanceof CallError)) throw error
      return json(
        { error: error.code, message: error.message },
        error.code == 'access' ? 403 : 400,
      )
    }
  }

  // What an app's store spends past its windows, bought from its space's one
  // budget at what Cloudflare charges for the rows (@yaks/durable-object
  // `pays`): a person's import of their own rows is a cost their space pays,
  // never a count that stops it, and only a space whose budget is spent stops
  // its store, until the window ends. The directory refuses the spend
  // (@yaks/platform/meter-graph `spending`), and says why. A store with no
  // space to pay from (none bound, or its app not in the directory) stops at
  // its windows, as every object does.
  #paying = (name: string | null) => {
    if (name && storeKind(name) == 'app') this.ceiling.pays(this.#rowsBought)
  }

  #rowsBought: Payer = (kind, rows) => {
    let env = this.#bind as Env
    let eid = this.#get('app')
    let unpaid = `this store is past its ${kind} rows for now, ` +
      'and no space pays for more'
    return eid && env.STORE
      ? this.#buyRows(env, eid, kind, rows, unpaid)
      : unpaid
  }

  #buyRows = async (
    env: Env,
    eid: string,
    kind: 'read' | 'written',
    rows: number,
    unpaid: string,
  ): Promise<true | string> => {
    try {
      let found = await this.#directory().appAt(eid)
      if (!found) return unpaid
      await stamp(env, {
        entities: [{
          entity: { eid: found.space.eid },
          spend: {
            month: monthOf(new Date(this.#now())),
            models: rowDollars(kind, rows),
            source: 'storage',
            held: true,
          },
        }],
      })
      return true
    } catch (error) {
      let no = error as { name?: string; comp?: string; message?: string }
      if (no?.name == 'Refused' && no.comp == 'spend') {
        return String(no.message)
      }
      caught(error, { request: 'rows bought', store: this.#name() ?? '' })
      throw error
    }
  }

  // Face tools use the same app prefix and quota as uploads, and the same
  // budget as the app's models. This binding is private to the Store.
  #faces: FaceAccess = async (call, graph) => {
    let env = this.#bind as Env
    let eid = this.#get('app')
    if (!eid || !env.STORE || !env.BLOBS) {
      throw new Error('Face inference is unbound in this store')
    }
    let dir = this.#directory()
    let found = this.#expires?.context ?? await dir.appAt(eid)
    if (!found || found.space.trashed || found.app.trashed) {
      throw new CallError('app', 'This app is unavailable')
    }
    let { app, space } = found
    let actor = instrumentActor(who(call))
    let person = this.#authority(actor)?.person ?? actor?.by ?? null
    let level = person == eid
      ? 'editor'
      : (await this.#standing(dir, space, app, person, mayWrite)).role
    if (level != 'editor' && level != 'owner') {
      throw new CallError('access', 'An app editor can work with faces')
    }
    let upload = keptAt(env, space, app)
    let consent = async () => {
      let setting = await dir.recognition(space.eid)
      if (setting?.terms == RECOGNITION_TERMS) {
        return JSON.stringify([setting.by, setting.at])
      }
    }
    return {
      app: eid,
      person: person && person != eid ? person : undefined,
      recognition: recognition(
        consent,
        () => this.#faceIndex(graph),
        (index, run) => this.#faceReads.run(index, run),
      ),
      read: graph.scope({ person, level }),
      photo: async (eid) => {
        let key = blobKey(space, app, eid)
        let photo = await env.BLOBS.head(key)
        return photo && { key, size: photo.size }
      },
      open: (eid) => upload.store.open!(eid),
      thumbnail: async (photo) =>
        await photoThumbnail(await upload.store.open!(photo), env.IMAGES),
      prepare: async (sha, size, mime) => {
        if (size <= IMAGE_INPUT_LIMIT) return
        let [use] = mime
          ? []
          : await graph.read(line`.attachment.blob=${sha} .limit=1`)
        let type = mime ?? (use?.attachment as Comp | undefined)?.mime
        return await faceInput(
          new URL('api/blob/' + sha, appUrl(space, app, env)),
          app.eid,
          sha,
          size,
          typeof type == 'string' ? type : undefined,
          env.SESSION_SECRET,
        )
      },
      keep: async (address, bytes) => {
        try {
          await roomFor(upload, address, bytes.byteLength)
        } catch (error) {
          if (error instanceof Untaken) {
            throw new CallError(error.code, error.message)
          }
          throw error
        }
        await upload.store.put(address, bytes)
      },
      photos: paid(env.ONNX && ((r) => env.ONNX!.fetch(r)), consent, (
        dollars,
      ) =>
        tabbed(
          env,
          space,
          (left) => left >= dollars ? { dollars } : null,
          call.entity.eid,
          { source: 'onnx', person: person ?? undefined },
        ).catch((error) => {
          if (error instanceof ModelError && error.code == 'limit') {
            throw new CallError('limit', error.message)
          }
          throw error
        })),
    }
  }

  // ---- the calls (T-37605) -------------------------------------------------

  /**
   * The app's declared commands as tools over `g`, each run as its caller:
   * what the store's runner offers beside its plugins' tools.
   */
  #commands = (g: Graph, declared: Tools): NamedTool[] =>
    commands(declared).map((tool) => ({
      ...tool,
      // A template's writes are made here, through `acts`; a worker's answer
      // is its own, kept beside the call like any tool's, so a builder whose
      // tool it is hears its value (D-467).
      applied: declared[tool.name!].worker == null,
      run: (call: Bundle) =>
        this.#command(g, tool.name!, declared[tool.name!], call),
    }))

  // A command no request waits on (`apart`) is sent in a ring of the alarm.
  // A step often writes the next one's call before it answers, and sent
  // beside that write the next would run deeper than it, and the one after
  // deeper again: a book's fourteenth page was refused so (bug 6e917a26). A
  // dormant store arms no alarm.
  #ownTurn = async () => {
    if (!ambient() && !this.#dormant) {
      await this.turn(undefined, clockOf(this.#time))
    }
  }

  #command = async (
    g: Graph,
    name: string,
    def: ToolDef,
    call: Bundle,
    input?: Bundle,
  ) => {
    let ns = this.#bind.STORE, appId = this.#get('app')
    if (!appId) throw new Error('app store is unavailable')
    let dir = ns ? this.#directory() : null
    let held = dir ? await dir.appAt(appId) : null
    if (
      dir && (!held || held.app.trashed || held.space.trashed)
    ) {
      throw new Error('app is unavailable')
    }
    let context = this.#expires?.context
    if (held && context) {
      held = {
        space: held.space,
        app: { ...context.app, policy: held.app.policy },
      }
    }
    let actor = instrumentActor(who(input ?? call))
    let person = runsAs(appId, actor, this.#authority(actor)?.person, !!input)
    let local = policy(g.storage, { ignore: this.#staleGrant })
    let access = held ? mode(held.app.access) : await local.modeOf(appId)
    let standing = person == appId
      ? { role: 'editor' as const }
      : person
      ? held && dir
        ? await this.#standing(
          dir,
          held.space,
          held.app,
          person,
          (role) => reads(access, role) && admits(def, { person, role }),
        )
        : { role: await local.levelOf(person, appId) }
      : { role: null }
    let { role, roles } = standing
    if (held) {
      let req = new Request('http://store', {
        headers: {
          'x-yak-app': appId,
          'x-yak-access': held.app.access,
          ...(held.app.policy == null
            ? {}
            : { 'x-yak-policy': String(held.app.policy) }),
          ...(person && person != appId ? { 'x-yak-person': person } : {}),
          ...(role ? { 'x-yak-role': role } : {}),
          ...(roles ? { [APP_ROLES]: roles.join(',') } : {}),
        },
      })
      await this.#learn(req)
      access = mode(req.headers.get('x-yak-access'))
      if (person != appId) {
        let standing = this.#vouchOf(req)
        role = standing.level
        roles = standing.roles
      }
    }
    if (!reads(access, role)) {
      let denied = new Denied(person, appId, 'viewer', 'read')
      if (person) denied.message += ' (member_add naming the app)'
      throw denied
    }
    if (person) {
      this.#vouch({
        person,
        ...(actor?.by && actor.by != person ? { actor: actor.by } : {}),
        via: actor?.via ?? null,
        level: role,
        roles,
        title: null,
      })
    }
    let caller = {
      person,
      role,
      roles,
      ...(actor?.by && actor.by != person ? { actor: actor.by } : {}),
      ...(actor?.via ? { via: actor.via } : {}),
    }
    // The kept command template is the writer's vocabulary, not
    // the current host's. Only old declarative apply commands need
    // the session bridge; worker replies and current templates
    // already write the current shape.
    let template = def.apply
    let legacyTemplate = (Array.isArray(template) ? template : [template])
      .some((row) => {
        let using = (row as Bundle | undefined)?.using as
          | Comp
          | undefined
        return !(row as Bundle | undefined)?.sending &&
          ['input', 'instructions', 'window', 'tools']
            .some((prop) => using?.[prop] !== undefined)
      })
    let releasedSession = held?.app.lenses?.[sessionPackage]
    let sessionVersion = template === undefined
      ? sessionStep
      : releasedSession ?? (legacyTemplate ? 0 : sessionStep)
    let acts = {
      // A command's own declared line, as @yaks/platform/app-command
      // hands it on.
      query: (asked: string) =>
        Promise.resolve(g.read(asked as Line, { person })),
      apply: async ({ entities }: { entities: Bundle[] }) => {
        let made = await g.apply(signed(
          sessionVersion < sessionStep
            ? entities.map((row) => ({
              ...row,
              $speaks: { [sessionPackage]: sessionVersion },
            }))
            : entities,
          {
            ...(actor?.by || person ? { by: actor?.by ?? person! } : {}),
            ...(actor?.via ? { via: actor.via } : {}),
          },
        ))
        // The command's answer names what its caller may read of what it
        // deleted; the app's own code reads all of it.
        let { rows, unread } = await readDeletions(
          g,
          made,
          person == appId ? { person, administrative: true } : appReader({
            person,
            via: actor?.via ?? null,
            level: role,
            roles,
            browsers: this.#authority(actor)?.browsers,
            passes: this.#authority(actor)?.passes,
          }),
        )
        return {
          entities: [...new Set(rows.map((b) => b.entity.eid))],
          aliases: minted(made),
          ...unread && { unread },
        }
      },
    }
    let answered = held
      ? await (await import('./app-command.ts')).commandAt(
        this.#bind as Env,
        held.space,
        held.app,
        caller,
        name,
        def,
        argsOf(call),
        acts,
        {
          call: call.entity.eid,
          at: String(
            (call.created as Comp | undefined)?.at ?? '',
          ),
          source: String(
            (call.call as Comp | undefined)?.source ??
              call.entity.eid,
          ),
          turn: this.#ownTurn,
        },
      )
      : await commandReply(
        this.#get('name') ?? '',
        caller,
        name,
        def,
        argsOf(call),
        acts,
      )
    this.#used(true)
    // The value is what the command answered: a worker's JSON as it sent
    // it, so a builder whose tool is the app's own code takes its outputs
    // (D-467).
    return [{
      entity: { eid: '$answer' },
      content: { body: answered.text },
      output: {
        source: call.entity.eid,
        value: answered.json ?? answered.value,
      },
    }]
  }

  // ---- the clock (D-37562) -------------------------------------------------
  //
  // Every store keeps its own schedules and its own alarm. There is no
  // heartbeat over the platform: a Cron Trigger could only reach one object,
  // which made every app's schedules the directory's business and woke the
  // directory twelve times an hour to find nothing owed. A wake row is owed at
  // an instant, the runtime can be asked to come back at an instant, and that
  // is the whole mechanism.

  // How long a refused occurrence waits. A refusal leaves its wake due — a
  // precondition moved, a rule said no — and nothing else will touch that row,
  // so the object comes back for it rather than dropping it. A minute is the
  // same floor @yaks/wake's Deno loop caps its sleep at.
  static RETRY = 60_000
  /** How long a store refuses after the runtime failed its start. */
  static RESTART = 5_000

  // Point the alarm at an instant, in ms since the epoch: the object's clock
  // (@yaks/durable-object `clock`) keeps an alarm already set sooner, since
  // the object has one alarm and owes many things, and serializes the
  // read-compare-write. A dormant store arms nothing but the mover it was let
  // in for (`#moveOnly`): the directory wakes it.
  #arm = async (
    at: number | null | undefined,
    reason = 'wake',
  ): Promise<void> => {
    if (
      (this.#dormant && !(this.#moveOnly && reason == 'mover')) ||
      at == null || !Number.isFinite(at)
    ) return
    await this.clock.arm(at)
    if (this.#profile) {
      let held = await this.#ctx.storage.getAlarm()
      console.log(
        'yak store alarm',
        JSON.stringify({
          store: this.#name(),
          reason,
          requested: new Date(at).toISOString(),
          held: held == null ? null : new Date(held).toISOString(),
        }),
      )
    }
  }

  // The alarm for the instant a wake row names.
  #armAt = (at: unknown) =>
    typeof at == 'string' ? this.#arm(Date.parse(at)) : undefined

  // The graph as the clock writes it. A firing is the server's write, not a
  // person's: a wake is the object's own business, and @yaks/member's guard
  // asks which person may write an app's data. So it goes through the same
  // door the kernel writes through, carrying the tick's instant, which is the
  // `#Now` its rules read.
  #firing: Pick<Graph, 'read' | 'apply'> = {
    read: (q, o) => (this.#subs ?? this.#graph).read(q, o),
    apply: async (b, o) => {
      let applied = await this.#trust(b as Bundle[], null, o)
      this.#used(true)
      return applied
    },
  }

  // A wake with `while` repeats only while one of its conditions holds, and
  // one that stopped is armed again by the write that makes one hold
  // (@yaks/wake `rouse`): a player arriving is a write, so arriving is what
  // starts a sleeping world again, with no page asking. Every committed write
  // asks, but an unchanged wake catalog is retained for this incarnation.
  // A condition
  // it cannot read goes to the tracker, not to the break log — that log is a write,
  // and a write asks again.
  #conditionalWakes: ReturnType<typeof conditionalWakes> | undefined
  #rouse = async (bundles: Bundle[]): Promise<Bundle[]> => {
    this.#conditionalWakes ??= conditionalWakes(this.#firing)
    let { refused } = await this.#conditionalWakes(bundles, this.#now())
    for (let { wake, error } of refused) {
      defect(error, {
        request: `wake ${wake.entity.eid}`,
        store: this.#name(),
      })
    }
    return bundles
  }

  // The next instant this object's rows owe: what a tick arms after it has
  // fired, and what a new incarnation re-arms when the runtime lost the
  // alarm. `soonest` reads the earliest wake still ahead, and the pool
  // supplies the next effect time; a planting is recovered from recorded rows, never
  // re-derived on an incarnation.
  #owed = async (now: number): Promise<number | null> =>
    earliest(
      await soonest(this.#graph, now),
      await this.#nextEffect(now),
      this.#get('name') == PLATFORM_STORE
        ? await nextDirect(this.#graph)
        : null,
      this.#credentialDraftsOwed() ? now : null,
      this.#eidsOwed(),
    )

  // When a filter whose making was cut off is to be made again
  // (eid-keeper.ts): its plan outlives the instance, and its alarm may not.
  #eidsOwed = (): number | null =>
    this.#keepsEids() ? this.#eidsPlanned()?.at ?? null : null

  #eidsPlanned = (): { at: number; failures: number } | null =>
    JSON.parse(this.#get('eids-remake') ?? 'null')

  #credentialDraftsOwed = () =>
    this.#get('name') == PLATFORM_STORE && vaulted(this.#bind) &&
    !this.#draftMove().done

  #draftMove = (): CredentialDraftMove & { at?: string } =>
    JSON.parse(this.#get(CREDENTIAL_DRAFT_MOVE) ?? '{}')

  #migrateCredentialDrafts = async (): Promise<number | null> => {
    if (!this.#credentialDraftsOwed()) return null
    let moved = await moveCredentialDrafts(
      this.#graph,
      this.#sql,
      vaultOf(this.#bind),
      this.#draftMove(),
    )
    this.#put(
      CREDENTIAL_DRAFT_MOVE,
      JSON.stringify({
        ...moved,
        at: new Date(this.#now()).toISOString(),
      }),
    )
    return moved.done ? null : this.#soon()
  }

  #nextEffect = (now = this.#now()): Promise<number | null> =>
    this.#effectsReady
      ? this.#effects.next(this.#stored(this.#graph).graph, now)
      : Promise.resolve(null)

  // A run outlives the alarm or request that began it, and the runtime spends
  // an alarm once it is answered. So while a run is in flight the object holds
  // an alarm a minute out, which every firing moves on: an instance a deploy
  // or eviction cuts off mid-run is woken again for the runs it lost, which
  // nothing else would do until somebody wrote here.
  #holding = () => this.#arm(this.#now() + Store.RETRY, 'effects running')

  // Only completed, selected requests leave the object. Queue delivery is
  // deliberately outside the recording and its SQL counts. No routing lookup
  // or persisted sample quota is read on an unselected request.
  async #traced<T>(
    name: string,
    run: () => T | Promise<T>,
    request?: Request,
  ): Promise<T> {
    let url = request && new URL(request.url)
    return await this.#ran(
      url ? `${request!.method} ${url.pathname}` : name,
      () =>
        this.#traces.run(
          name,
          run,
          request,
          url?.pathname == '/trace',
        ),
      url && url.pathname != '/call' ? asked(url) : undefined,
      name,
    )
  }

  // One piece of work, named `what` among what this object ran lately
  // (lib/held.ts), with what it was `about`: the rows it reads count to it,
  // and so do those of what it sets off, until that names itself.
  async #ran<T>(
    what: string,
    run: () => T | Promise<T>,
    about?: string,
    entry = what,
  ): Promise<T> {
    let doing = this.#lately.begin(what, this.#now())
    doing.entry = entry
    if (about) doing.about = about
    try {
      return await this.#doing.run(doing, () => this.billed(what, run))
    } finally {
      this.#lately.end(doing, this.#now())
    }
  }

  /**
   * Fire the wakes due at `now`, then come back for the next one. The
   * alarm's `wakes` is this at the present instant; a caller naming the
   * instant is how a test reads a schedule without waiting for one.
   *
   * A refused occurrence stays due and its reason goes to this store's break
   * log — the directory's for the platform's sweeps, the app's for an app's —
   * and the alarm is set a minute out so nothing is silently dropped.
   *
   * An app in the trash fires nothing and arms nothing: its wakes stay owed
   * where they stood, and a restore brings the object back for them (`/revive`,
   * trash.ts `notify_trash`), when the stretch it sat out is one firing, as any
   * stretch nobody was there for is. Dormancy is delivered durably by the
   * directory; this store never polls it.
   */
  async tick(now = this.#now()): Promise<Ticked> {
    if (!await this.#awake()) return { fired: [], refused: [] }
    // A stopped object's wakes fire once its window ends, from the alarm.
    let wait = this.ceiling.stopped(true)
    if (wait) {
      await this.#arm(this.#now() + wait, 'stopped')
      return { fired: [], refused: [] }
    }
    await this.#ensureStarted()
    let run = async () => {
      let leave = await this.#enter(false)
      try {
        let fired = await this.#fire(now)
        await this.#arm(
          earliest(await this.#owed(now), this.#again(fired, now)),
        )
        return fired
      } finally {
        this.#profile?.flush()
        leave()
      }
    }
    return this.#profile ? this.#profile.run('tick', run) : run()
  }

  #fire = async (now: number): Promise<Ticked> => {
    let fired = await tick(this.#firing, now)
    for (let { entity } of fired.fired) this.#refusals.fired(entity.eid)
    for (let { wake, error } of fired.refused) {
      let eid = wake.entity.eid
      let failure = this.#refusals.refused(eid, error, now)
      if (failure != null) await this.#broke(`wake ${eid}`, failure)
    }
    return fired
  }

  // Each refused wake's streak, reported once it lasts (wake.ts `refusals`).
  #refusals = refusals()

  // A tick that refused an occurrence comes back for it a minute on.
  #again = (fired: Ticked, now: number) =>
    fired.refused.length ? now + Store.RETRY : null

  // When this incarnation began: a platform job marked begun before it was
  // begun by an instance that is gone (wake.ts `resumed`).
  #born: number
  // Whether this incarnation's alarm has fired its dead jobs again.
  #resumed = false
  // Whom this incarnation's tool claims name (`execution.by`).
  #incarnation = mint()
  // Whether this incarnation has taken up the calls earlier ones left
  // claimed and unanswered.
  #recovered = false

  // What makes this object (@yaks/durable-object `Durable`): the runtime's
  // clock going off is one slice of each of `#works`, which answer when they
  // are next owed, and the alarm is set for the soonest. A stopped object's
  // alarm does nothing but come back when the window ends, and one stopped
  // as it ran comes back then too: what it owes stands as it was, owed and
  // unmarked. A work that fails is reported and tried again a minute on, and
  // the works after it still run. A run the runtime cut off is retried, on
  // whatever instance holds the object then; one it killed for its limits
  // ran none of our code and is reported from Cloudflare's own record of it
  // (kills.ts).
  protected override specify = (): Spec => ({
    open: () =>
      Promise.resolve({
        serve: (request: Request) => this.fetch(request),
        works: this.#works,
        // A dormant store hears no socket, and answers no clock probe.
        admit: () => this.#awake(),
        live: this.#listening,
        frame: this.#framed,
        closed: (ws) => this.#whereabouts(ws, true),
      }),
    report: (error, entry) =>
      defect(error, { request: entry, store: this.#name() }),
    alarm: {
      now: this.#now,
      retry: Store.RETRY,
      around: (job, run) => this.#alarmJob(job, run),
    },
    around: <T>(entry: string, run: () => Promise<T>) => {
      // A clock's run and a socket's message may write, as a request may
      // (`#eidsAfter`); a request says so itself (`fetch`).
      let work = entry == 'alarm' || entry.startsWith('socket') ||
          entry.startsWith('ws ')
        ? async () => {
          let out = await run()
          await this.#eidsAfter(true, false)
          return out
        }
        : run
      let profiled = (kind: string) =>
        this.#profile ? this.#profile.run(kind, work) : work()
      let flushed = (traced: string, kind?: string) =>
        this.#traced(traced, async () => {
          try {
            return await (kind ? profiled(kind) : work())
          } finally {
            this.#profile?.flush()
          }
        })
      if (entry == 'alarm') return flushed('alarm', 'alarm')
      if (entry == 'socket') return flushed('ws message')
      if (entry == 'socket close') return profiled('ws close')
      if (!entry.startsWith('ws ')) return work()
      // The frame's kind names the message it is (lib/held.ts).
      let doing = this.#doing.getStore()
      if (doing) doing.what = doing.entry = entry
      return profiled(entry)
    },
  })

  // Each job an alarm runs is its own piece of work in what this object ran
  // lately (lib/held.ts), so a request it held names the job.
  #alarmJob = <T>(job: string, run: () => T | Promise<T>): Promise<T> =>
    this.#ran(
      `alarm ${job}`,
      () => this.#bind.CF_ALARM_LOGS_TOKEN ? marked(job, run) : run(),
    )

  // The sockets serving now, once the store is started and no draft is
  // being prepared. A hibernated socket outlives a deploy, so one can wake
  // an object whose schema refused to stand: it has none, and the page must
  // reopen the socket.
  #listening = async (ws: Wire): Promise<Sockets | undefined> => {
    await this.#ensureStarted()
    while (this.#draft) await this.#draft
    if (this.#refused != null) return undefined
    let branch = branchOfSocket(this.#ctx, ws)
    if (branch == null) return this.#live
    // A branch dropped since its page opened has nothing to serve it.
    return await this.#doorsOn(branch).then((on) => on.live, () => undefined)
  }

  // A frame the sockets took, as this store notes it: a query in a retired
  // spelling (`#spoke`), and an app's page asking or relaying, which is its
  // use (`#used`). A page saying its tab is kept on its socket, for its
  // person's whereabouts (`#whereabouts`), and asks the sockets nothing.
  #framed = async (
    ws: Wire,
    data: string | ArrayBuffer,
    take: () => Promise<boolean>,
  ) => {
    let input = decode(data)
    let message = 'value' in input ? input.value : null
    // What a subscription asked, for what this object ran (lib/held.ts).
    let doing = this.#doing.getStore()
    if (
      doing && message && typeof message == 'object' &&
      'subscribe' in message && typeof message.subscribe == 'string'
    ) doing.about = mask(message.subscribe).slice(0, ABOUT)
    let tab = tabSaid(message)
    if (tab) {
      let held = ws.deserializeAttachment() as Paging | null
      ws.serializeAttachment({ ...held, tab })
      if (held?.page) {
        let person = held.read?.person
        if (person) {
          await this.#pageChanged(person, ws, held.tab ?? QUIET_TAB, tab)
        }
        return
      }
      return await this.#whereabouts(ws)
    }
    if (!await take()) return
    if (!message || typeof message != 'object') return
    if ('subscribe' in message) this.#spoke(message.subscribe)
    if ('ask' in message) this.#spoke(message.ask)
    let held = ws.deserializeAttachment() as { read?: ReadOpts } | null
    let active = storeKind(this.#get('name') ?? '') == 'app' &&
      !held?.read?.administrative &&
      (('ask' in message && typeof message.ask == 'string') ||
        ('relay' in message && Array.isArray(message.relay) &&
          message.relay.length))
    if (active && ws.readyState == 1) this.#used()
  }

  // Where a socket's person is on this store's pages, across those of their
  // sockets that said their tab (all but `ws` when it is `closing`), kept as
  // their whereabouts (whereabouts.ts): on an app's pages, the app is where.
  // A hibernated socket's frame can be the one that wakes the store, so the
  // store starts before its words are read.
  #whereabouts = async (ws: Wire, closing = false) => {
    let held = ws.deserializeAttachment() as Paging | null
    let person = held?.read?.person
    if (closing && held?.page && person) {
      ws.serializeAttachment({ ...held, page: undefined })
      return await this.#pageChanged(person, ws, held.tab ?? QUIET_TAB)
    }
    if (
      !held?.tab || !person || held.read?.administrative || !this.#bind.STORE
    ) return
    await this.#ensureStarted()
    let app = this.#get('app')
    if (person == app) return
    let tabs = this.#ctx.getWebSockets().flatMap((w) => {
      let h = w.deserializeAttachment() as Paging | null
      return h?.tab && h.read?.person == person && !h.read.administrative &&
          !(closing && w == ws)
        ? [h.tab]
        : []
    })
    let { present } = await import('./whereabouts.ts')
    await present(this.#bind as Env, {
      person,
      channel: 'apps',
      ...app && storeKind(this.#name() ?? '') == 'app' ? { place: app } : {},
      state: tabsState(tabs),
    })
  }

  #pageTabs(person: string, except?: Wire): Tab[] {
    return this.#ctx.getWebSockets(pageTag(person)).flatMap((ws) => {
      if (ws == except || ws.readyState != 1) return []
      let held = ws.deserializeAttachment() as Paging | null
      return held?.page ? [held.tab ?? QUIET_TAB] : []
    })
  }

  async #pageWhereabouts(
    g: Graph,
    people: string[],
  ): Promise<WhereaboutsRow[]> {
    if (!people.length) return []
    let rows = await g.read(
      line`.whereabouts.person=${people}&*`,
    ) as WhereaboutsRow[]
    return people.flatMap((person) =>
      pageWhereabouts(
        rows.filter((row) => row.whereabouts?.person == person),
        person,
        this.#pageTabs(person),
        this.#now(),
      )
    )
  }

  #friendsWatch?: Reached
  #pageWatchesReady: void | Promise<void> = undefined

  // A tab's change only moves the friends read if it changes the aggregate.
  // The first open and last close also keep a timestamp for last seen.
  async #pageChanged(person: string, ws: Wire, before?: Tab, after?: Tab) {
    if (
      tabActivity(before ? [before] : []) == tabActivity(after ? [after] : [])
    ) {
      return
    }
    let tabs = this.#pageTabs(person, ws)
    let was = tabActivity(before ? [...tabs, before] : tabs)
    let now = tabActivity(after ? [...tabs, after] : tabs)
    if (was == now) return
    await this.#ensureStarted()
    await this.#pageWatchesReady
    if (was == 'offline' || now == 'offline') {
      await this.#asIs([
        pageWord(person, now == 'offline' ? 'away' : 'open', this.#now()),
      ], { stamp: false })
    } else {
      await this.#friendsWatch?.hear(
        await presenceWatches(this.#graph.read, [person]),
      )
    }
  }

  // A work of the store's own: worked once it is awake and started, inside
  // the draft gate (`#enter`), and only while `may` holds. A dormant store
  // opens nothing but for the mover it was let in for (`#moveOnly`).
  #own = (
    run: (until: number) => Promise<number | null> | number | null,
    may = () => !this.#dormant && !this.#refused,
  ): Work =>
  async (until) => {
    if (!await this.#awake() && !this.#moveOnly) return null
    await this.#ensureStarted()
    if (!may()) return null
    let leave = await this.#enter(false)
    try {
      return await run(until)
    } finally {
      leave()
    }
  }

  // What the alarm works, in this order.
  #works: Record<string, Work> = {
    // A temporary store (`/expires`) enters retained trash at its instant:
    // every work after this one finds it dormant.
    expiry: async () => {
      let expires = await this.#ctx.storage.get<Expiry>?.('expires')
      if (!expires) return null
      if (expires.at > this.#now()) return expires.at
      await this.#expiring(expires)
      return null
    },
    // Writes the log still holds are replayed first, which is what makes the
    // replay need nobody after a deploy. A refused store only comes back for
    // them, or to start again after the runtime failed its start.
    replay: this.#own(async () => {
      let kept = this.#writes.waiting()
      if (this.#refused) {
        return kept || this.#startAgain != null
          ? this.#now() + Store.RETRY
          : null
      }
      if (kept) await this.#log.mend()
      return null
    }, () => !this.#dormant),
    deploy: this.#own(async () => {
      if (this.#deploying()) {
        await this.#maintenance(() => this.#installDeployment())
      }
      return null
    }),
    // A platform job an instance died in the middle of fires again in this
    // ring: @yaks/wake spent its occurrence, so nothing else runs it before
    // the next one (wake.ts `resumed`). Only a run begun before this
    // incarnation was born can have died, so one pass finds them all.
    resumed: this.#own(async () => {
      if (this.#get('name') != PLATFORM_STORE || this.#resumed) return null
      await resumed(
        this.#firing,
        this.#born,
        (job, e) => this.#broke(`wake ${job}`, e),
        this.#versionAt(),
      )
      this.#resumed = true
      return null
    }),
    wakes: this.#own(async () => {
      let now = this.#now()
      let fired = await this.#fire(now)
      return earliest(await soonest(this.#graph, now), this.#again(fired, now))
    }),
    effects: this.#own(async () => {
      let now = this.#now()
      if (this.#workingPool && this.#workingPool !== this.#effects) {
        return now + Store.RETRY
      }
      let next = await this.#nextEffect(now)
      if (next == null || next > now) {
        return earliest(next, this.#effectWork.size ? now + Store.RETRY : null)
      }
      this.#workingEffects()
      return now + Store.RETRY
    }),
    // A call an earlier incarnation claimed and never answered owes no effect
    // any more: its run was spent when the incarnation died. Once per
    // incarnation, every such call is run again (@yaks/tools `drive`), so no
    // call is left `running`.
    calls: this.#own(() => {
      if (this.#recovered || storeKind(this.#get('name') ?? '') != 'app') {
        return null
      }
      this.#recovered = true
      let work = apart(() => this.#host.runner.drive())
        .catch((e) =>
          defect(e, { request: 'call recovery', store: this.#name() })
        )
      this.#ctx.waitUntil?.(work)
      return null
    }),
    direct: this.#own(
      () => expireDirect(this.#graph, this.#now()),
      () =>
        this.#get('name') == PLATFORM_STORE && !this.#dormant && !this.#refused,
    ),
    // An alarm sooner than a failed drain's retry leaves it armed.
    vectors: this.#own(() => {
      this.#vectors.run()
      return this.#vectors.retry()
    }),
    eidFilter: this.#own(
      () => this.#eids.work(),
      () => this.#keepsEids() && !this.#refused,
    ),
    moves: this.#own(() => this.#moving(), () => true),
    credentialDrafts: this.#own(this.#migrateCredentialDrafts),
    lexicon: this.#own(async () => {
      await this.#lexing()
      return null
    }),
    statistics: this.#own(() => this.#analyzing()),
    versions: this.#own(() => this.#seeding()),
  }

  // One packet to every socket, subscribed or not: a page decides what to do
  // with a release or a draft write.
  #broadcast(packet: string, request: string, id: number | null = null) {
    broadcast(this.#socketsOn(id).getWebSockets(), packet, (error) => {
      caught(error, { request, store: this.#name() })
    })
  }

  // Trashed, once it sleeps: one that fails is the alarm's to report and
  // try again, still asleep.
  async #expiring(expires: Expiry) {
    await this.#sleep()
    await Promise.all([...this.#effectWork, this.#vectors.work()])
    let leave = await this.#enter(true)
    try {
      await expired(this.#ctx.storage, expires)
      this.#expires = undefined
    } finally {
      leave()
    }
  }

  // Whether a deployment pass has run here. A store from before `deployed`
  // was kept says so with the descriptions it wrote.
  #deployedOnce = () => !!(this.#get('deployed') ?? this.#get('descriptions'))

  // Whether this is one of the platform's own stores, under a Worker version
  // whose deployment pass, and with it its start-up effects, has not run
  // here: owed once a version, by the alarm, and never by an eviction under
  // the same one. `#deployArmed` is the version this incarnation armed it for.
  #deploying = () => {
    let version = this.#version()
    return ownStore(this.#name() ?? '') && !!version &&
      this.#get('deployed') != version
  }
  #deployArmed: string | null = null

  // The planner statistics a deployment pass owed, a table at a time with the
  // object yielded between them, up to ANALYSES an alarm, then the alarm again
  // for the rest. An analysis reads every row of its table's indexes, so it is
  // never a waking request's to pay. Whether any are owed is read once an
  // incarnation, then known. A table whose analysis fails stays owed and is
  // reported, and the next alarm tries it again.
  #analyzing = async (): Promise<number | null> => {
    if (this.#unanalyzed === false) return null
    let left = this.#analyze(0)
    try {
      for (let n = 0; n < ANALYSES && left; n++) {
        if (n) await yielded()
        left = this.#analyze(1)
      }
    } catch (e) {
      this.#unanalyzed = null
      // A stopped object's alarm comes back for the rest.
      if (stopped(e)) throw e
      defect(e, { request: 'planner statistics', store: this.#name() })
      return null
    }
    this.#unanalyzed = left > 0
    return left ? this.#soon() : null
  }

  // Deployment materializes descriptions and shipped rows. Loading an
  // incarnation does not derive work, sweep history or inspect owed targets.
  // What the pass leaves, rows a rule still owes (mover.ts) and planner
  // statistics, is the alarm's, never the request's that ran it; an alarm
  // that runs the pass goes on to both itself.
  #deployed = async (startup: 'run' | 'queue'): Promise<void> => {
    await this.#maintenance(() => this.#installDeployment(startup))
    if (this.#owing().length) await this.#arm(this.#soon(), 'mover')
    if (this.#credentialDraftsOwed()) await this.#arm(this.#soon())
    if (this.#unread()) await this.#arm(this.#soon(), 'lexicon')
    if (this.#analyze(0)) await this.#arm(this.#soon(), 'statistics')
  }

  async #installAppLenses(): Promise<void> {
    let graph = this.#graph
    let session = sessionRows()
    let anchored = (doc: VocabDoc, rows: Bundle[]): Bundle[] =>
      rows.length
        ? [{
          entity: { eid: packageEid(doc.label!) },
          _namespace: { name: doc.label! },
        }, ...rows]
        : []
    let doc = this.#lensMove
      ? lensDocAt(this.#name() ?? '', meant(this.#get('vocab')))
      : null
    let [held, lenses] = await Promise.all([
      graph.get(session.map((row) => row.entity.eid), ['_lens']),
      doc ? describedLenses(graph, [doc]) : [],
    ])
    let present = new Set(
      held.filter((row) => row._lens).map((row) => row.entity.eid),
    )
    let rows = [
      ...anchored(
        sessionLens,
        session.filter((row) => !present.has(row.entity.eid)),
      ),
      ...doc ? anchored(doc, lenses) : [],
    ]
    if (rows.length) await this.#asIs(rows)
  }

  #installDeployment = async (
    startup: 'run' | 'queue' = 'run',
  ): Promise<void> => {
    // The binding has already fitted the schema and its embedding triggers.
    // The deployment pass supplies the rows and queues work over that schema.
    this.#unanalyzed = null
    // A deploy is where the model can change: where a stored vector was made
    // by another, every text owes its vector again (`#vectors` below).
    let model = this.#embedder()
    if (model) {
      await remodel(this.#texts.statements, this.#texts.fields, model.model)
    }
    // The platform's own stores keep their schema pages as ordinary
    // entities, made by the package that owns their identities (an app's
    // derives them, `#build`). Describe after boot, in bounded writes, with
    // the hash last so an interrupted pass resumes on the next request.
    if (this.#vocab.comp('_vocab') && ownStore(this.#get('name') ?? '')) {
      let previous = this.#get('descriptions')
      let rows = await described(
        this.#graph,
        this.#vocab.docs,
        previous ? JSON.parse(previous) : undefined,
      )
      for (let at = 0; at < rows.length; at += 30) {
        await this.#releasing(() => this.#trust(rows.slice(at, at + 30), null))
      }
      this.#releasing(() =>
        this.#put('descriptions', JSON.stringify(this.#vocab.docs))
      )
    }
    // The pass's own rows are the release's (`#releasing`); the startup work
    // it queues below writes the app's data, and is charged.
    if (!ownStore(this.#get('name') ?? '')) {
      await this.#releasing(() => this.#installAppLenses())
    }
    // Ordinary requests record startup runs for the alarm. An explicit
    // installation and the platform's own deploy pass finish their batch.
    if (startup == 'run') await this.#effects.idle()
    await this.#effects.work(this.#stored(this.#graph).graph, undefined, {
      passes: startup == 'queue' ? 0 : 1,
      startup: true,
    })
    if (startup == 'run') await this.#effects.idle()
    // A deployment stands up command identities. Recovery drains recorded
    // call_ready/call_woken effects, not a second derivation over all calls.
    if (storeKind(this.#get('name') ?? '') == 'app') {
      await this.#host.runner.ensure()
    }
    this.#effectsReady = true
    await this.#armPending()
    this.#vectors.run()
    this.#put(
      'deployed',
      (ownStore(this.#name() ?? '') ? this.#version() : null) ??
        this.#get('release') ?? '0',
    )
  }

  // Whether the app this store holds has a release: one never deployed is
  // told release 0 (directory.ts `releaseOf`), and holds no words of its own.
  #released = () => (this.#get('release') ?? '0') != '0'

  // The Worker version this object runs under, which is a platform store's
  // release (`#select`).
  #version = () => this.#bind.CF_VERSION_METADATA?.id ?? null
  #versionAt = () => {
    let at = Date.parse(this.#bind.CF_VERSION_METADATA?.timestamp ?? '')
    return Number.isNaN(at) ? null : at
  }

  // ---- the mover (mover.ts, D-45640) ---------------------------------------
  //
  // Rows brought into a new shape after this object has booted, from its
  // alarm, a batch at a time. Nothing here can refuse the object: a batch that
  // fails unwinds, is reported, and leaves its rule for the next incarnation,
  // while the store serves the shape it holds.

  // A moment from now: the wake that armed it answers first.
  #soon = () => this.#now() + PAUSE

  // The live rows a store that made its first branch takes as their first
  // versions (@yaks/sqlite `paced`): a page of entities a unit, each under
  // the mover's share of its windows, up to SEEDS units with the object
  // yielded between them, then the alarm again for the rest. A page no window
  // could hold is taken, as a deploy's schema is. The versions are the
  // store's file, so the bytes it tells the directory count them.
  // A branch's own request (`#seeded`) takes each page (@yaks/durable-object
  // `take`) without waiting on a window its store already spent: a store past
  // its rows still makes the branch its fix is tested on. The first versions
  // are the store's own size, once, so they never run away.
  #seeding = async (asked = false): Promise<number | null> => {
    if (!this.#versioned || !seeding(this.#sql)) return null
    let wait = 0
    let pages = this.#ctx.work?.seedPages ?? SEEDS
    let taken = () =>
      this.ceiling.take(() => this.#tx(() => this.#maintain(() => true)))
    for (let n = 0; n < pages && seeding(this.#sql); n++) {
      if (n) await yielded()
      if (asked) {
        taken()
        continue
      }
      let fits = (written: number) =>
        !(wait = this.ceiling.under(SHARE, written))
      if (!this.#tx(() => this.#maintain(fits))) {
        if (wait == Infinity) taken()
        else break
      }
    }
    this.#tell()
    if (!seeding(this.#sql)) return null
    if (asked) return this.#now()
    return wait && Number.isFinite(wait) ? this.#now() + wait : this.#soon()
  }

  // The live rows all taken as their first versions, for a first branch: the
  // request takes pages itself (`#seeding`), one pass after another, for up to
  // SEEDED. Between passes it waits on a timer already due, which lets in the
  // requests waiting on the object. A store whose pages take longer is left to
  // its alarm, and the branch refused for now.
  #seeded = async () => {
    let until = this.#now() + SEEDED
    for (let next = await this.#seeding(true); next != null;) {
      if (next > until) {
        await this.#arm(next, 'versions')
        throw new Unseeded()
      }
      await new Promise<void>((r) =>
        clockOf(this.#time).after(Math.max(0, next! - this.#now()), r)
      )
      next = await this.#seeding(true)
    }
  }

  // An app store's branches (@yaks/sqlite `branches`), for the kernel alone:
  // `/branches` lists them (GET, `?trash=true` for trash) and makes one
  // (POST); `/branches/<id>` trashes one (DELETE), `restore` returns it
  // (POST); and under it, `changes` (GET) is what it changed since its
  // fork, `query` (POST `{query}`) reads on it, `apply` (POST `{bundles}`)
  // writes on it, as the kernel's own writes are, and `merge` (POST
  // `{picks}`) writes what it changed to main (`#merging`). A store's
  // first branch turns its versions on (`#versionsOn`), and waits while its
  // live rows become versions (`#seeded`); one that would wait longer makes
  // none, and answers 503 with `retry-after`.
  #branching = async (request: Request, path: string): Promise<Response> => {
    let missing = () => json({ error: 'NotFound', message: 'no route' }, 404)
    if (storeKind(this.#name() ?? '') != 'app') return missing()
    let [, id, door] = path.match(/^\/branches(?:\/(\d+))?(?:\/(\w+))?$/) ??
      []
    let branch = id == null ? undefined : Number(id)
    let method = request.method
    try {
      if (branch == null && !door) {
        if (method == 'GET') {
          return json({
            branches: await this.#graph.branches?.list(
              new URL(request.url).searchParams.get('trash') == 'true',
            ) ?? [],
          })
        }
        if (method != 'POST') return missing()
        await this.#versionsOn()
        await this.#seeded()
        return json({ branch: await this.#graph.branches!.make() }, 201)
      }
      let branches = this.#graph.branches
      if (branch == null || !branches) return missing()
      if (!door && method == 'DELETE') {
        await branches.drop(branch)
        return new Response(null, { status: 204 })
      }
      if (door == 'restore' && method == 'POST') {
        await branches.restore(branch)
        return json({
          branch: (await branches.list()).find((b) => b.id == branch),
        })
      }
      if (door == 'changes' && method == 'GET') {
        return json({ changes: await branches.changes(branch) })
      }
      if (door == 'query' && method == 'POST') {
        let { query } = await request.json() as { query?: unknown }
        if (typeof query != 'string') {
          throw new Refused('a query is required')
        }
        // A branch's query door reads the caller's line whole, as their own
        // store's query door does.
        return json({
          rows: await this.#graph.read(wholeLine(query), { branch }),
        })
      }
      if (door == 'apply' && method == 'POST') {
        let { bundles } = await request.json() as { bundles?: unknown }
        if (!Array.isArray(bundles)) throw new Refused('bundles are required')
        return json({
          applied: await this.#asIs(bundles as Bundle[], { branch }),
        })
      }
      if (door == 'merge' && method == 'POST') {
        let { picks = [] } = await request.json() as { picks?: Choice[] }
        if (!Array.isArray(picks)) throw new Refused('picks are a list')
        return json(await this.#merging(branch, picks, writer(request)))
      }
      return missing()
    } catch (e) {
      if (e instanceof Unseeded) {
        let retry = Math.ceil(PAUSE / 1000)
        return Response.json({ error: e.name, message: e.message, retry }, {
          status: 503,
          headers: { 'retry-after': String(retry) },
        })
      }
      if (e instanceof Refused) {
        return json({ error: 'Refused', message: e.message }, 400)
      }
      throw e
    }
  }

  // A branch merged into main (@yaks/journal `merge`), as `actor`, the
  // releasing caller: three ways per property, one batch, and the branch
  // dropped once it is in. While a conflict has no pick nothing is written
  // and the branch stays, and the answer is the conflicts. A main that moved
  // between the merge's read and its write refuses the write rather than
  // lose that change, and the merge is worked out again over it.
  async #merging(id: number, picks: Choice[], actor: Actor | null) {
    let merged = merge(this.#kernelGraph(this.#graph))
    for (let n = 0;; n++) {
      try {
        let m = await merged(id, picks, actor ?? undefined)
        if (!m.conflicts.length) await this.#graph.branches!.drop(id)
        return { conflicts: m.conflicts, merged: m.bundles.length }
      } catch (e) {
        if (!(e instanceof Stale) || n >= 2) throw e
      }
    }
  }

  #form = (request: Request, g: Graph, branch?: number) => {
    let at = { ...this.#stored(g), graph: this.#kernelGraph(g, branch) }
    if (!at.app) return new Response('No such form.', { status: 404 })
    return formDoor({
      graph: at.graph,
      who: (req) => {
        let by = req.headers.get('x-yak-person')
        return by ? { by } : null
      },
    }, formsOptions(at))(request)
  }

  // A page on a branch, a draft's preview (preview.ts): the doors a page
  // uses, each on the branch's graph (`#doorsOn`) with the branch's own
  // sockets, words and page storage, and nothing else. Its writes are the
  // draft's test data and keep no receipt in the write log (`#door`), so a
  // page's outbox key is let go and its write lands as sent.
  async #onBranch(
    request: Request,
    path: string,
    id: number,
  ): Promise<Response> {
    let missing = () =>
      json({ error: 'NotFound', message: 'no such door on a branch' }, 404)
    if (storeKind(this.#name() ?? '') != 'app') return missing()
    if (path == '/vocab') {
      if (request.method == 'POST') return await this.#branchWords(request, id)
      return Response.json(
        meant(this.#slots.said(id) ?? this.#get('vocab') ?? '{}'),
      )
    }
    if (path == '/storage') {
      return storageDoor(
        request,
        (key) => this.#get(`${key}@${id}` as Word),
        (key, value) => this.#put(`${key}@${id}` as Word, value),
      )
    }
    if (path == '/drafted') {
      return drafted(
        request,
        (packet) => this.#broadcast(packet, 'POST /drafted', id),
      )
    }
    if (path == '/uses' && request.method == 'GET') {
      return this.#slot(request, 'uses')
    }
    if (path == '/graph') {
      return Response.json({
        db: `do:${this.#get('name') ?? ''}`,
        bytes: this.#ctx.storage.sql.databaseSize,
      })
    }
    let on = await this.#doorsOn(
      id,
      path == '/query' || path == '/apply' ? request : undefined,
    )
    if (
      path.startsWith(FORM) && request.method == 'GET' &&
      request.headers.get('x-yak-kernel') == '1'
    ) {
      return await this.#form(request, on.graph, id)
    }
    if (path == '/face/matches' && request.method == 'GET') {
      return await this.#faceMatches(request, on.graph)
    }
    if (path == '/api/vocab') {
      return on.route(new Request(new URL('/vocab', request.url), request))
    }
    if (path == '/vocab.json') return Response.json(on.graph.vocab.docs)
    if (path == '/query') {
      return await branchRun(() => this.#appQueryPage(request, on.reading))
    }
    if (path == '/ws') {
      let actor
      try {
        actor = await this.#auth(request)
      } catch (e) {
        return refuse(e, request)
      }
      let read = this.#callerRead(request)
      return on.live.accept(request, read, { actor, speaks: read.speaks })
    }
    if (path == '/apply') {
      let headers = new Headers(request.headers)
      headers.delete(IDEMPOTENCY)
      return await branchRun(() => on.route(new Request(request, { headers })))
    }
    return missing()
  }

  // A branch's pages (`#pages`), composed the first time one asks: its
  // graph, a registry of its own, and the sockets tagged with it, taken up
  // again by each incarnation as main's are (`#build`). Its writes are
  // authorized by the grants it reads, and no receipt is kept of them.
  #doorsOn = (id: number, request?: Request): Promise<Pages> => {
    let doors = this.#branchDoors
    let held = doors.get(id)
    if (held) return held
    let made = (async () => {
      let branches = this.#graph.branches
      if (!branches) throw new Refused(`no branch ${id}`)
      let g = await branches.on(id)
      let subs = subscriptions(g, {
        ...this.#time,
        refused: (error, query) => this.#mistook(error, query),
        readWindow: this.#subscriptionPages,
        yieldRecovery: yielded,
      })
      let pages = this.#pages(g, subs, this.#shape().own, this.#socketsOn(id), {
        ...this.#applying,
        graph: g,
        trust: (request) =>
          request.headers.get('x-yak-kernel') == '1'
            ? { graph: this.#kernelGraph(g, id), actor: writer(request) }
            : undefined,
        authorize: (request) =>
          editing(
            policy(g.storage, { ignore: this.#staleGrant }),
            () => this.#get('app'),
            this.#auth,
            (req) => this.#vouchOf(req),
          )(request),
        log: undefined,
      }, id)
      await pages.live.wake(true)
      // On opening or reopening a test branch, warm both the member policy
      // and the schema. A fresh eid avoids scanning the branch's rows.
      if (request) {
        let url = new URL('/query', request.url)
        url.searchParams.set('q', line`.entity.eid=${mint()}`)
        let read = await pages.reading(
          new Request(url, { headers: request.headers }),
        )
        await read.body?.cancel()
      }
      return pages
    })()
    made.catch(() => {
      if (doors.get(id) == made) doors.delete(id)
    })
    doors.set(id, made)
    return made
  }

  // The words a draft's pages speak on its branch (preview.ts): its
  // vocabulary document, refused as a deploy of it would be (`#vocabDoor`),
  // and kept for the branch alone, whose graph composes again under them.
  // Main's declaration is untouched, so a word the draft adds is one main
  // neither speaks nor holds a row of.
  async #branchWords(request: Request, id: number): Promise<Response> {
    let body = await readBody(request)
    try {
      if (!branchOf(this.#sql, id)) throw new Refused(`no branch ${id}`)
      let { doc, dropped, added, kept, retyped } = redeclared(
        request,
        appDoc(this.#get('vocab') ?? '{}'),
        body,
        (name, prop) => this.#rows(name, prop),
      )
      let no = this.#tried(
        doc,
        () => contract(this.#sql, [...dropped, ...retyped]),
      )
      if (no) return no
      let said = JSON.stringify(vocabFormat.write(doc))
      if (this.#slots.said(id) != said) {
        let left: Error[] = []
        this.#tx(() => {
          this.#slots.say(id, said)
          left = this.#schema(this.#fitted(this.#shape()))
        })
        if (left.length) throw left[0]
        this.#forks.delete(id)
        this.#branchDoors.delete(id)
      }
      return Response.json({
        ok: true,
        comps: Object.keys(doc.$defs ?? {}),
        dropped,
        added,
        kept,
      })
    } catch (e) {
      let status = refusing(e, {
        request: 'POST /vocab on a branch',
        store: this.#name(),
      })
      return Response.json({
        error: 'Refused',
        message: e instanceof Error ? e.message : String(e),
      }, { status })
    }
  }

  // A trashed branch keeps its words and pages' storage for restore; only
  // its open doors and sockets close.
  #unbranch(id: number) {
    this.#branchDoors.delete(id)
    for (let ws of this.#ctx.getWebSockets(tagOf(id))) {
      ws.close?.(1000, 'branch trashed')
    }
  }

  // The first branch's switch: the store records that its data requires
  // @yaks/journal (config.ts `versions`) and composes again with it, its
  // schema pass making the tables of versions and owing their first
  // (`#seeding`), in one transaction. One that fails leaves the store as it
  // was. A request arriving while it turns waits for it.
  #versionsOn = (): Promise<void> => {
    if (this.#versioned && !this.#turning) return Promise.resolve()
    return this.#turning ??= this.#turnOn().finally(() => this.#turning = null)
  }
  #turning: Promise<void> | null = null
  #turnOn = async (): Promise<void> => {
    this.#versioned = true
    let failed: unknown
    try {
      await this.#prepare(this.#name() ?? '')
      await this.#mutateApp('enable branch versions', () =>
        this.#atomic(() => {
          requires(this.#sql, [versions.use])
          this.#build()
        }, (e) => failed = e))
    } catch (e) {
      failed ??= e
    }
    if (failed === undefined) return
    this.#versioned = false
    await this.#mutateApp('restore serving schema', () => this.#boot())
    throw failed
  }

  // A file this code raised holds no row an older release wrote, so each
  // rule the code moves rows by is done before it has a row to move
  // (mover.ts `born`): a new store reads nothing for them. The moves its
  // app's own words ask for (`#lensMove`, `#privacyMoves`) follow its
  // releases, and still run.
  #bornMoved = () => {
    let at = new Date(this.#now()).toISOString()
    let code = [...this.#rules, sessionMove()]
    let name = this.#get('name') ?? ''
    let complete = born(code, name, this.#declares, at)
    this.#slots.writeAll(complete.map(([mark, stamp]) => [
      mark,
      JSON.stringify(stamp),
    ]))
  }

  // Whether the app's own words declare `comp`, read once a call.
  get #declares() {
    let defs: VocabDoc['$defs']
    return (comp: string) =>
      (defs ??= meant(this.#get('vocab')).$defs ?? {})[comp]?.component ===
        true
  }

  #stamp = (rule: Rule): Stamp | null => {
    let held = this.#get(rule.mark)
    return held ? JSON.parse(held) : null
  }

  // The rules live here that are not done, less the ones this incarnation
  // saw fail. No rules is no read at all.
  #owing = (): Rule[] => {
    let name = this.#get('name') ?? ''
    let active = this.#moves().filter((r) =>
      runs(r, name) && !this.#halted.has(r.mark)
    )
    this.#slots.prefetch(active.map((r) => r.mark))
    return active.filter((r) => !this.#stamp(r)?.done)
  }

  #moves = (): Rule[] => {
    let name = this.#get('name') ?? ''
    let declared = this.#declares
    return [
      ...this.#rules,
      sessionMove(),
      ...(this.#lensMove ? [this.#lensMove] : []),
      ...this.#privacyMoves,
    ].filter((r) => owes(r, name, declared))
  }

  // The words a move's source still holds in this store, composed with the
  // store's own: each word the store does not speak, and each property it
  // does not declare, whose table and column were raised here. Their tables
  // are found by the source's identities (@yaks/sqlite `wordColumns`), as
  // the store would have raised them. None where the source holds nothing.
  #retired = (source: VocabDoc): Vocab | undefined => {
    let composed = (defs: NonNullable<VocabDoc['$defs']>) =>
      loadVocab(
        [...this.#vocab.docs, { ...source, $defs: defs }],
        metaKeywords,
      )
    let unspoken = Object.fromEntries(
      Object.entries(source.$defs ?? {}).flatMap(([comp, schema]) => {
        let properties = Object.fromEntries(
          Object.entries(schema.properties ?? {}).filter(([prop]) =>
            !this.#vocab.prop(comp, prop)
          ),
        )
        // A word the store still speaks, with no retired property, is read
        // as the store reads it.
        if (this.#vocab.comp(comp) && !Object.keys(properties).length) {
          return []
        }
        return [[comp, { ...schema, properties }]]
      }),
    )
    if (!Object.keys(unspoken).length) return
    let asked = composed(unspoken), whole = true
    let held = Object.fromEntries(
      Object.entries(unspoken).flatMap(([comp, schema]) => {
        let columns = wordColumns(this.#sql, asked, comp)
        let properties = Object.fromEntries(
          Object.entries(schema.properties).filter(([prop]) =>
            columns.includes(prop)
          ),
        )
        let kept = Object.keys(properties).length
        whole &&= kept == Object.keys(schema.properties).length
        // A retired word this store never raised a table for holds
        // nothing: left undeclared, the rule finds it unspoken here.
        if (!columns.length || this.#vocab.comp(comp) && !kept) {
          whole = false
          return []
        }
        return [[comp, { ...schema, properties }]]
      }),
    )
    if (whole) return asked
    return Object.keys(held).length ? composed(held) : undefined
  }

  // The store as a rule reaches it. The patch is the kernel's own write, and
  // its effects wait in `held` for the caller: run once the batch commits,
  // dropped when it is a rehearsal or the app remains dormant.
  #mover = (held: (() => void | Promise<void>)[], rule?: Rule): Moving => {
    let g = this.#graph
    let words = this.#vocab
    let retired = rule?.source && this.#retired(rule.source)
    // A source that adds nothing this store holds reads through the store's
    // own graph: composing the same words again would build a second one.
    if (retired) {
      let vocab = words = retired
      let derived = {
        ...blobRead(vocab),
        ...(!ownStore(this.#get('name') ?? '')
          ? appDerived(vocab, blobRead(vocab))
          : {}),
      }
      g = graph({
        vocab,
        storage: sqliteStorage(this.#sql, vocab, {
          counts: 'lazy',
          report: (error) =>
            defect(error, { request: 'store', store: this.#get('name') }),
          schemaReady: () => true,
          over: (layout) => this.#fitted(this.#shape()).overFor(layout),
          derived,
          number: numbered(vocab),
        }),
        plugins: this.#graph.plugins,
        report: (error, { phase, plugin }) =>
          defect(error, {
            request: `${plugin} ${phase}`,
            store: this.#get('name'),
          }),
      })
    }
    return {
      context: {
        store: this.#get('name') ?? '',
        ...this.#get('app') ? { app: this.#get('app')! } : {},
        ...this.#get('space') ? { space: this.#get('space')! } : {},
      },
      read: (q, o) =>
        g.read(q as Taken, {
          native: true,
          storageOrder: o?.stored,
          graves: o?.graves,
        }),
      rows: (q) => g.rows(q as Taken, { native: true }),
      speaks: (comp, prop) =>
        prop ? !!words.prop(comp, prop) : !!words.comp(comp) ||
          !!words.assoc(comp),
      apply: (patch) => {
        let was = this.#kernelling
        this.#kernelling = true
        try {
          return g.apply(signed(patch, null), {
            trusted: true,
            deferEffects: (run) => void held.push(run),
          })
        } finally {
          this.#kernelling = was
        }
      },
      tx: (body) => this.#tx(body),
      drop: (paths) => {
        // A property its words no longer declare goes at once; a component,
        // or a property they still declare, leaves an app's declaration.
        let declared = (path: string) => {
          let [comp, prop] = path.split('.')
          return !prop || !!this.#vocab.prop(comp, prop)
        }
        let undeclared = paths.filter((path) => !declared(path))
        if (undeclared.length) {
          let [error] = this.ceiling.take(() => {
            contract(
              this.#sql,
              undeclared.map((p) => p.split('.', 2).join('.')),
            )
            return install(this.#sql, this.#shape())
          })
          if (error) throw error
        }
        paths = paths.filter(declared)
        if (!paths.length) return
        if (ownStore(this.#get('name') ?? '')) {
          throw new Error(`cannot contract declared core property ${paths[0]}`)
        }
        let was = appDoc(this.#get('vocab') ?? '{}')
        this.#put(
          'vocab',
          this.#prepared(JSON.stringify(contractPaths(was, paths))),
        )
      },
    }
  }

  // The graves this store held before a death here was told to the space's
  // other apps (deaths.ts), told to them once, a page at a time, behind the
  // sweep's wake (`/move`). The mark is the hour the walk began, set once it
  // is through; a walk that fails is reported and taken again at the next.
  #mourning?: Promise<void>
  #mourned() {
    let STORE = this.#bind.STORE, app = this.#get('app')
    let buried = this.#graph?.outside.buried
    if (!STORE || !app || !buried || this.#dormant || this.#expires) return
    let walk = async () => {
      if (await this.#ctx.storage.get?.(MOURNED)) return
      let began = new Date(this.#now()).toISOString()
      let after: string | undefined
      do {
        let page = await buried(began, { after, limit: 100, referenced: true })
        await mourned({ ...this.#bind, STORE }, app, page.eids)
        after = page.next
      } while (after)
      await this.#ctx.storage.put?.(MOURNED, began)
    }
    this.#mourning ??= walk()
      .catch((e) => defect(e, { request: 'mourn graves', store: this.#name() }))
      .finally(() => this.#mourning = undefined)
    this.#ctx.waitUntil?.(this.#mourning)
  }

  // A few batches, yielding the object between them, then the alarm again for
  // whatever is left.
  #moving = (): Promise<number | null> =>
    this.#maintenance(() => this.#moveRows())

  #moveRows = async (): Promise<number | null> => {
    if (this.#dormant && !this.#moveOnly) return null
    // The bound is in batches that found rows: a rule with none left to move
    // is one read, and finishes without spending one.
    let left = BATCHES
    let size = this.#ctx.work?.moveRows ?? SIZE
    let name = this.#get('name') ?? ''
    // How long until the store spent under its mover's share of its windows.
    let wait = 0
    for (let rule of this.#owing()) {
      while (
        left > 0 && !this.#refused && (!this.#dormant || this.#moveOnly) &&
        !(wait = this.ceiling.under(SHARE))
      ) {
        let held: (() => void | Promise<void>)[] = []
        let was = this.#stamp(rule)
        let now = new Date(this.#now()).toISOString()
        let s: Stamp
        let vocabWas = this.#get('vocab')
        try {
          let m = this.#mover(held, rule)
          let copy = name == PLATFORM_STORE ? this.#copy() : undefined
          // Only forwarding takes its snapshot before the fence. Ordinary
          // moves read and write together so a live write cannot stale them.
          let plan = rule.forward
            ? this.#tx(() => batch(m, rule, was, size))
            : undefined
          if (plan?.forward.length) {
            if (!this.#bind.ERRORS) {
              throw new Error('mover delivery is unavailable')
            }
            for (let record of plan.forward) {
              await this.#bind.ERRORS.send([record])
            }
          }
          let moved = (revision = -1) =>
            this.#copyBatch.run(revision, () =>
              this.#tx(() => {
                if (revision != -1) {
                  if (
                    revision < Number(this.#get('directory-revision') ?? 0)
                  ) throw new Unfenced('Mover')
                  this.#put('directory-revision', String(revision))
                  this.#fenceCommitted(revision, [`move ${rule.mark}`])
                }
                let s = step(m, rule, was, size, now, plan)
                this.#put(rule.mark, JSON.stringify(s))
                if (revision != -1) this.#releasedFence(revision)
                return s
              }))
          s = copy
            ? await this.#fenced(copy, moved, `move ${rule.mark}`)
            : await this.#mutateApp(`move ${rule.mark}`, moved)
          if (s.moved > (was?.moved ?? 0)) left--
        } catch (e) {
          this.#kv.clear()
          // Stopped, the batch unwound and the rule is no failure: the alarm
          // moves it on once the window ends.
          if (stopped(e)) throw e
          this.#halted.add(rule.mark)
          defect(e, { request: `move ${rule.mark}`, store: name })
          try {
            let failed = e instanceof Error ? e.message : String(e)
            this.#put(
              rule.mark,
              JSON.stringify({
                moved: 0,
                ...rule.forward ? { forwarded: 0 } : {},
                ...was,
                at: now,
                failed,
              }),
            )
          } catch { /* the stamp is a report; the defect already went */ }
          break
        }
        if (this.#get('vocab') != vocabWas) this.#boot()
        for (let run of this.#dormant ? [] : held) {
          try {
            await run()
          } catch (e) {
            defect(e, { request: `move ${rule.mark} effects`, store: name })
          }
        }
        if (s.done) break
        await yielded()
      }
    }
    if (this.#owing().length) return wait ? this.#now() + wait : this.#soon()
    // A dormant store let in to move is let out once it has, and the alarm
    // it rang on goes with nothing owed.
    if (this.#dormant && this.#moveOnly) {
      this.#moveOnly = false
      await this.#ctx.storage.put?.('moving', false)
    }
    return null
  }

  // Effects owed by a write run in the next alarm batch. The pool never works inside the request
  // that nudged it: the runtime counts every call an effect makes as a level
  // below that request, so a step whose call comes back into this store as a
  // write, nudging the next step, would chain each step one level deeper
  // until the runtime refuses ("Subrequest depth limit exceeded"). The
  // alarm's event is the store's own, at depth zero, whoever asked. That
  // holds only while no request is in flight beside it: the runtime makes an
  // object's calls at the depth of the newest request it serves, so a batch
  // running beside a step's write back into this store still goes deeper.
  // Such a call is refused, and tried again from a later alarm (`looped`).
  #owedEffects = () => {
    if (this.#dormant || !this.#effectsReady || !this.#vocab.comp('effect')) {
      return
    }
    this.#ctx.waitUntil?.(
      this.#arm(this.#now(), 'effects')
        .catch((e) =>
          defect(e, { request: 'effect arming', store: this.#name() })
        ),
    )
  }

  // The alarm for the runs still pending, at the soonest runnable time.
  #armPending = async () => await this.#arm(await this.#nextEffect(), 'effects')

  // The pool at work, started only from the alarm (`#owedEffects`).
  #workingEffects = () => {
    if (
      this.#restoring || this.#dormant || !this.#effectsReady ||
      !this.#vocab.comp('effect')
    ) {
      return
    }
    let pool = this.#effects
    if (this.#workingPool && this.#workingPool !== pool) return
    this.#workingPool = pool
    // One admitted batch per platform event. Refilling slots here would run
    // a continuation chain inside one alarm's I/O lineage. A later alarm can
    // fill free slots while the same pool is waiting on a slow run.
    let work = apart(async () =>
      await this.#alarmJob('effects', async () => {
        let worked = await pool.work(
          this.#stored(this.#graph).graph,
          undefined,
          { passes: 1 },
        )
        if (this.#dormant) return
        let now = this.#now(), next = await this.#nextEffect(now)
        await this.#arm(
          next != null && next <= now && !worked ? now + Store.RETRY : next,
          'effects',
        )
      })
    ).catch(async (error) => {
      defect(error, { request: 'effect pool', store: this.#name() })
      await this.#arm(
        this.#now() + resting(error, Store.RETRY),
        'effects retry',
      )
        .catch((e) =>
          defect(e, { request: 'effect retry', store: this.#name() })
        )
    }).finally(() => {
      this.#effectWork.delete(work)
      if (!this.#effectWork.size) {
        this.#workingPool = undefined
        if (pool !== this.#effects) this.#owedEffects()
      }
    })
    this.#effectWork.add(work)
    this.#ctx.waitUntil?.(work)
  }

  // The store lends its embedder its `AI` binding held to its space's budget.
  #embedder = () => {
    let app = this.#get('app'), bind = this.#bind
    return embedder({
      ...bind,
      AI: bind.AI && withheld(
        bind.STORE && app
          ? embeddings(
            bind,
            async (dir) => (await dir.appAt(app))?.space ?? null,
          )
          : bind.AI,
        () => this.#now(),
      ),
    })
  }

  // ---- the vectors (@yaks/embedding, T-59101) -------------------------------
  //
  // A vector beside each text the vocabulary marks searched, made by the model
  // embedding.ts names and kept in this object's own SQLite, and held in its
  // memory once a search asks, which is what `.near` ranks; each drain folds
  // what it wrote into that copy. Triggers queue a text in the write's own
  // statement; @yaks/embedding `sleeper` drains the queue once a write has
  // committed and from the alarm. An object whose schema is not standing yet,
  // or that sleeps for good, drains nothing.
  #vectors: Sleeper = sleeper({
    texts: () =>
      this.#texts && this.#get('schema') && !this.#refused && !this.#dormant
        ? this.#texts
        : null,
    model: () => this.#embedder(),
    arm: (at, why) => this.#arm(at, why),
    hold: (work) =>
      this.#ctx.waitUntil?.(
        Promise.resolve(this.#alarmJob('vectors', () => work)),
      ),
    outage: {
      get: () => JSON.parse(this.#get('embedding-outage') ?? 'null'),
      set: (o) => this.#put('embedding-outage', JSON.stringify(o)),
    },
    report: (error, context) =>
      defect(error, { request: 'embedding', store: this.#name(), ...context }),
    log: (line, ...detail) =>
      console.warn(`yak store ${line}`, this.#name(), ...detail),
    clock: {
      now: () => this.#now(),
      after: (ms, fn) => clockOf(this.#time).after(ms, fn),
    },
    retry: (error) => resting(error, Store.RETRY),
    soon: () => this.#soon(),
  })

  // ---- its lexicon (lexicon.ts, T-133890) ----------------------------------
  //
  // The first letters of every word this store indexes, kept in the Lexicon
  // so a search across many stores asks only the ones that could match. The
  // alarm reads the whole of it, once for the fields this store indexes
  // (`#lexing`); each write after that tells the Lexicon the words it
  // brought that this incarnation has not told it already (`#telling`). A
  // failure is reported and the whole is read again. Until it is read, a
  // search asks this store, as it asks a store with no lexicon at all.

  // Whether the whole lexicon is owed: never read, or read under other fields.
  #unread = () => !!this.#lexis && this.#get('lexicon') != this.#lexis.fields

  // The whole is owed again, and the alarm reads it.
  #reread = async (store: string | null) => {
    this.#put('lexicon', '')
    await this.#arm(this.#soon(), 'lexicon').catch((e) =>
      defect(e, { request: 'lexicon arm', store })
    )
  }

  #telling = (bundles: Bundle[]): Bundle[] => {
    let lexis = this.#lexis
    if (!lexis || this.#dormant) return bundles
    let words = new Set<string>()
    for (let b of bundles) {
      for (let f of lexis.searchable) {
        let value = (b[f.comp] as Comp | null | undefined)?.[f.prop]
        if (typeof value != 'string') continue
        for (let w of lexemes(value)) if (!lexis.told.has(w)) words.add(w)
      }
    }
    if (!words.size) return bundles
    for (let w of words) lexis.told.add(w)
    let store = this.#name() ?? ''
    let read = !this.#unread()
    this.#ctx.waitUntil?.(
      lexiconOf(this.#bind.LEXICON!).grow(store, lexis.fields, [...words])
        .then(
          // A Lexicon that no longer holds what this store read (a restore
          // forgot it) is given the whole again.
          (whole) => read && !whole ? this.#reread(store) : undefined,
          // One refused as too deep (`looped`) is read whole by the alarm,
          // at the store's own depth.
          (e) => {
            for (let w of words) lexis.told.delete(w)
            if (!looped(e)) defect(e, { request: 'lexicon grow', store })
            return this.#reread(store)
          },
        ),
    )
    return bundles
  }

  // The whole read stops once it holds more than the Lexicon keeps, which
  // then admits every word. A failure is reported and read again at the
  // next wake, so a Lexicon that is down wakes no store that sleeps.
  #lexing = async (): Promise<void> => {
    let lexis = this.#lexis
    if (!lexis || !this.#unread() || this.#refused || this.#dormant) return
    let store = this.#name() ?? ''
    try {
      let words = new Set<string>()
      for (let row of lexis.texts()) {
        for (let v of row) for (let w of lexemes(v)) words.add(w)
        if (words.size > LIMIT) break
      }
      await lexiconOf(this.#bind.LEXICON!).put(store, lexis.fields, [...words])
      for (let w of words) lexis.told.add(w)
      this.#put('lexicon', lexis.fields)
    } catch (e) {
      if (stopped(e)) throw e
      // Refused as too deep beside a request (`looped`), it is read again
      // from the next alarm.
      if (looped(e)) return void await this.#arm(this.#soon(), 'lexicon')
      defect(e, { request: 'lexicon read', store })
    }
  }

  // ---- the bytes it holds (meter.ts `weighed`) -----------------------------
  //
  // Nothing outside this object can see how much it holds. Tell the directory
  // on the first write, then only after a MiB of movement: 0.1% of the free
  // space's 1 GiB allowance (at most 0.5% across its five apps), and 0.01%
  // of the Plus plan's 10 GiB. No timer or alarm is owed by an idle store.
  // One report per turn, with no catch-up loop: writes arriving while it is
  // in flight are folded into the next qualifying write. A failed report
  // likewise waits for a write, never retries on its own.
  #weigh = (bundles: Bundle[]): Bundle[] => {
    if (this.#name()?.startsWith('preview/')) return bundles
    this.#tell()
    this.#wrote(bundles)
    return bundles
  }

  // A committed write to this app's own rows, for the admin's list: at most a
  // receipt an hour (used.ts). An install or a schema move changes no one's
  // data, and `_` rows are the store's own bookkeeping.
  #wrote(bundles: Bundle[]): void {
    let ns = this.#bind.STORE, app = this.#get('app')
    if (
      !ns || !app || storeKind(this.#get('name') ?? '') != 'app' ||
      this.#useScope.getStore()?.maintenance ||
      !bundles.some((b) =>
        deleted(b) || comps(b).some(([name]) => !name.startsWith('_'))
      )
    ) return
    scheduleMark(
      this.#bind,
      app,
      'changed',
      (work) => this.#ctx.waitUntil?.(work),
    )
  }

  // Which eids this app's store may hold (@yaks/platform/eid-keeper), told to the
  // directory so a read across a reach asks this store only for an eid it
  // may hold. Only the store an app's row names keeps one, and not while its
  // rows are being put back as they were (`#rewindApp`).
  #eids = keeper({
    added: () => added(this.#sql),
    eids: () => everyEid(this.#sql),
    kept: () => JSON.parse(this.#get('eids') ?? 'null'),
    keep: (k) => this.#put('eids', JSON.stringify(k)),
    pending: () => this.#eidsPlanned(),
    plan: (work) => this.#put('eids-remake', JSON.stringify(work)),
    arm: (at) => this.#arm(at, 'eid filter'),
    put: async (key, bytes) => void await this.#bind.BLOBS!.put(key, bytes),
    tell: (filter) =>
      tellEids(
        this.#bind.STORE!,
        this.#get('app')!,
        this.#get('name')!,
        filter,
      ),
    now: () => this.#now(),
    sleep: (ms) => sleep(ms, undefined, clockOf(this.#time)),
    // Behind the answer, and so no request's round trips (lib/hops.ts).
    behind: (work) => this.#ctx.waitUntil?.(apart(work)),
    report: (error, request) => defect(error, { request, store: this.#name() }),
  })
  #eidsFilling?: Promise<void>
  #eidsFillOffset = 0

  #keepsEids(): boolean {
    if (!this.#sql || !this.#bind.STORE || !this.#bind.BLOBS) return false
    let name = this.#get('name') ?? ''
    return !!this.#get('app') && storeKind(name) == 'app' &&
      !name.startsWith('preview/') && !this.#get('copied') &&
      !this.#rewinding && !this.#rewound && !this.#dormant
  }
  #rewinding = false

  // After an answer or a run that may have written (@yaks/platform/eid-keeper
  // `after`). What fails here is reported, and fails neither the answer nor
  // the socket's handler it follows.
  async #eidsAfter(wrote: boolean, remake = true): Promise<void> {
    try {
      if (this.#keepsEids()) await this.#eids.after(wrote, remake)
    } catch (error) {
      defect(error, { request: 'eid filter', store: this.#name() })
    }
  }

  #tell = weighing({
    read: () =>
      this.#get('app') && this.#bind.STORE
        ? {
          bytes: this.#ctx.storage.sql.databaseSize,
          told: this.#get('weighed'),
        }
        : null,
    tell: (bytes) =>
      weighed({ STORE: this.#bind.STORE! }, this.#get('app')!, bytes),
    remember: (bytes) => this.#put('weighed', String(bytes)),
    failed: (error) =>
      defect(error, { request: 'meter bytes', store: this.#name() }),
    wait: (work) => this.#ctx.waitUntil?.(work),
  })

  // A failure of the Store's own work belongs to the platform tracker,
  // tagged by its catch and store, rather than written into the app's rows.
  #broke = (request: string, error: unknown): Promise<void> => {
    defect(error, { request, store: this.#get('name') })
    return Promise.resolve()
  }

  // The watches whose refusal this incarnation filed: a page asks the same
  // watch again on every reconnect, and its mistake is one break.
  #mistakes = new Set<string>()
  // Each watch's line as the page wrote it, by the line the registry holds,
  // which carries this store's screen (`#naming`).
  #watched = new Map<string, string>()

  // A watch the store refused in its own words, the page's code wrong about
  // them (an unknown word, a line that does not parse), filed as the app's
  // break the way its query door files the same line (apps.ts `mistake`).
  // An app's pages open a socket to its store through its door's `/api/ws`;
  // a person's tab reaches it too (reach-door.ts), but asks it only words it
  // declares, a word none of its stores declares refused by the reach
  // (@yaks/reach `speakers`). So a word refused here is the page's. Any
  // other refusal stays the caller's; a failure of ours was already
  // reported (@yaks/api `fault`).
  #mistook(error: unknown, held: string) {
    let app = this.#said('app')
    let query = this.#watched.get(held) ?? held
    if (!app || status(error) != 400) return
    let message = error instanceof Error ? error.message : String(error)
    let key = `${query}\n${message}`
    if (this.#mistakes.has(key) || this.#mistakes.size >= 100) return
    this.#mistakes.add(key)
    let filed = (async () => {
      let at = await this.#directory().appAt(app)
      if (!at) return
      let { noted } = await import('./unseen.ts')
      await noted({
        request: `subscribe ${query}`,
        version: at.app.version ?? null,
        message,
        mistake: true,
      }, {
        env: this.#bind as Env,
        space: at.space,
        app: at.app,
        entrypoint: 'subscribe',
      })
    })().catch((why) =>
      defect(why, { request: 'report subscribe failure', store: this.#name() })
    )
    this.#ctx.waitUntil?.(filed)
  }

  #failed(e: unknown) {
    // A statement refused for the rows this object already spent is a wait,
    // not a schema that refused: the start runs again once the window ends,
    // and whoever met it is answered as stopped.
    if (stopped(e)) {
      this.#started.forget()
      throw e
    }
    let message = 'the schema refused'
    try {
      message = (e instanceof Error ? e.message : String(e)) || message
    } catch { /* a thrown value need not be printable */ }
    this.#refused = message
    // The runtime failing a call the start made (its serving copy's object
    // moving, bug e1871a99) says nothing of the schema. The store refuses for
    // a moment, keeping the writes it is sent, and then starts again: held
    // off, so the works of one alarm do not each spend a start's retries.
    let passing = opaque(e) || unserved(e)
    this.#startAgain = passing ? this.#now() + Store.RESTART : null
    // A refused store answers nothing, so it is a defect, not an answer:
    // the tracker hears it named by the store.
    let store = ''
    try {
      store = this.#get('name') ?? ''
    } catch { /* a store too broken to read its own name */ }
    defect(e, { request: 'schema', store })
    console.warn(
      passing ? 'store: start failed' : 'store: schema refused',
      this.#refused,
    )
  }

  /**
   * The object after its schema refused to stand. The rows are as they were —
   * the boot ran in one transaction and it unwound — and nothing above the
   * storage was raised to read them, so it says why and answers nothing else.
   * Fixed code arrives as a new incarnation, which boots again.
   */
  #stalled(): Response {
    let why = this.#refused ?? 'this store could not start'
    return Response.json({ error: 'Refused', message: why }, {
      status: 503,
      headers: { 'x-yak-migration': 'refused' },
    })
  }

  /**
   * The object's door. What the kernel says about this object is read first —
   * it may rebuild everything above the storage — and `wake()` comes next, so
   * a batch applied by the request that woke this object still reaches the
   * sockets it inherited.
   */
  override fetch(request: Request): Promise<Response> {
    return this.#useScope.run(
      {
        kernel: request.headers.get('x-yak-kernel') == '1',
        administrative: request.headers.get('x-yak-administrative') == '1',
        observe: request.headers.get('x-yak-observe') == '1',
      },
      () =>
        this.#traced(
          routeKind(request),
          async () => {
            let forget = this.#leaving(request)
            let slow = this.#slow(request)
            let taken = this.#now(), since = this.#unsynced()
            // The wait from this request's send to its being taken, once this
            // object had started: its input gate's queue and the way there.
            // The caller takes it as `gate` in HELD (hops.ts `outside`).
            let queued = lateness(
              Number(request.headers.get(SENT) ?? NaN),
              this.#born,
              taken,
            ).late
            try {
              let answer = await this.#fetch(request)
              // A read or write can arrange the filter's first publication.
              // Any write that withdraws one leaves a rebuild on the alarm.
              let path = new URL(request.url).pathname
              let lowering = this.#now()
              // A wake or a warm writes nothing for the filter to follow, and
              // the next read or write tells the directory what it would. So
              // neither queues behind the filter's call to the directory,
              // which after a deploy can wait on a directory still starting
              // (bug 955a0e44).
              if (path != WAKE && path != WARM) {
                await waitingOn('eid filter', () =>
                  this.#eidsAfter(
                    request.method != 'GET' && request.method != 'HEAD',
                    path == '/query' || path == '/apply',
                  ))
              }
              if (this.#name() == PLATFORM_STORE && this.#bind.SERVING_COPY) {
                let url = new URL(request.url)
                if (
                  answer.status < 500 && !mending(request, url) &&
                  !await this.#confirming(() =>
                    this.#confirmedDirectory(answer.headers.get(EPOCH))
                  )
                ) {
                  void answer.body?.cancel()
                  let occurrence = filed(
                    new Error(
                      'The directory copy did not confirm the revision',
                    ),
                    {
                      request: 'directory serving fence',
                      route: routeKind(request),
                      method: request.method,
                      revision: answer.headers.get(EPOCH) ??
                        String(this.#committed()),
                    },
                  )
                  // The write receipt is already stored. Send a transport
                  // failure, so clients keep the write pending instead of
                  // treating it as a refusal or sending a different mutation.
                  return new Response(
                    request.method == 'GET' || request.method == 'HEAD'
                      ? 'The directory is taking longer than usual. Try again shortly.'
                      : 'The Store has not confirmed the write. Check its state before trying again.',
                    {
                      status: 504,
                      headers: {
                        'cache-control': 'no-store',
                        ...occurrence ? { [FILED]: '1' } : {},
                      },
                    },
                  )
                }
              } else {
                await waitingOn('fence lowered', () =>
                  this.#confirming(() =>
                    this.#turns.lowered(clockOf(this.#time))
                  ))
              }
              // The copy's confirmation, named to the caller: bounded by
              // LOWERED, the same 2 s as a tool's budget, so a copy stall
              // otherwise shows only as directory_wait (bugs bdf40021 and
              // c02ee7b4, T-7986).
              answer = withWait(answer, LOWER, this.#now() - lowering)
              answer = await this.#unskewed(request, answer)
              // How long this object held the request, for the caller to take
              // from its round trip (hops.ts `outside`), and whether a write
              // was unconfirmed as it was taken or as it is answered.
              let headers = new Headers(answer.headers)
              headers.set(
                HELD,
                `${this.#now() - taken},${this.#syncing ? 0 : since},${queued}`,
              )
              return headed(answer, headers)
            } finally {
              forget?.()
              slow?.()
            }
          },
          request,
        ),
    )
  }

  /** The answer, unless it refuses a caller on a later deploy than this
   * object runs (running.ts `skewed`): then a failure the caller's door sends
   * again until newer code answers it (running.ts `settled`). */
  async #unskewed(request: Request, answer: Response): Promise<Response> {
    let e = await skewed(
      request.headers,
      this.#bind.CF_VERSION_METADATA,
      answer,
    )
    if (!e) return answer
    let { name, message, retryable, running, caller, refusal } = e
    return json(
      { error: name, message, retryable, running, caller, refusal },
      503,
    )
  }

  // The object's move to a new address (relocate.ts). Answers before anything
  // boots, so an object being copied out or into runs nothing of a store's.
  #relocation = relocation({
    slots: KV,
    storage: () => this.#ctx.storage as unknown as Relocating,
    object: (name) => placed(this.#bind.STORE!, name),
    beforeHold: (store) => this.#forgetAppCopy(store),
    leave: async () => {
      await this.#sleep()
      // Made durable first: a restart drops what is still being written. The
      // words are ones a caller's door sends again (@yaks/durable-object `evicted`).
      await this.#ctx.storage.sync?.()
      this.#ctx.abort?.('Durable Object reset because the store is moving')
    },
    resume: () => {
      this.#copyClosed = false
      this.#dormant = null
      this.#moveOnly = false
    },
    report: (e, store) => defect(e, { request: 'relocate', store }),
  })

  async #fetch(request: Request): Promise<Response> {
    // Authorization may refresh the kernel's headers after a directory write.
    request = new Request(request)
    // Started and nothing more (door.ts `WARM`): answered before anything
    // reads storage, so the app this object is made for may yet not exist.
    if (
      new URL(request.url).pathname == WARM &&
      request.headers.get('x-yak-kernel') == '1'
    ) {
      await this.#prepare(request.headers.get('x-store') ?? '')
      return new Response(null, { status: 204 })
    }
    // Each wait below is named, so a request held past its deadline says
    // which one held it (`#leaving`; bug 955a0e44).
    let relocated = await waitingOn(
      'relocation',
      () => this.#relocation(request),
    )
    if (relocated) return relocated
    // A request that arrives before this object has started waits for it,
    // and says how long beside its answer (`x-yak-wake`, timing.ts): the one
    // that woke it, and every one behind a start already under way, such as
    // an alarm's. The runtime's clock
    // moves only across I/O, so that is the waiting, never the compute.
    let waking = this.#started.holds, woke = this.#now()
    // A newer caller is answered on the code this object has, never by a
    // restart, which would cut every call in flight here and come back on
    // the same code (running.ts). Its refusals retry through #unskewed while
    // Cloudflare moves it. A release's and a draft's requests run free
    // (`#releasing`): a store past its rows, its space paying for none, still
    // takes a deploy, and a test of the fix on its branch.
    let door = () => this.#door(request, waking, woke)
    return await (this.#release(request) ? this.#releasing(door) : door())
  }

  // A graph request whose caller gave up on it at its deadline (door.ts
  // `left`): what this object was still waiting on and had waited on, and how
  // late the request arrived. Beside the door's own timeout, which knows none
  // of this, it says whether the store's work held the request or the request
  // reached a store that was not running. A timeout with no such report never
  // ran here. A caller that left sooner was stopped or reset, not kept waiting:
  // live, two reads a caller sent at one instant reached their stores 5 s late
  // and were held 200 ms before it left (bug 9e9b3e3e, 2026-12-06 20:47 UTC).
  #leaving(request: Request): (() => void) | undefined {
    let url = new URL(request.url), path = url.pathname
    let store = request.headers.get('x-store')
    let wake = path == WAKE && request.headers.get('x-yak-kernel') == '1'
    if (!store || (path != '/query' && path != '/apply' && !wake)) return
    if (store == PLATFORM_STORE && mending(request, url)) return
    let stands = standing()
    // How much of the wait to arrive was before this incarnation began: the
    // runtime making the object, not work queued in it. Live, a township read
    // arrived 9,205 ms late with nothing logged by the object meanwhile, and
    // nothing said which (bug 9e9b3e3e, 2026-12-16 13:06 UTC).
    let { unborn } = lateness(
      Number(request.headers.get(SENT) ?? NaN),
      this.#born,
      this.#now(),
    )
    return left(
      request,
      () => this.#now(),
      bound((arrived, held) => {
        let { waits, waited } = stands()
        defect(
          Error(
            wake
              ? 'The Store had not answered a wake when its caller left'
              : 'The Store had not answered a graph request when its caller left',
          ),
          {
            request: `store ${path}`,
            store,
            arrived_ms: arrived == null ? 'unknown' : String(arrived),
            before_start_ms: unborn ? String(unborn) : undefined,
            held_ms: String(held),
            waiting: tagged(waits, 'nothing'),
            waited: tagged(waited, 'none'),
          },
          { fault: wake ? STORE_WAKE_TIMEOUT : STORE_TIMEOUT },
        )
      }),
    )
  }

  // A directory request this object held a second or more: what it waited
  // on, how late it arrived, and what this object ran meanwhile
  // (lib/held.ts). Lateness from before this incarnation began is the
  // runtime's, starting it. A request that arrives late waited behind other
  // work, which only the work itself can name, since the object's clock stands
  // still while it computes. It is this object's stall only when the object
  // took nothing else on for a second of that wait (`quiet`), as a busy
  // object cannot, and one piece of work read BUSY rows in that quiet. An
  // idle object takes nothing on either, and a piece of work that awaited
  // across the quiet, like an alarm firing wakes, read its rows outside it.
  // Otherwise the time was spent before the request reached this object: a
  // caller's clock stands still too, so its send stamp is as late as the
  // compute it did before sending. Live, stores' and Builders' requests
  // arrived a second late while the kernel's, taken between them, arrived on
  // time. The time a request spent on the serving copy's fence, its own
  // writes' and the turns' it waited behind, is the copy's, not this object's
  // hold: the copy's `begin` is one row of SQL, so that time is the runtime's,
  // starting the copy's object as it does after the kernel deploys, or moving
  // it. Live, a write waited 1,259 ms on a fence the copy ran in 88 (bug
  // 73244693, 2026-12-06 04:38 UTC). The storage's confirmation that a
  // committed write is durable (`apply_confirm_wait`) is the runtime's too:
  // the object is free meanwhile, and work it takes on then is said by the
  // requests that work delays. Live, after a deploy, writes waited 1.1-1.9 s
  // on confirmations while the object read from 60 rows to 24,000, about
  // 300 ms of work at most (bug 73244693, 2026-12-06 23:14-23:15 UTC). So is
  // the serving copy's confirmation that it holds the revision answered, the
  // repair a directory just started sends it before answering: the copy's
  // round trips, the object free meanwhile. Live, right after a deploy, a
  // `POST /eids` waited 1,000 ms on that repair (`copy_wait`) while the
  // object ran its alarm's 1,272 rows in no measurable time, and reads held
  // exactly LOWERED, the repair's limit (bug 73244693, 2026-12-15 17:22-17:58
  // and 2026-12-16 05:54 UTC). A copy that does not confirm in time is filed
  // on its own, as the directory serving fence. A copy that never answers
  // leaves the write's caller without one, which `#leaving` reports. One
  // report a few seconds: the requests queued behind one stall all say the
  // same thing.
  #slow(request: Request): (() => void) | undefined {
    if (request.headers.get('x-store') != PLATFORM_STORE) return
    let received = this.#now()
    // Sent before this incarnation began, a request waited first on the
    // runtime making it: a deploy's restart, or the reset after a storage
    // error, which live came after an immediate update and made the
    // directory start twice (bug 73244693, 2026-12-08 12:18 and 20:20 UTC).
    let { arrived, unborn, late } = lateness(
      Number(request.headers.get(SENT) ?? NaN),
      this.#born,
      received,
    )
    let stands = standing()
    return () => {
      let now = this.#now()
      let doing = this.#doing.getStore()
      let waits = doing && this.#fenceWaits.get(doing)
      let copied = waits?.spent('copy begin') ?? 0
      let confirmed = (doing && this.#confirms.get(doing)) ?? 0
      let held = now - received - copied - confirmed
      if (late + held < SLOW) return
      let url = new URL(request.url), path = url.pathname
      // Both repair doors are called by a fill after the reader was answered.
      // Failures of the repair itself are reported by `mend`.
      if (mending(request, url)) return
      let fence = (waits?.total() ?? 0) >= SLOW
      // A slow holder can answer and report before its waiter. Keep the
      // waiter that can tell what held the turn even within that window.
      if (now - this.#slowSaid < SLOW_TOLD && (!fence || this.#slowFence)) {
        return
      }
      let from = received - late
      let ran = this.#lately.during(from, now, doing)
      let quiet = this.#lately.quiet(from, received, doing)
      let busy = this.#lately.busiest(received - quiet, received, doing)
      // Held while this object ran nothing else and no write's turn stood
      // before it, a request waited on its own calls out and on the
      // storage's confirming its writes: the runtime's time. Live, a tool's
      // writes were confirmed a second late while the directory was idle
      // (bug 73244693, 2026-12-08 02:15 UTC).
      let holding = held >= SLOW && (fence || ran.named.length > 0)
      if (!holding && (quiet < SLOW || busy < BUSY)) return
      this.#slowSaid = now
      this.#slowFence = fence
      let blockers = waits?.longest()
      defect(
        Error(`The directory held a request ${late + held} ms`),
        {
          request: `directory ${request.method} ${path}`,
          tool: path == '/call' && request.method == 'POST'
            ? doing?.about
            : undefined,
          arrived_ms: String(arrived),
          before_start_ms: unborn ? String(unborn) : undefined,
          quiet_ms: String(quiet),
          quiet_rows: String(busy),
          held_ms: String(held),
          copy_ms: String(copied),
          waited: tagged(stands().waited.filter((w) => w.ms > 0), 'none'),
          fence_blockers: blockers?.length
            ? JSON.stringify(blockers)
            : undefined,
          ran_rows: String(ran.rows),
          ran: ran.named.join('; ') || 'nothing',
          statement: ran.statement,
        },
        { fault: DIRECTORY_STALL },
      )
    }
  }

  // Whether this object's own memory can be read, opening its storage to it
  // before any start. A new object has none.
  #slotted(): boolean {
    if (this.#sql) return true
    let sql = driver(this.#ctx.storage, undefined, this.#measure)
    if (!columns(sql, KV).length) return false
    this.#sql = sql
    return true
  }

  // The words this app borrows, read before the full start. They stand in the
  // object's own memory, and a start waits on the bucket for a rewind, which
  // puts back sales and never a declaration. Deleting an app asks every other
  // app in its space for them, so one store whose bucket reads hung for 117 s
  // held the delete past its deadline (bug 9e9b3e3e, 2026-12-22 14:53 UTC).
  // Null where the request selects another release, which the start does.
  #borrowing(request: Request): Response | null {
    let name = request.headers.get('x-store')
    if (
      !name || ownStore(name) || request.headers.has(BRANCH) ||
      !this.#slotted() || this.#get('name') != name ||
      selectingDeclaration(request, {
          read: (key) => this.#get(key as Word),
          own: false,
          unselectable: this.#unselectable,
        }) != null
    ) return null
    return Response.json(JSON.parse(this.#held(request, 'uses')))
  }

  // An ordinary page wake can open the listing reader without starting the
  // graph that writes. Anything requiring startup falls through to that graph.
  async #plain(
    request: Request,
    wake: boolean,
  ): Promise<Response | null> {
    if (this.#started.ran) return null
    let name = request.headers.get('x-store')
    if (!name || ownStore(name)) return null
    if (this.#ctx.getWebSockets().length) return this.#fell(name, 'sockets')

    if (!this.#slotted()) return this.#fell(name, 'new')
    let app = this.#get('app')
    if (!app || this.#get('name') != name || this.#get('copied')) {
      return this.#fell(name, 'unnamed')
    }
    this.#listingExpiry ??= this.#ctx.storage.get<Expiry>?.('expires')
    // Asked of the bucket while the shape below is worked out, not before it:
    // the answer is a round trip to R2, a quarter second on a cold read.
    let rewound = this.#pendingRewind(name)?.catch(() => true)
    // A store that keeps versions is shaped and planned with them, as `#build`
    // would. Its live tables are what a read on main reads (@yaks/sqlite
    // history.ts), and a branch's or an earlier version's read names its
    // branch, which `listingDoor` leaves to the full Store. One still taking
    // its rows as their first versions starts whole, since its alarm takes
    // them (`#seeding`).
    let held = requirements(this.#sql)
    this.#versioned = held.includes(versions.use)
    let shape = this.#shape()
    // A deploy moves the fit's version. Where the schema did not move with
    // it, the listing reads the tables as they stand (`#unmoved`), once this
    // code composes every plugin the data requires: `#build` asks the same
    // where the fit moved, and a rollback can find one it lacks. The fit is
    // the one `#build` records: main's words widened by every word a draft
    // gave its branch (`#fitted`). Main's listing reads only main's words
    // over those tables, as the full Store's main graph does; a branch's read
    // names its branch, which `listingDoor` leaves to the full Store.
    let fitted = this.#fitted(shape)
    let why = this.#stood(fitted)
      ? null
      : !this.#unmoved(fitted)
      ? 'schema moved'
      : !composes(configOf(planKind(name, this.#versioned)), held)
      ? 'plugins'
      : null
    why ??= shape.vocab.comp('_tx')
      ? 'transactions'
      : this.#versioned && seeding(this.#sql)
      ? 'seeding'
      : this.#writes.recovering()
      ? 'recovering'
      : !wake && this.#reaching(request)
      ? 'uses'
      : null
    // A store that takes the full start anyway begins it beside the bucket's
    // answer, never after it: the start waits on the same read before it
    // serves (`#replayRewind`). Live, a store with a draft branch waited
    // 191 ms on a rewind it did not have before its start began, behind a
    // borrowing store that read it, and the command they served ran past its
    // budget (bug ec102f9c, 2026-12-14 01:39 UTC).
    if (why) return this.#fell(name, why)
    if (await waitingOn('rewind read', () => Promise.resolve(rewound))) {
      return this.#fell(name, 'rewind')
    }
    let expiry = this.#listingExpiry
    if (await waitingOn('expiry read', () => Promise.resolve(expiry))) {
      return this.#fell(name, 'expires')
    }
    if (this.#started.ran || this.#dormant) return null

    why = wake
      ? null
      : request.headers.get('x-yak-app') != app
      ? 'app'
      : request.headers.get('x-yak-access') != this.#get('access')
      ? 'access'
      : request.headers.has('x-yak-release') &&
          request.headers.get('x-yak-release') != this.#get('release')
      ? 'release'
      : !this.#serving.unchanged(request)
      ? 'standing'
      : null
    if (why) return this.#fell(name, why)
    let listing = this.#listing ??= storeListing({
      vocab: shape.vocab,
      derived: shape.derived,
      searchable: shape.searchable,
      driver: this.#sql,
      name,
      app,
      manifest: () => meant(this.#get('vocab')),
      clock: clockOf(this.#time),
      read: (req) => this.#callerRead(req),
      speak: (rows, g) => this.#speak(rows, g),
      vouch: (v) => this.#vouch(v),
      ignore: this.#staleGrant,
      spoke: (line) => this.#spoke(line),
      taught: (answer) => this.#taught(answer, shape.vocab),
      tags: () => this.#tags(),
      report: (error, request) => defect(error, { request, store: name }),
    })
    this.#recoverListingAlarm(listing.graph, shape)
    if (wake) return new Response(null, { status: 204 })
    let keep = await this.#readForCopy(request, listing.graph)
    let answer = await this.#listed(request, listing.read)
    // A full request could have taken over while authorization or reading
    // yielded. It may have selected different words or replayed a write.
    if (this.#started.ran || this.#dormant) {
      await answer.body?.cancel()
      if (this.#unwritten.size) this.#behind(this.#writeHeld)
      return null
    }
    keep?.(answer)
    if (
      answer.ok && (request.headers.has('x-yak-person') ||
        request.headers.has('x-yak-via'))
    ) this.#used()
    return this.#unwritten.size
      ? onceRead(answer, () => this.#behind(this.#writeHeld))
      : answer
  }

  // Why a waking listing took the full start instead (`#plain`): told on
  // the object's first request only, since the early path is what keeps a
  // page's first read short after a deploy, and Workers Logs is where a slow
  // one is matched to its cause.
  #fell(store: string, why: string): null {
    console.log({ message: 'yak listing start', store, why })
    return null
  }

  #listingAlarm = once()
  #recoverListingAlarm(g: Graph, shape: Shape): void {
    this.#ctx.waitUntil?.(
      this.#listingAlarm.run(() =>
        apart(async () => {
          await yielded()
          if (this.#started.ran || this.#dormant) return
          let now = this.#now()
          let next = await soonest(g, now)
          // Listing opens only the storage graph. If its alarm was lost,
          // let a full boot ask the pool which of these runs it can take.
          let effect = g.vocab.comp('effect') &&
              await armed(this.#ctx.storage, now) == null &&
              (await g.read('.effect.state=pending&.limit=1', {
                unordered: true,
              })).length
            ? now
            : null
          let unread = this.#bind.LEXICON &&
            this.#get('lexicon') != fieldsSaid(worded(shape.searchable))
          if (!this.#started.ran && !this.#dormant) {
            await this.#arm(
              earliest(
                next,
                effect,
                unread ? this.#soon() : null,
                this.#eidsOwed(),
              ),
              'listing recovery',
            )
          }
        })
      ).catch((e) => defect(e, { request: 'owed alarm', store: this.#name() })),
    )
  }

  #wakeQueued = false

  #warmStart(request: Request, store: string) {
    if (this.#wakeQueued || this.#started.ran) return
    this.#wakeQueued = true
    this.#behind(() =>
      apart(async () => {
        this.#wakeQueued = false
        if (await this.#awake()) await this.#ensureStarted(request)
      }).catch((error) => caught(error, { request: 'store wake start', store }))
    )
  }

  async #door(
    request: Request,
    waking: boolean,
    woke: number,
  ): Promise<Response> {
    let url = new URL(request.url), path = url.pathname
    let kernel = request.headers.get('x-yak-kernel') == '1'
    if (
      this.#rewound && kernel && path == '/restart' && request.method == 'POST'
    ) {
      return this.#restart()
    }
    let notice = path == '/released' ? await releaseVersion(request) : null
    if (notice instanceof Response) return notice
    if (path == '/apply' && request.method == 'POST') {
      try {
        writeOptions(request, ['stamp'])
      } catch (e) {
        return refuse(e)
      }
    }
    // The platform's admin's, through the kernel (sweep.ts): the file read
    // out a page at a time as it stands (store-copy.ts), whether or not the
    // store is awake, made by no graph, counted and never stopped.
    if (kernel && path == READ_OUT && request.method == 'POST') {
      return copying(freely(this.#ctx.storage), await request.json())
    }
    if (kernel && path == '/dormant' && request.method == 'POST') {
      await this.#sleep()
      return json({ ok: true })
    }
    if (kernel && path == '/revive' && request.method == 'POST') {
      return await reviveStore(this.#ctx.storage, {
        activate: () => {
          this.#dormant = false
          this.#moveOnly = false
        },
        start: async () => {
          // Maintenance skipped ordinary recovery and runtime attachment.
          // Finish an in-flight boot, then establish the active runtime.
          await this.#started.ran
          if (this.#startedDormant) this.#started.forget()
          await this.#ensureStarted()
          return this.#refused ? this.#stalled() : undefined
        },
        arm: () => this.#arm(this.#now()),
      })
    }

    let clearing = kernel && path == '/face/clear' && request.method == 'POST'
    if (clearing) {
      // Consent is space-wide. Most of its apps may have no templates, even
      // when a previous clearing left an empty image index behind.
      let sql = freely(this.#ctx.storage, undefined, this.#measure)
      if (!hasImages(sql) && !populated(sql, 'face_embedded')) {
        return new Response(null, { status: 204 })
      }
    }
    let inspecting = path == '/inspect'
    if (inspecting && (!kernel || request.method != 'GET')) {
      return json({ error: 'NotFound', message: 'no route' }, 404)
    }
    let listing = waking && listingDoor(request, url, kernel)
    let name = request.headers.get('x-store')
    // Before the door asks the ceiling: an instance restarted past a window
    // (a deploy restarts every object) refuses here, before its start would
    // name its payer.
    this.#paying(name)
    if (waking && !listing && !inspecting && name) {
      this.#prepare(name).catch(() => {})
    }
    let checked = this.#awake()
    let awake = typeof checked == 'boolean'
      ? checked
      : await waitingOn('dormancy', () => checked)
    if (inspecting) {
      try {
        let sql = driver(this.#ctx.storage, undefined, this.#measure)
        let state = inspectRetained(sql, name ?? '', !awake)
        if (state) {
          return this.#physicalInspection(sql, url.searchParams, state) ??
            refuse(
              new Refused(
                awake
                  ? 'the store has no graph tables or write to dry-run'
                  : 'a dry run needs the app running; omit seq for physical inspection, ' +
                    'or app_restore with the trash eid from app_list before a dry run',
              ),
            )
        }
      } catch (e) {
        if (stopped(e)) return refuse(e)
        throw e
      }
    }
    if (!awake) {
      if (kernel && request.method == 'GET' && path == '/writes') {
        let sql = driver(this.#ctx.storage, undefined, this.#measure)
        let at = url.searchParams
        let seq = at.has('seq') ? Number(at.get('seq')) : undefined
        return Response.json(
          writes(writeLog(sql), seq, at.get('recent') == '1'),
        )
      }
      // A store in the trash still answers the kernel's trusted read: a
      // store merge reads a retired app's rows without restoring it.
      let reading = kernel && request.method == 'GET' && path == '/query' &&
        url.searchParams.get('trusted') == '1'
      if (
        clearing || reading ||
        kernel && path == '/move' && request.method == 'POST'
      ) {
        await this.#ensureStarted(request)
        if (this.#refused) return this.#stalled()
        let leave = await this.#enter(false)
        try {
          return await this.#serve(request)
        } finally {
          leave()
        }
      }
      if (kernel && path == '/' && request.method == 'DELETE') {
        await this.#forgetAppCopy(name ?? '')
        await clearStorage(this.#ctx.storage)
        return json({ ok: true })
      }
      return this.#missing(request)
    }
    // A stopped object (`#ceiling`) answers a read at once with how long to
    // wait, and keeps a person's write for the window's end (`#write`). The
    // log authorizes it over the started graph, so an object that has so far
    // answered only fitted reads (`#plain`) starts for it: the start opens
    // free of the ceiling (`#start`). A write on a branch is a draft's test
    // data (`#onBranch`), which the log would land on main.
    let writing = logged(request) && !request.headers.has(BRANCH)
    let stop = this.ceiling.refusal(writing)
    if (stop && writing && !this.#started.ran) {
      try {
        await this.#ensureStarted(request)
      } catch (e) {
        if (!stopped(e)) throw e
      }
    }
    if (stop && (!writing || !this.#started.ran || !this.#sql)) {
      return refuse(stop)
    }
    if (
      waking && !stop && !this.#rewound && path == '/uses' &&
      request.method == 'GET'
    ) {
      let borrowing = this.#borrowing(request)
      if (borrowing) return borrowing
    }
    let probe: Tally = new Map()
    if (listing && !stop) {
      let plain = await tallying(
        probe,
        () => this.#plain(request, path == WAKE),
      )
      if (plain) return countedAnswer(plain, probe)
      if (this.#dormant) return this.#missing(request)
    }
    if (
      kernel && path == WAKE && request.method == 'GET' && name &&
      !ownStore(name)
    ) {
      this.#warmStart(request, name)
      return new Response(null, { status: 204 })
    }
    if (!stop) await waitingOn('start', () => this.#ensureStarted(request))
    let across = stop ? null : await this.#across(request)
    if (across) return across
    let tally = this.#pending
    this.#pending = new Map()
    for (let [name, value] of probe) hop(name, value, tally)
    waited(tally, waking, woke, this.#now())
    let run = () =>
      tallying(tally, async () => {
        let base = request.headers.get('x-yak-base-release')
        let restore = kernel && (path == APP_REWIND || path == '/restore') &&
          request.method == 'POST' &&
          !!name && !!this.#rewindOf(name)
        if (restore) this.#restoring++
        let leave: (() => void) | undefined
        let answer: Response
        try {
          // An effect can call this store. Let it finish before taking the
          // exclusive visit, while the alarm holds off new effects.
          if (restore) await Promise.all(this.#effectWork)
          leave = await elapsed(
            'draft_wait',
            () => this.#enter(base != null || restore),
          )
          if (writing) {
            answer = await elapsed(
              'apply_wait',
              () => answering.run(true, () => this.#log.write(request)),
            )
            // The runtime already holds the directory's response for SQLite.
            // Measure that wait here so it shows beside the apply and vault.
            if (
              path == '/apply' && answer.ok && name == PLATFORM_STORE &&
              this.#ctx.storage.sync
            ) {
              await this.#confirming(() =>
                elapsed(CONFIRM_WAIT, () => this.#durable())
              )
            }
          } else {
            let no = await elapsed('ready_wait', () => this.#ready(request))
            if (no) answer = no
            else {
              // Writes kept during an outage land before a read is answered.
              // Recovery must be reachable even when a pending write cannot
              // finish: inspecting it is how a caller learns what to fix.
              if (
                !['/writes', '/inspect'].includes(new URL(request.url).pathname)
              ) {
                await elapsed(
                  'settle_wait',
                  async () => await this.#log.settle(),
                )
              }
              answer = await elapsed(
                'serve_wait',
                () => this.#serve(request, notice),
              )
            }
          }
        } finally {
          try {
            if (base != null) {
              // A candidate may have refused while fitting its schema. Its
              // transaction left the serving rows intact, but #build may have
              // replaced part of this incarnation's graph before it failed.
              // Restore the serving release and rebuild it before admitting
              // another request. A serving schema that also fails stays
              // refused, so fixed code can heal it on the next incarnation.
              let refused = this.#refused
              this.#refused = null
              await this.#select(
                new Request('http://store/', {
                  headers: { 'x-yak-release': base },
                }),
              )
              if (refused && !this.#refused) {
                this.#boot()
              }
            }
          } finally {
            this.#profile?.flush()
            leave?.()
            if (restore && --this.#restoring == 0 && !this.#rewound) {
              this.#owedEffects()
            }
          }
        }
        if (
          (answer.ok || answer.status == 101) &&
          ['/query', '/apply', '/call', '/storage', '/ws'].includes(path) &&
          (request.headers.has('x-yak-person') ||
            request.headers.has('x-yak-via'))
        ) {
          this.#used()
        }
        return countedAnswer(answer, tally)
      })
    try {
      return await (this.#profile
        ? this.#profile.run(routeKind(request), run)
        : run())
    } catch (error) {
      if (error instanceof Refused) {
        return (error as Refused & { status?: number }).status == 503
          ? json({ error: error.name, message: error.message }, 503)
          : refuse(error)
      }
      if (error instanceof Error && error.name == 'Refused') {
        return refuse(new Refused(error.message))
      }
      // The invocation that passed a window meets the ceiling mid-way: a
      // read answers as a stopped one does.
      if (stopped(error)) return refuse(error)
      throw error
    }
  }

  #physicalInspection(
    sql: Driver,
    at: URLSearchParams,
    state?: ReturnType<typeof inspectRetained>,
  ): Response | undefined {
    try {
      let shown = inspected(sql, at)
      if (!shown) return
      return Response.json({
        ...shown,
        ...(state ? { state } : {}),
        ...(shown.physical
          ? { running: { version: versionOf(this.#bind.CF_VERSION_METADATA) } }
          : {}),
      })
    } catch (e) {
      if (e instanceof RangeError) return refuse(new Refused(e.message))
      throw e
    }
  }

  /** Everything before a door: the object brought up to date and told what
   * it is. A refusal to start is the answer, when there is one. */
  async #ready(request: Request): Promise<Response | null> {
    if (this.#refused) return this.#stalled()
    await this.#prepare(
      request.headers.get('x-store') ?? this.#get('name') ?? '',
    )
    await this.#learn(request)
    if (this.#refused) return this.#stalled()
    let selected = await this.#select(request)
    if (this.#refused) return this.#stalled()
    // A read does not owe deployment work. App declarations, descriptions and
    // shipped rows are installed by deployment POSTs, never by an eviction.
    if (selected.deploymentMoved) await this.#deployed('queue')
    // A platform store's deploy is every commit on main, and the request that
    // first finds one is somebody's: it arms the alarm for the pass and is
    // served at an ordinary wake's cost.
    if (this.#deployArmed != this.#version() && this.#deploying()) {
      this.#deployArmed = this.#version()
      await this.#arm(this.#soon(), 'deploy')
    }
    for (let run of selected.effects) await run()

    return null
  }

  // ---- across the homes of the words this app borrows (homes.ts) ----------
  // A door that asks for it (`ACROSS`) is answered across this store and the
  // homes of the words its app uses (@yaks/reach): a read naming one of them,
  // any write while it borrows from a home the caller may read, and the
  // words its pages load. It is taken ahead of the write log and the draft
  // gate, since this store's own part comes back through this door as any
  // caller's does (`#itself`), and so is logged, gated and counted as one.
  // Null where this store answers alone.
  async #across(request: Request): Promise<Response | null> {
    let url = new URL(request.url), path = url.pathname
    if (request.headers.get(ACROSS) != '1' || !ACROSSED.includes(path)) {
      return null
    }
    if (storeKind(this.#get('name') ?? '') != 'app') return null
    // The words it uses are the release it serves, selected as any request
    // finds one; a store that cannot start answers as it answers alone.
    let leave = await this.#enter(false)
    try {
      if (await this.#ready(request)) return null
    } finally {
      leave()
    }
    let uses = JSON.parse(this.#held(request, 'uses')) as Uses
    if (!Object.keys(uses).length) return null
    let line = url.searchParams.get('q') ?? ''
    if (path == '/query' && !borrows(line, uses)) return null
    if (path == '/apply' && !crosses(request)) return null
    let app = request.headers.get('x-yak-app') ?? this.#get('app')
    if (!app) return null
    let who = vouchedAs(request.headers)
    let found = await homesOf(
      this.#bind as Env,
      this.#directory(),
      app,
      uses,
      personAtHome(app, who),
    )
    let refusal = found && path == '/query' && unlent(found, who, line, uses)
    if (refusal) return this.#refusal(refusal)
    let speaks = request.headers.get('x-yak-speaks')
    let reach = found && reachIn(found, who, {
      door: this.#itself(request.headers),
      headers: speaks ? { 'x-yak-speaks': speaks } : {},
    })
    if (!reach || reach.length < 2) return null
    return await this.#composed(reach, uses)(request)
  }

  // The answer across `reach`, in the store's own wire, refusals included at
  // the status the kernel's doors give them (defects.ts `refusing`): a home's
  // refusal keeps its own.
  #composed = (reach: Reach[], uses: Uses): Handler =>
    served(async (request) => {
      let env = this.#bind as Env
      let url = new URL(request.url)
      try {
        // A wide listing across homes pages within the read budget as this
        // store's own listing does: each window is one member read.
        if (url.pathname == '/query') {
          return await this.#appQueryPage(request, async (page) => {
            let at = new URL(page.url)
            try {
              return Response.json(
                await read(
                  env,
                  reach,
                  wholeLine(at.searchParams.get('q') ?? ''),
                  at.searchParams.get('live') == '1',
                ),
              )
            } catch (e) {
              return this.#refusal(e)
            }
          })
        }
        if (url.pathname == '/apply') {
          let said = (name: string) => {
            let value = request.headers.get(name)
            return value == null ? {} : { [name]: value }
          }
          let out = await written(
            env,
            reach,
            reach[0],
            JSON.parse(await readBody(request)),
            { ...said('x-yak-title'), ...said(IDEMPOTENCY), ...said(INTENT) },
            url.searchParams.has('check'),
          )
          return Response.json(
            out.bundles,
            out.unread
              ? { headers: { [UNREAD_ROWS]: String(out.unread) } }
              : {},
          )
        }
        // The words a page loads: this store's, as it answers them alone,
        // and the borrowed ones, from their homes' declarations.
        let own = reach[0].door!
        let [local, borrowed] = await Promise.all([
          own.consume<VocabDoc[]>('/vocab.json', whole),
          borrowedDocs(env, reach, uses),
        ])
        let docs = withBorrowedDocs(local, borrowed)
        if (url.pathname == '/vocab.json') return Response.json(docs)
        let { keywords } = await own.consume<Pick<Vocab, 'keywords'>>(
          '/api/vocab',
          whole,
        )
        return Response.json({ docs, keywords })
      } catch (e) {
        return this.#refusal(e)
      }
    }, { route: () => 'across', tags: () => this.#tags() })

  // A refusal across homes, in the store's own wire, at the status the
  // kernel's doors give it (defects.ts `refusing`).
  #refusal = (e: unknown): Response =>
    Response.json({
      error: e instanceof Error ? e.name : 'Error',
      message: e instanceof Error ? e.message : String(e),
      ...(misfit(e) ? { misfit: true } : {}),
    }, { status: refusing(e, this.#tags()) })

  // This store as a member of its own reach: each request made with `base`'s
  // headers beneath its own, its caller and words included, and answered by
  // this object alone.
  #itself(base: HeadersInit): StoreDoor {
    let held = new Headers(base)
    for (let h of [ACROSS, IDEMPOTENCY, 'content-type', 'content-length']) {
      held.delete(h)
    }
    return opened((req) => {
      let headers = new Headers(held)
      req.headers.forEach((value, name) => headers.set(name, value))
      return this.#fetch(new Request(req, { headers }))
    })
  }

  // The words this app uses from other homes, as the serving release says.
  #uses = (): Uses => {
    let said = this.#get('uses') ?? '{}'
    if (said != this.#usesSaid?.[0]) this.#usesSaid = [said, JSON.parse(said)]
    return this.#usesSaid![1]
  }
  #usesSaid?: [string, Uses]

  // Whether a read is answered across homes (`#across`): its door asks for
  // that, and its line names a word this app borrows. Any other read is this
  // store's alone.
  #reaching = (request: Request): boolean =>
    request.headers.get(ACROSS) == '1' &&
    borrows(new URL(request.url).searchParams.get('q') ?? '', this.#uses())

  // A page's watches of lines naming a borrowed word, on main or a branch:
  // each answered across this store and the homes of its words as the
  // watch's opener (@yaks/api/reached), asked again on each commit here
  // and on each home's news (`/heard`). Each read asks the homes with this
  // store's name beside (`HEED`), so a home knows whom to tell. Where its
  // homes are, and who may read them, is the directory's word as each round
  // of reads asks it: the reads one commit or one home's news raises share
  // an answer per person, and the next round asks again.
  #lending(branch: number | undefined, feed: () => void): Reached {
    let asking = new Map<string | null, Promise<Homes | null>>()
    let homes = (app: string, uses: Uses, asker: Who) => {
      let person = personAtHome(app, asker)
      let same = asking.get(person)
      if (same) return same
      let found = homesOf(
        this.#bind as Env,
        this.#directory(),
        app,
        uses,
        person,
      )
        .finally(() => asking.delete(person))
      asking.set(person, found)
      return found
    }
    return reached({
      read: async (line, opts, writer) => {
        feed()
        let name = this.#name() ?? ''
        let asker = this.#opener(opts, writer)
        let speaks: Record<string, string> = opts?.speaks
          ? { 'x-yak-speaks': JSON.stringify(opts.speaks) }
          : {}
        let door = this.#itself({
          'x-store': name,
          ...(branch == null ? {} : { [BRANCH]: String(branch) }),
          ...vouched(asker),
          ...speaks,
        })
        let app = this.#get('app')
        let uses = this.#uses()
        let at = app && await homes(app, uses, asker)
        if (!at) {
          let rows = await door.consume<Row[] | Reduced>(
            `/query?q=${encodeURIComponent(line)}&listing=1`,
            whole,
          )
          return Array.isArray(rows) ? listed(rows, line) as Bundle[] : rows
        }
        let refusal = unlent(at, asker, line, uses)
        if (refusal) throw refusal
        let reach = reachIn(at, asker, { door, headers: speaks }, {
          [HEED]: name,
        })
        return await read(this.#bind as Env, reach, line as Line) as
          | Bundle[]
          | Reduced
      },
      refused: (error, line) => this.#mistook(error, line),
      tags: this.#tags(),
    })
  }

  // Who opened a socket's watch, as the door that let the socket in vouched
  // them (`#auth`, `#authority`): what its HTTP door hands a store it asks
  // (`vouchedAs`). Its person and level are the socket's as they stand now
  // (`sockets`' `read`); each home's standing is read by `homesOf`.
  #opener(opts?: ReadOpts, writer?: PeerWriter): Who {
    let v = this.#authority(writer?.actor)
    let via = v?.via ?? writer?.actor?.via
    return {
      person: opts?.person ?? null,
      role: (opts?.level ?? null) as Role | null,
      ...(opts?.roles ? { roles: [...opts.roles] } : {}),
      ...(opts?.passes ? { passes: [...opts.passes] } : {}),
      ...(v?.actor ? { actor: v.actor } : {}),
      ...(via ? { via } : {}),
      ...(v?.browsers?.length ? { browsers: v.browsers } : {}),
      ...(opts?.administrative ? { administrative: true } : {}),
      ...(v?.visit ? { visit: { kept: false } } : {}),
    }
  }

  // Who is told of a commit here (`#herald`), as this store keeps them: the
  // stores borrowing its words, by name, and the Operators subscribed to it,
  // by space.
  #told = (list: Listening): string[] => JSON.parse(this.#get(list) ?? '[]')

  // Who was heard asking when (a count, not a clock, which stands still in
  // an object), so one that answered nobody watches is forgotten only if it
  // asked nothing since it was told.
  #heeded = new Map<string, number>()
  #heeds = 0

  // A store whose pages watch words this app homes asked a read of them, or
  // an Operator whose subscription watches this app read it: it is told of
  // the next commit here.
  #heed(list: Listening, id: string) {
    this.#heeded.set(`${list} ${id}`, ++this.#heeds)
    let held = this.#told(list)
    if (!held.includes(id)) {
      this.#put(list, JSON.stringify([...held, id].sort()))
    }
    this.#feed()
  }

  // A commit here, told to each store that borrows from it and each
  // Operator watching it a beat later, so a burst of commits is told once
  // and the write that made it never waits on the telling (running.ts
  // `BEAT`). One that answers nobody watches any more, or that is gone, is
  // forgotten (`#heed`).
  #heralding = false
  #herald() {
    let ns = this.#bind.STORE
    let bind = this.#bind
    let tells: [Listening, (id: string) => Promise<Response>][] = []
    if (ns) {
      tells.push([
        'borrowers',
        (name) => storeOf(ns, name)(HEARD, { method: 'POST' }, KERNEL),
      ])
    }
    if (bind.BUILDER) {
      tells.push([
        'operators',
        async (space) =>
          (await import('./build-door.ts')).heard(bind as Env, space),
      ])
    }
    if (this.#heralding || !tells.some(([l]) => this.#told(l).length)) return
    this.#heralding = true
    let told = new Promise<void>((done) =>
      clockOf(this.#time).after(this.#ctx.beat ?? BEAT, () => {
        this.#heralding = false
        Promise.all(tells.map(async ([list, tell]) => {
          let gone = await Promise.all(
            this.#told(list).map(async (id) => {
              let asked = this.#heeded.get(`${list} ${id}`)
              let r = await tell(id)
              await r.body?.cancel()
              return [410, 404].includes(r.status) &&
                  this.#heeded.get(`${list} ${id}`) == asked
                ? id
                : null
            }),
          )
          let left = this.#told(list).filter((id) => !gone.includes(id))
          if (left.length < this.#told(list).length) {
            this.#put(list, JSON.stringify(left))
          }
        })).catch((e) =>
          defect(e, { request: 'tell borrowers', store: this.#name() })
        ).finally(done)
      })
    )
    this.#ctx.waitUntil?.(told)
  }

  // A home's word moved (`#herald`): every page watching a line across homes
  // is answered again. Nobody watching here is said with 410, so the home
  // stops telling; a branch's sockets keep it telling while they stand.
  async #homesSpoke(): Promise<Response> {
    let branches = await Promise.all(
      [...this.#branchDoors.values()].map((on) => on.catch(() => null)),
    )
    let watching = [this.#afar, ...branches.map((on) => on?.afar)]
      .filter((one): one is Reached => !!one?.watching())
    for (let one of watching) this.#ctx.waitUntil?.(one.hear())
    let held = watching.length ||
      this.#ctx.getWebSockets().some((ws) =>
        branchOfSocket(this.#ctx, ws) != null
      )
    return new Response(null, { status: held ? 204 : 410 })
  }

  // ---- the write log's door (T-37968, @yaks/api/receipts `door`) -----------
  // A word, for a report from an object that may be too broken to say it.
  #said(k: Word): string | null {
    try {
      return this.#get(k)
    } catch {
      return null
    }
  }

  #name = () => this.#said('name')

  // What this store's doors add to each failure they report (@yaks/api
  // `Tags`): which store it is, once it knows.
  #tags = (): Tags => {
    let name = this.#name()
    return name ? { store: name } : {}
  }

  #roleDefinitions(names: string[]) {
    let rows = names.some((name) => !builtIn(name)) && this.#graph
      ? roleRows(this.#graph.storage)
      : []
    return Array.isArray(rows) ? rows : []
  }

  #roleLevel(names: string[]) {
    return roleLevel(names, this.#roleDefinitions(names))
  }

  // Whether any of these passes works now, as this store's rows say: the
  // standing a browser that holds nothing else keeps (@yaks/member/passes).
  #passesOpen(eids: string[]) {
    let rows = this.#graph ? this.#graph.storage.get(eids, [PASS]) : []
    let now = this.#now()
    return Array.isArray(rows) &&
      rows.some((row) => passOpen(row[PASS] as Comp | undefined, now))
  }

  // A person's standing in this app. Where the seat and grants fall short of
  // `enough` for the act, the platform's admin stands as an owner, as at every
  // tool door (tool.ts `admin`), so what it set going keeps running in a space
  // where it holds no seat. Only then is the directory asked who the admin is.
  async #standing(
    dir: ReturnType<typeof directory>,
    space: Parameters<typeof dir.role>[0],
    app: Parameters<typeof dir.appGrants>[0],
    person: string | null,
    enough: (role: Level | null) => boolean,
  ) {
    if (!person) return appStanding(null, null)
    let seat = await dir.role(space, person)
    if (seat == 'owner') return appStanding(seat, null)
    let names = (await dir.appGrants(app, person)).map((g) => g.access)
    let standing = appStanding(seat, names, this.#roleDefinitions(names))
    if (enough(standing.role)) return standing
    let { admin } = await import('./tool.ts')
    return await admin({ dir, person }) ? appStanding('owner', null) : standing
  }

  #vouchOf(request: Request): Vouch {
    let v = vouchOf(request)
    return v.roles ? { ...v, level: this.#roleLevel(v.roles) } : v
  }

  // The app's own worker (dispatch.ts `owning`, `env.APP`) is the app's server
  // code: it reads its people's private rows to serve them, as a person's
  // read never does (@yaks/member `personal`). A person's eid is never an
  // app's, so only the kernel's own grant names this store's app.
  #callerRead(request: Request): ReadOpts {
    let vouch = this.#vouchOf(request)
    return {
      ...spoken(request),
      ...appReader(vouch),
      administrative: request.headers.get('x-yak-administrative') == '1' ||
        (!!vouch.person && vouch.person == this.#get('app')),
    }
  }

  #spokenWrites(
    request: Request,
    rows: Bundle[],
  ): Bundle[] | Promise<Bundle[]> {
    let speaks = spoken(request).speaks
    let spokenRows = speaks
      ? rows.map((b) => ({ ...b, $speaks: speaks }))
      : rows
    return this.#get('name') == PLATFORM_STORE
      ? prepareCredentialWrites(this.#graph, vaultOf(this.#bind), spokenRows)
      : spokenRows
  }

  /** Every door but the write log's, for an object that is ready. */
  #serve(request: Request, notice: number | null = null): Promise<Response> {
    return this.#routeStanding(request, () => this.#answer(request, notice))
  }

  #uploadReads?: {
    app: string
    read: ReturnType<typeof import('@yaks/platform/uploads').uploadReads>
  }
  async #uploadServable(request: Request): Promise<Response> {
    let { servableUploads, uploadReads, uploadAddress, UPLOAD_BATCH } =
      await import('@yaks/platform/uploads')
    let app = this.#get('app')
    let batch = request.method == 'POST'
    let query = new URL(request.url).searchParams
    let asks: unknown = batch
      ? await request.json()
      : [{ sha: query.get('sha'), eid: query.get('rep') }]
    if (
      !app || !Array.isArray(asks) || !asks.length ||
      asks.length > UPLOAD_BATCH || !asks.every(uploadAddress)
    ) {
      return json({ error: 'NotFound', message: 'no route' }, 404)
    }
    await this.#auth(request)
    let read = (all: typeof asks) =>
      servableUploads(
        (line) => this.#graph.read(line as Line, { person: null, level: null }),
        app,
        all,
      )
    if (batch) return json(await read(asks))
    if (this.#uploadReads?.app != app) {
      this.#uploadReads = { app, read: uploadReads(read) }
    }
    return json(await this.#uploadReads.read(asks[0]))
  }

  async #answer(request: Request, notice: number | null): Promise<Response> {
    let path = new URL(request.url).pathname
    let kernel = request.headers.get('x-yak-kernel') == '1'
    // Brought up for the request behind it (door.ts `WAKE`), and nothing more.
    if (path == WAKE && kernel) return new Response(null, { status: 204 })
    if (
      path == MEND_PATH && kernel && request.method == 'POST' &&
      this.#get('name') == PLATFORM_STORE
    ) {
      let copy = this.#copy()
      if (copy) await this.#mend(copy)
      return new Response(null, { status: 204 })
    }
    if (kernel && path == '/role-reach' && request.method == 'GET') {
      return Response.json(
        await this.#graph.rows('.count', this.#callerRead(request)),
      )
    }
    let branch = path.startsWith('/branches')
      ? null
      : request.headers.get(BRANCH)
    if (branch != null && !/^\d+$/.test(branch)) {
      throw new Refused(`no branch ${branch}`)
    }
    if (kernel && path == '/visitor-stream' && request.method == 'GET') {
      let { streamChat } = await import('@yaks/platform/visitor-stream')
      let subs = branch == null
        ? this.#subs!
        : (await this.#doorsOn(Number(branch))).subs
      return streamChat(request, subs)
    }
    if (branch != null) {
      return await this.#onBranch(request, path, Number(branch))
    }
    if (
      kernel && (path == '/uploads/servable' && request.method == 'GET' ||
        path == '/uploads/permissions' && request.method == 'POST')
    ) {
      return await this.#uploadServable(request)
    }
    if (
      TRASH_DOORS.includes(path)
    ) {
      if (!kernel) await this.#auth(request)
      return trashDoor(
        request,
        kernel ? this.#kernelGraph(this.#graph) : this.#graph,
        this.#get('name') == PLATFORM_STORE,
        (shas) => this.#dropUploads(shas),
        (write) => {
          if (!this.#appCopy()) return write()
          return this.#mutateApp('purge app history', () => {
            let done = write()
            if (isPromise(done)) {
              throw new Error('App purge must be synchronous')
            }
          })
        },
      )
    }
    if (path == '/signup' && kernel) {
      let { signupIn } = await import('./signup.ts')
      return signupIn(request, this.#stored(this.#graph))
    }
    if (path == '/calendar' && kernel) {
      let { calendarIn } = await import('./calendar.ts')
      return calendarIn(request, this.#stored(this.#graph))
    }
    // An app's form, whoever asks (@yaks/forms/routes): the edge vouches the
    // person and answers the browser (forms.ts).
    if (path.startsWith(FORM) && kernel) {
      return await this.#form(request, this.#graph)
    }
    if (path == '/notices' && kernel) {
      return subscription(request, this.#stored(this.#graph))
    }
    if (path == '/person/ws' && kernel && this.#name() == PLATFORM_STORE) {
      let read = this.#callerRead(request)
      let person = read.person
      return this.#live.accept(
        request,
        read,
        undefined,
        person && request.headers.get(PAGE_PRESENCE) == '1'
          ? {
            tags: [pageTag(person)],
            opened: (ws) => {
              ws.serializeAttachment({
                ...ws.deserializeAttachment() as object,
                page: true,
              })
              let work = this.#pageChanged(person, ws, undefined, QUIET_TAB)
                .catch((error) =>
                  defect(error, {
                    request: 'page presence open',
                    store: PLATFORM_STORE,
                  })
                )
              this.#ctx.waitUntil?.(work)
            },
          }
          : undefined,
      )
    }
    if (
      path == '/whereabouts' && kernel && this.#name() == PLATFORM_STORE &&
      (request.method == 'GET' || request.method == 'POST')
    ) {
      let people = await whereaboutsAsked(request)
      return Response.json(await this.#pageWhereabouts(this.#graph, people))
    }
    if (path.startsWith('/branches') && kernel) {
      return this.#branching(request, path)
    }
    if (path == '/used') {
      if (
        !kernel || request.method != 'POST' ||
        this.#get('name') != PLATFORM_STORE
      ) {
        return json({ error: 'NotFound', message: 'no route' }, 404)
      }
      let { eid, word } = await request.json() as {
        eid?: unknown
        word?: unknown
      }
      if (typeof eid != 'string' || !/^[a-zA-Z0-9_-]+$/.test(eid)) {
        return json(
          { error: 'Refused', message: 'an entity id is required' },
          400,
        )
      }
      let mark = word == 'changed' || word == 'errored' ? String(word) : null
      let [row] = await this.#graph.read(
        line`.entity.eid=${eid} ${
          sub(mark ? line`?${mark}` : line`?used ?person ?email`)
        }`,
      )
      if (!row) {
        return json({ error: 'NotFound', message: 'no such entity' }, 404)
      }
      // The hour's first use says when it happened; the answer names the
      // hour's end, which is how long a caller holds its receipt.
      let kept = mark ?? 'used'
      let previous = (row[kept] as Comp | undefined)?.at
      if (stale(previous)) {
        let at = new Date().toISOString()
        await this.#asIs([{ entity: { eid }, [kept]: { at } }], {
          stamp: false,
        })
        if (!mark && row.person && returned(previous, at)) {
          let who = (row.email as { address?: string } | undefined)?.address
          let funnel = await import('./funnel.ts')
          funnel.step(this.#bind, 'returned', undefined, { who: who ?? null })
        }
      }
      return json({ at: useUntil() })
    }
    // Which eids an app's store may hold, as the store says it (eid-filter.ts):
    // the key of its filter's bytes (with inline bytes for small filters),
    // or null when it holds an eid the filter lacks. The store waits for this
    // before it answers the write that moved it, so a read across the reach
    // never trusts a filter missing an eid that write made. A read across a
    // reach asks it as the read begins
    // (`GET`, the keys of the apps named), so what it trusts is what the
    // stores say now, however long ago the reach was read.
    if (
      path == '/eids' && request.method == 'GET' && kernel &&
      this.#get('name') == PLATFORM_STORE
    ) {
      let params = new URL(request.url).searchParams
      let apps = (params.get('apps') ?? '')
        .split(',')
        .filter((eid) => /^[a-zA-Z0-9_-]+$/.test(eid))
      let rows = apps.length
        ? await this.#graph.read(line`.entity.eid=${apps} ?eids`)
        : []
      let inline = params.has('inline'), bucket = this.#bind.BLOBS
      if (
        inline && bucket && !this.#eidsFilling && rows.some((r) => {
          let value = published(r.eids)
          return value && value.inline == null
        })
      ) {
        // Old stores may never be touched (their filters keep them asleep).
        // Fill the directory behind the lookup, without waiting for a store
        // to republish. A concurrent write can supersede any of these rows.
        let offset = this.#eidsFillOffset
        this.#eidsFillOffset += FILL
        let fill = this.#eidsFilling = apart(() =>
          filterBackfill(rows, bucket, async (patch) => {
            try {
              await this.#asIs([patch], { stamp: false })
            } catch (error) {
              if (!(error instanceof Stale)) throw error
            }
          }, offset).catch((error) => {
            defect(error, { request: 'eid filter backfill' })
          }).finally(() => {
            this.#eidsFilling = undefined
          })
        )
        this.#ctx.waitUntil?.(fill)
      }
      return Response.json(filterReply(rows, inline))
    }
    if (path == '/eids') {
      if (
        !kernel || request.method != 'POST' ||
        this.#get('name') != PLATFORM_STORE
      ) {
        return json({ error: 'NotFound', message: 'no route' }, 404)
      }
      let { eid, store, filter, inline } = await request.json() as {
        eid?: unknown
        store?: unknown
        filter?: unknown
        inline?: unknown
      }
      if (
        typeof eid != 'string' || !/^[a-zA-Z0-9_-]+$/.test(eid) ||
        typeof store != 'string' ||
        (filter !== null &&
          (typeof filter != 'string' || !/^[0-9a-f]{64}$/.test(filter)))
      ) {
        return json(
          {
            error: 'Refused',
            message: 'an app id, its store and a filter key, or null, are ' +
              'required',
          },
          400,
        )
      }
      // Only the store the app's row names says what the app holds: a
      // preview's or a copy's store holds other rows.
      let [app] = await this.#graph.read(line`.entity.eid=${eid} ?app`)
      if ((app?.app as { store?: string } | undefined)?.store != store) {
        return json({ error: 'NotFound', message: 'no such app store' }, 404)
      }
      let eids = filter
        ? { filter, inline: checkedInline(filter, inline) }
        : null
      await this.#asIs([{ entity: { eid }, eids }], { stamp: false })
      return new Response(null, {
        status: 204,
        headers: { [EIDS_INLINE]: '1' },
      })
    }
    // An app's code sent a query in a retired spelling (T-123000): the hour it
    // last did, one row per app and spelling, for whoever means to drop the
    // grammar's translation of it (M-37853).
    if (path == '/translated') {
      if (
        !kernel || request.method != 'POST' ||
        this.#get('name') != PLATFORM_STORE
      ) {
        return json({ error: 'NotFound', message: 'no route' }, 404)
      }
      let { eid, spelling } = await request.json() as {
        eid?: unknown
        spelling?: unknown
      }
      if (
        typeof eid != 'string' || !/^[a-zA-Z0-9_-]+$/.test(eid) ||
        typeof spelling != 'string' || spelling.length > 200 ||
        !isRetired(spelling)
      ) {
        return json(
          {
            error: 'Refused',
            message: 'an app id and one retired spelling are required',
          },
          400,
        )
      }
      let [app] = await this.#graph.read(line`.entity.eid=${eid}`)
      if (!app) {
        return json({ error: 'NotFound', message: 'no such entity' }, 404)
      }
      let row = identityEid('translated', [eid, spelling])
      let [held] = await this.#graph.read(line`.entity.eid=${row} ?translated`)
      let at = useUntil()
      let previous = (held?.translated as Comp | undefined)?.at
      if (typeof previous == 'string' && previous >= at) at = previous
      else {
        await this.#asIs([{
          entity: { eid: '$translated' },
          translated: { app: eid, spelling, at },
        }], { stamp: false })
      }
      return json({ at })
    }
    // A release belongs to the store, not a subscription. Tell even sockets
    // whose page has not subscribed yet; the page decides when to reload.
    if (path == '/attribute') {
      if (!kernel || request.method != 'POST') {
        return json({ error: 'NotFound', message: 'no route' }, 404)
      }
      let { via, by } = JSON.parse(await readBody(request)) as {
        via?: unknown
        by?: unknown
      }
      if (typeof via != 'string' || typeof by != 'string' || !via || !by) {
        return json({
          error: 'Refused',
          message: 'attribution needs via and by',
        }, 400)
      }
      // #asIs supplies trust and preserves the graph's journal and observers.
      let g = this.#kernelGraph(this.#graph)
      return Response.json(await attributed(g, via, by))
    }
    if (notice != null) {
      let space = request.headers.get('x-yak-space')
      if (space && this.#get('space') != space) this.#put('space', space)
      return announceRelease(
        notice,
        (packet) => this.#broadcast(packet, 'POST /released'),
      )
    }

    // A write to the draft this store previews (preview.ts `told`), told to
    // every page on its link the way a release is.
    if (path == '/drafted') {
      return drafted(
        request,
        (packet) => this.#broadcast(packet, 'POST /drafted'),
      )
    }
    if (path == '/api/vocab') {
      return this.#route(new Request(new URL('/vocab', request.url), request))
    }
    if (path == '/vocab') return this.#vocabDoor(request)
    if (path == '/seed') return this.#seedDoor(request)
    // Every word this store speaks, as the documents its vocabulary was loaded
    // from: the platform's and the app's own together, where `/vocab` is the
    // app's alone. A page's @yaks/client loads them, so it routes and admits
    // what this store does and never declares a word again (T-40511).
    if (path == '/vocab.json') {
      let speaks = spoken(request).speaks
      return Response.json(
        speaks
          ? compile(
            [
              ...sessionRows(),
              ...lensesIn([
                lensDocAt(this.#name() ?? '', meant(this.#get('vocab'))),
              ]),
            ],
            speaks,
          ).schema(this.#vocab.docs)
          : this.#vocab.docs,
      )
    }
    // The three slots beside the vocabulary: the words this app uses but does
    // not home (T-32728), the tools it declares (T-32685), and what the object
    // weighs. None is graph data — a declaration holds no rows and a byte count
    // is not one — so each is a word in this object's own memory, and the
    // kernel is the only caller.
    if (path == '/uses') return this.#slot(request, 'uses')
    if (path == '/storage') {
      return storageDoor(
        request,
        (key) => this.#get(key as Word),
        (key, value) => this.#put(key as Word, value),
      )
    }
    if (path == '/tools') {
      let candidate = this.#candidate(request)
      let key: Word = candidate ? `tools:${candidate}` : 'tools'
      let was = this.#get(key) ?? this.#get('tools') ?? '{}'
      let answer = await this.#slot(request, 'tools')
      if (!answer.ok || request.method != 'POST') return answer
      let now = this.#get(key) ?? '{}'
      // The views this manifest names, compared: the set of pages its
      // commands draw their answers in, which is what `resources/list` is made
      // of, and the kernel tells everyone who can reach the app when it moved
      // (declared.ts `viewsMoved`). The commands themselves move no list —
      // they are not tools, and the tool roster is fixed (T-34541).
      // The rows those commands are called at (@yaks/tools `ensure`): a
      // deploy is what moves the manifest, so a deploy is what stands them up.
      if (now != was && !candidate) await this.#host.runner.ensure()
      let said = await answer.json() as Record<string, unknown>
      return Response.json({ ...said, views: viewed(now) != viewed(was) })
    }
    if (path == '/graph') {
      return Response.json({
        db: `do:${this.#get('name') ?? ''}`,
        bytes: this.#ctx.storage.sql.databaseSize,
      })
    }
    if (path == '/trace') {
      if (!kernel || request.method != 'POST') {
        return json({ error: 'NotFound', message: 'no route' }, 404)
      }
      let steered = this.#traces.steer(await request.json())
      if (typeof steered == 'string') {
        return json({ error: 'Refused', message: steered }, 400)
      }
      let space = request.headers.get('x-yak-space')
      if (space && this.#get('space') != space) this.#put('space', space)
      return json({
        ...steered,
        delivery: !!this.#bind.ERRORS,
        lifetime: 'this Store incarnation; eviction clears next and rate',
      })
    }
    if (path == '/inspect') {
      if (!kernel || request.method != 'GET') {
        return json({ error: 'NotFound', message: 'no route' }, 404)
      }
      let at = new URL(request.url).searchParams
      let physicalAnswer = this.#physicalInspection(this.#sql, at)
      if (physicalAnswer) return physicalAnswer
      let seq = at.get('seq')
      let n = Number(seq)
      if (!Number.isSafeInteger(n) || n < 1) {
        return refuse(new Refused('/inspect needs a positive seq'))
      }
      let row = this.#writes.kept(n)
      if (!row) return refuse(unheld(n, 'dry-run'))
      let original = replayed(row)
      if (poured(original)) {
        return refuse(new Refused('streaming writes cannot be dry-run'))
      }
      let bundles: Bundle[]
      try {
        bundles = decoded(this.#vocab, original.headers, row.body) as Bundle[]
        if (!Array.isArray(bundles)) throw new Error('not a batch')
      } catch {
        return refuse(new Refused('held write is not a JSON batch'))
      }
      let names = bundles.flatMap((b) =>
        Object.keys(b).filter((name) =>
          name != 'entity' && !name.startsWith('$')
        )
      )
      let physical = inspectStorage(this.#sql, 160, names)
      let checked = new URL(original.url)
      checked.searchParams.set('check', '1')
      // The dry run is one span, begun as the recording starts, and every
      // phase its apply runs is beneath it.
      let { result: answer, spans } = await record(
        this.#graph,
        () =>
          during(
            peek(this.#graph)?.begin({
              kind: 'request',
              name: 'dry run',
              package: 'worker/store',
            }),
            () => this.#apply.apply(new Request(checked, original)),
          ),
        { parent: context()?.parent },
      )
      let applied = answer.ok ? (await answer.json() as Bundle[]).length : null
      return Response.json({
        physical,
        dryRun: {
          seq: n,
          status: answer.status,
          bundles: applied,
          ms: spans[0]?.duration ?? 0,
          phases: phases(spans),
        },
      })
    }
    if (path == '/writes') {
      if (!kernel) return json({ error: 'NotFound', message: 'no route' }, 404)
      let seq = Number(new URL(request.url).searchParams.get('seq'))
      if (request.method == 'GET') {
        return Response.json(
          writes(
            this.#writes,
            Number.isSafeInteger(seq) && seq > 0 ? seq : undefined,
            new URL(request.url).searchParams.get('recent') == '1',
          ),
        )
      }
      if (request.method != 'POST' || !Number.isSafeInteger(seq) || seq < 1) {
        return refuse(new Refused('/writes retry needs a positive seq'))
      }
      if (!this.#writes.retry(seq)) {
        return refuse(unheld(seq, 'retried'))
      }
      await this.#log.mend()
      return Response.json({ seq, writes: writes(this.#writes, seq) })
    }
    // Failed effect runs back to pending with a fresh allowance, for
    // tools.ts store_effect_retry once their cause is fixed: the write
    // @yaks/effects' own effect_retry applies, then the pool works them.
    // Kernel only, like the kept writes: a run's state is the server's.
    if (path == '/effects') {
      if (!kernel) return json({ error: 'NotFound', message: 'no route' }, 404)
      let of = new URL(request.url).searchParams.get('of') ?? ''
      if (request.method != 'POST' || !of) {
        return refuse(new Refused('/effects retry needs of'))
      }
      let bundles = await settling(this.#graph, this.#vocab, 'retry', of)
      if (!bundles.length) {
        return refuse(new Refused(`${of} names no failed effect run`))
      }
      await this.#trust(bundles, null)
      this.#owedEffects()
      return Response.json({ retried: bundles.length })
    }
    // A home of words this app borrows committed (`#herald`). Kernel only:
    // only a store tells another.
    if (path == HEARD && request.method == 'POST') {
      if (!kernel) return json({ error: 'NotFound', message: 'no route' }, 404)
      return await this.#homesSpoke()
    }
    // Entities that died in another app of the space (deaths.ts): what
    // refers to them here follows its death rules, as the platform's own
    // write. Kernel only, like the effect retry.
    if (path == MOURN && request.method == 'POST') {
      if (!kernel) return json({ error: 'NotFound', message: 'no route' }, 404)
      let died: unknown
      try {
        died = (JSON.parse(await readBody(request)) as { died?: unknown }).died
      } catch (e) {
        return refuse(e, request)
      }
      if (!Array.isArray(died) || !died.every((e) => typeof e == 'string')) {
        return refuse(new Refused('a death names its eids: {died: [eid, …]}'))
      }
      let bundles = await bereft(this.#graph.outside, this.#vocab, died)
      if (bundles.length) await this.#trust(bundles, null)
      return Response.json({ changed: bundles.length })
    }
    // The app this store held is gone (tools.ts app_delete, erase.ts
    // `emptied`): everything in it, at once. Kernel only, like the trusted
    // write — a client's request never carries the flag.
    if (path == '/' && request.method == 'DELETE') {
      if (!kernel) return json({ error: 'NotFound', message: 'no route' }, 404)
      return this.#erase()
    }
    // Where this object's storage stands, and putting it back (recover.ts,
    // T-34507). Kernel only, like the erase: a whole store going backwards is
    // the platform's act on behalf of a member who may write it, and a client
    // never writes a store's path.
    if (path == APP_REWIND || path == '/restore') {
      if (!kernel) return json({ error: 'NotFound', message: 'no route' }, 404)
      return this.#recovery(request)
    }
    // The restart that wakes a restored object at its bookmark: this request
    // is failed by it, and the caller reads that as done (recover.ts).
    if (path == '/restart' && request.method == 'POST') {
      if (!kernel) return json({ error: 'NotFound', message: 'no route' }, 404)
      return this.#restart()
    }
    // Come back now for whatever the wakes are owed (`tick`): what a restore
    // says to an app out of the trash (erase.ts `untrash`), which armed
    // nothing while it sat there. Kernel only, like the erase.
    if (path == '/alarm' && request.method == 'POST') {
      if (!kernel) return json({ error: 'NotFound', message: 'no route' }, 404)
      await this.#arm(this.#now())
      return Response.json({ ok: true })
    }
    if (path == '/expires' && request.method == 'POST') {
      if (!kernel || !this.#name()?.startsWith('preview/')) {
        return json({ error: 'NotFound', message: 'no route' }, 404)
      }
      if (!this.#ctx.storage.put) {
        throw new Refused('temporary stores need durable alarms')
      }
      let expires: Expiry
      try {
        expires = expiring(await request.json())
      } catch (e) {
        return refuse(e, request)
      }
      await this.#ctx.storage.put('expires', expires)
      this.#expires = expires
      await this.clock.arm(expires.at)
      return Response.json({ ok: true })
    }
    // The mover's door (mover.ts), a sweep's one question of each store:
    // `?rehearse=1` moves one rule's rows (`rule`, else the first) inside a
    // transaction it rolls back, and says what it found and the `next` rule.
    // One a request, since a rehearsal holds the store's thread: every rule in
    // one held the directory for 9 s, its callers waiting (T-9221). Otherwise
    // the store is woken to move what it owes, and says where each rule
    // stands. Kernel only, like the alarm.
    if (path == '/move' && request.method == 'POST') {
      if (!kernel) return json({ error: 'NotFound', message: 'no route' }, 404)
      let store = this.#get('name') ?? ''
      let asked = new URL(request.url).searchParams
      if (asked.get('rehearse') == '1') {
        let moves = this.#moves(), mark = asked.get('rule')
        let at = mark ? moves.findIndex((r) => r.mark == mark) : 0
        let rule = moves[at]
        if (!rule) return Response.json({ store, rules: [] })
        let rules = this.#copyBatch.run(
          -1,
          () =>
            rehearse(
              this.#mover([], rule),
              [rule],
              this.#ctx.work?.moveRows ?? SIZE,
            ),
        )
        this.#kv.clear()
        return Response.json({ store, rules, next: moves[at + 1]?.mark })
      }
      this.#mourned()
      if (this.#owing().length || this.#credentialDraftsOwed()) {
        if (this.#dormant) {
          this.#moveOnly = true
          await this.#ctx.storage.put?.('moving', true)
        }
        await this.#arm(this.#now(), 'mover')
      }
      let rules: Standing[] = this.#moves().map((r) => ({
        mark: r.mark,
        live: runs(r, store),
        ...this.#stamp(r),
      }))
      if (store == PLATFORM_STORE) {
        let { moved, at, done } = this.#draftMove()
        rules.push({
          mark: CREDENTIAL_DRAFT_MOVE,
          live: vaulted(this.#bind),
          moved,
          at,
          done: done ? at : undefined,
        })
      }
      // The alarm the object holds once woken, so a sweep sees one that is
      // due and never comes: the mover only moves from it.
      let held = await this.#ctx.storage.getAlarm()
      let alarm = held == null ? null : new Date(held).toISOString()
      let mourned = await this.#ctx.storage.get<string>?.(MOURNED) ?? null
      return Response.json({ store, rules, alarm, mourned })
    }
    // Only the connector's checked store boundary reaches this runner. The
    // request is recorded here as the caller, just like an app command.
    if (path == '/call' && request.method == 'POST') {
      if (!kernel) return json({ error: 'NotFound', message: 'no route' }, 404)
      try {
        let {
          name,
          args,
          id = crypto.randomUUID(),
          source,
          space,
          withholds,
        } = JSON
          .parse(await elapsed('call_body_wait', () => readBody(request))) as {
            name: string
            args: Comp
            id?: string
            source?: string
            space?: string
            withholds?: Comp
          }
        let kind = storeKind(this.#get('name') ?? '')
        if (kind == 'directory' && !space) {
          throw new Refused('a directory call needs space')
        }
        let { storedTools } = await import('./package-tools.ts')
        let tools = storedTools(
          this.#host,
          kind,
          space,
          this.#anatomy?.composition,
        )
        if (!tools.some((t) => t.name == name)) {
          throw new Refused(`no store tool ${name}`)
        }
        // Name only the selected tool, never its arguments, in stall reports.
        let doing = this.#doing.getStore()
        if (doing) doing.about = name
        // A directory call is answered with what its packages owe a direct
        // caller beside its tool's answer (@yaks/connections: the
        // integration a connection goes through), as the box answers one.
        let reply = this.#host.reply
        let run = kind == 'directory'
          ? runner(this.#kernelGraph(this.#graph), {
            host: this.#graph,
            tools,
            report: (e) => void this.#broke('tool', e),
            ...reply ? { reply } : {},
          })
          : this.#host.runner
        await elapsed('call_register_wait', () => run.ensure([name]), name)
        let vouch = this.#vouchOf(request)
        this.#vouch(vouch)
        let call = signed([{
          entity: { eid: id },
          call: { to: toolEid(name), args, id, source },
          ...withholds && this.#graph.vocab.comp('withholds')
            ? { withholds }
            : {},
        }], {
          ...(vouch.person ? { by: vouch.actor ?? vouch.person } : {}),
          ...(vouch.via ? { via: vouch.via } : {}),
        })[0]
        let answer = answerOf(
          await elapsed('call_run_wait', () => run.call(call), name),
          id,
        )
        let failure = answer.find((b) => b.refusal || b.exception)
        if (failure) {
          return json({
            error: 'Refused',
            message: (failure.content as Comp)?.body,
          }, failure.exception ? 500 : 400)
        }
        return json(
          await elapsed(
            'call_speak_wait',
            async () => await this.#speak(answer),
            name,
          ),
        )
      } catch (e) {
        return refuse(e, request)
      }
    }
    if (path == '/face/clear' && request.method == 'POST') {
      if (!kernel) return json({ error: 'NotFound', message: 'no route' }, 404)
      let graph = this.#kernelGraph(this.#graph)
      await forget(graph, this.#faceIndex(graph))
      return Response.json({ ok: true })
    }
    if (path == '/face/matches' && request.method == 'GET') {
      return await this.#faceMatches(request, this.#graph)
    }
    if (path == '/documents/search' && request.method == 'POST') {
      if (!kernel) return json({ error: 'NotFound' }, 404)
      let { words, semantic, scope, person, level, browsers } = await request
        .json() as {
          words: string
          semantic: boolean
          scope?: string
          person: string | null
          browsers?: string[]
          level?: string | null
        }
      let reader = { person, level: level ?? null, browsers }
      let screen = (line: string) =>
        this.#texts.screen(line, this.#graph.scope(reader))
      let { hits: documentHits } = await import(
        '@yaks/platform/document-search'
      )
      return Response.json(
        await documentHits(
          {
            get: (ids, comps, opts) =>
              this.#graph.get(ids, comps, { ...opts, ...reader }),
          },
          {
            words: (text, { limit, within }) =>
              Promise.resolve(this.#found(text, reader, {
                limit,
                screen: within ? screen(within) ?? undefined : undefined,
              })),
            meaning: semantic
              ? ranking(() => this.#embedder(), { ...this.#texts, screen })
              : undefined,
          },
          words,
          scope,
        ),
      )
    }
    if (path == '/recover' && request.method == 'POST') {
      if (!kernel) return json({ error: 'NotFound', message: 'no route' }, 404)
      let models: typeof import('@yaks/platform/model-recovery') | undefined
      try {
        let { call } = JSON.parse(await readBody(request)) as {
          call?: unknown
        }
        if (typeof call != 'string') return json({ error: 'BadRequest' }, 400)
        models = await import('@yaks/platform/model-recovery')
        let { appModels } = await import('./models.ts')
        return Response.json(
          await models.recovering(appModels(this.#stored(this.#graph)), call),
        )
      } catch (e) {
        let none = models?.unrecoverable(e)
        if (none) {
          let [code, word, message] = none
          return json({ error: 'ModelError', code: word, message }, code)
        }
        return refuse(e, request)
      }
    }
    // The socket is a read that stays open, and it is the one door @yaks/api
    // does not answer here — hibernation is the runtime's, so `sockets` takes
    // it — which would leave it the one door with no policy on it. So it asks
    // the same seam, by hand, at the handshake. A watch of a word this app
    // borrows is answered across its home (`#lending`). The directory holds
    // no app, so nobody has standing on its own socket (`#socketStanding`):
    // its person's reads are `/person/ws`, and this one is not opened only to
    // be refused on its first frame.
    if (path == '/ws' && this.#name() == PLATFORM_STORE) {
      return json(
        { error: 'NotFound', message: 'the directory’s socket is /person/ws' },
        404,
      )
    }
    if (path == '/ws') {
      let actor
      try {
        actor = await this.#auth(request)
      } catch (e) {
        return refuse(e, request)
      }
      let read = this.#callerRead(request)
      return this.#live.accept(request, read, { actor, speaks: read.speaks })
    }
    if (path == '/query') {
      if (storeKind(this.#get('name') ?? '') == 'app') {
        let heed = request.headers.get(HEED)
        if (heed) this.#heed('borrowers', heed)
        let operator = request.headers.get(HEED_OPERATOR)
        if (operator) this.#heed('operators', operator)
      }
      return await this.#asked(request)
    }
    if (path == READS && this.#get('name') == PLATFORM_STORE) {
      return await readBatch(request, this.#asked, reset)
    }
    return await this.#route(request)
  }

  // `/query`, watched as @yaks/api watches its own doors (`served`): a
  // failure is answered with the `x-request-id` its console line names, and a
  // refusal is the caller's, answered at its status. An aggregate is not a
  // listing — `.count` answers one number — and @yaks/api's read door answers
  // bundles, which is the wrong half of the compiled statement. So it is
  // answered here, off the raw rows, in the shape every door on this platform
  // says it in. A line that does not parse is answered 400.
  #asked = served(async (request) => {
    // Capture before any yield: a read begun before a mutation cannot fill the
    // copy at the newer revision, even if its response arrives afterwards.
    let copy = this.#get('name') == PLATFORM_STORE ? this.#copy() : undefined
    if (copy && new URL(request.url).searchParams.get('mend') == '1') {
      await this.#mend(copy)
    }
    let revision = this.#get('name') == PLATFORM_STORE
      ? this.#get('directory-revision') ?? '0'
      : null
    let keep = revision == null
      ? await this.#readForCopy(request, this.#graph)
      : undefined
    let answer = await (this.#get('name') == PLATFORM_STORE &&
        request.headers.get(STATIC_QUERY) == '1'
      ? this.#directoryRead(request)
      : this.#directoryAsked(request))
    if (revision == null) {
      keep?.(answer)
      return answer
    }
    let route = answer.ok && this.#bind.SERVING_COPY &&
      regionalPageAsked(request, this.#bind.REGIONAL_ROUTE_SPACES)
    if (route) {
      let snapshot = answer.clone()
      let { key, space, app, region } = route
      this.#ctx.waitUntil?.(
        apart(async () => {
          await yielded()
          if (!await this.#confirmedDirectory(revision)) return
          let body = await snapshot.text()
          if (
            regionalPageRows(JSON.parse(body) as DirectoryRow[], space, app)
          ) {
            await this.#regional.publish(region, Number(revision), key, body)
          }
        }).catch((e) => caught(e, { request: 'regional route fill', region })),
      )
    }
    let headers = new Headers(answer.headers)
    headers.set(EPOCH, revision)
    return new Response(answer.body, { status: answer.status, headers })
  }, {
    route: () => '/query',
    tags: () => this.#tags(),
  })

  // A finite read of stored rows can fill only the epoch it began at.
  #readForCopy = async (request: Request, graph: Graph) => {
    let store = this.#get('name')
    if (
      this.#copyClosed || !store || !this.#bind.SERVING_COPY ||
      storeKind(store) != 'app' ||
      this.#get('app') !== request.headers.get('x-yak-app') ||
      this.#get('release') !== request.headers.get('x-yak-release')
    ) return
    let signed = signedQuery(store, request)
    if (!signed) return
    // Hosts that lend only the directory's older serving door cannot
    // validate a protected answer. Leave their app mutation path alone.
    if (!copyOf(this.#bind as Env)?.current) return
    let line = new URL(request.url).searchParams.get('q') ?? ''
    // Only local reads belong to this epoch. Even if a borrowed home is
    // currently unavailable, a later read could need its rows and authority.
    if (this.#reaching(request)) return
    try {
      if (
        !await storedWindow(graph, wholeLine(line), this.#callerRead(request))
      ) return
      if (this.#get('app-copy-revision') == null) {
        this.#put('app-copy-revision', '0')
        await this.#mutateApp('open app query copy', () => {})
      }
    } catch (error) {
      caught(error, { request: 'open app query copy' })
      return
    }
    let copy = this.#appCopy()
    if (!copy) return
    let at = this.#committed(), { key } = signed
    return (answer: Response) => {
      if (!answer.ok || at !== this.#committed() || this.#copyClosed) return
      let snapshot = answer.clone()
      this.#ctx.waitUntil?.(
        apart(async () => {
          let body = await snapshot.text()
          if (body.length > 64 * 1024 || this.#copyClosed) return
          if (await copy.put(at, key, body)) return
          await this.#mend(copy)
          await copy.put(at, key, body)
        }).catch((error) => caught(error, { request: 'app copy fill' })),
      )
    }
  }

  // One mend at a time: the reads that ask for one while it runs join it. A
  // fenced deploy's blob reads each refill the copy and each asks for a mend,
  // and 31 of them sent 31 `revision` and `settle` calls to the copy at once,
  // which kept every one waiting 670-750 ms (T-4201). `mend` never throws.
  #mending: Promise<void> | null = null
  #mend = (copy: ServingCopyDoor): Promise<void> => {
    if (this.#copyClosed) return Promise.resolve()
    if (this.#mending) return this.#mending
    let work = this.#turns.mend(copy, this.#committed)
    if (this.#name() == PLATFORM_STORE) {
      // A request may leave without its RPC returning. The next request can
      // send a repair of its own after that wait lapses.
      work = within(work, LOWERED, clockOf(this.#time)).then(() => {})
    }
    return this.#mending = work.finally(() => this.#mending = null)
  }

  // Time spent waiting on a confirmation the runtime owes this request, which
  // `#slow` leaves out of the object's hold: the object is free meanwhile.
  async #confirming<T>(work: () => T | Promise<T>): Promise<T> {
    let at = this.#now(), doing = this.#doing.getStore()
    try {
      return await work()
    } finally {
      if (doing) {
        let before = this.#confirms.get(doing) ?? 0
        this.#confirms.set(doing, before + this.#now() - at)
      }
    }
  }

  // The storage's confirmation that what this object wrote is durable.
  async #durable() {
    this.#syncing++
    try {
      await this.#ctx.storage.sync?.()
    } finally {
      this.#syncing--
      this.#synced = this.#now()
    }
  }

  // How long ago a write here was last unconfirmed: 0 while one is.
  #unsynced = () => this.#syncing ? 0 : this.#now() - this.#synced

  #confirmedDirectory(revision: string | null) {
    let copy = this.#copy()
    if (!copy) return true
    let at = revision == null ? this.#committed() : Number(revision)
    // The stages of this confirm, in ms from its start (directory-copy.ts). A
    // confirm that took SLOW or more says them in the Workers log.
    let stages: Record<string, number> = {}
    return Promise.resolve(
      this.#turns.confirmed(
        at,
        () => this.#mend(copy),
        clockOf(this.#time),
        (name, ms) => {
          stages[name] = ms
        },
      ),
    ).then((ok) => {
      if (Math.max(0, ...Object.values(stages)) >= SLOW) {
        console.log(
          'yak directory confirm slow',
          JSON.stringify({ revision: at, ok, ...stages }),
        )
      }
      return ok
    })
  }

  #directoryRead = queryCache(
    () => revision(this.#sql, 'data'),
    (request) => this.#directoryAsked(request),
  )

  // The listing a plain read began with, passed in: a full start that begins
  // while the read yields clears `#listing` (`#open`), and the read must not
  // look it up again (bug fc9e4b16).
  #listed = (request: Request, read: Handler) =>
    served(
      (request) => this.#directoryAsked(request, read),
      { route: () => '/query', tags: () => this.#tags() },
    )(request)

  #queryMemory = queryMemory(() => this.#ctx.storage, onceRead, {
    admitting: (wait) => elapsed('admission_wait', wait),
  })

  #subscriptionPages = subscriptionPages(
    this.#queryMemory,
    () => revision(this.#sql, 'data'),
  )

  #appQueryPage = (request: Request, read: Handler): Promise<Response> =>
    queryPage(
      request,
      (page) =>
        this.#queryMemory(() => read(page), {
          signal: page.signal,
          admission: 'page',
        }),
      (read) =>
        this.#queryMemory(read, { signal: request.signal, admission: 'wide' }),
      () => revision(this.#sql, 'data'),
      (line) =>
        storedWindow(this.#graph, wholeLine(line), this.#callerRead(request)),
    )

  // Identical app reads in flight share one answer (query-page.ts).
  #sharedRead = sharedReads()

  #directoryAsked = async (
    request: Request,
    reading = this.#reading,
  ): Promise<Response> => {
    let url = new URL(request.url)
    let line = url.searchParams.get('q') ?? ''
    let text = formatted(line)
    if (text) {
      let e = new TypeError(`a query was sent as ${text}`)
      defect(e, { request: 'query', store: this.#get('name') })
      throw e
    }
    return await this.#recalled(
      [this.#get('vocab') ?? '', this.#get('uses') ?? ''],
      line,
      () =>
        storeKind(this.#get('name') ?? '') == 'app'
          ? this.#sharedRead(
            JSON.stringify([
              line,
              url.searchParams.get('live'),
              url.searchParams.get('listing'),
              this.#callerRead(request),
              revision(this.#sql, 'data'),
              this.#get('vocab') ?? '',
              this.#get('uses') ?? '',
            ]),
            request,
            (asked) => this.#appQueryPage(asked, reading),
          )
          : this.#queryMemory(() => reading(request)),
    )
  }

  // A refusal of a line this door answered under the same words is the
  // deploy's, not the caller's (answered.ts), and is reported here. A new
  // line is kept a beat after its answer was read (running.ts `BEAT`), so the
  // read never waits for the write to be confirmed. A keep that fails is
  // reported in words an object whose storage is gone can still say
  // (`#name`), since it runs on a timer after the answer.
  #recalled = recalling(
    answers({
      read: () => this.#get('answered'),
      write: (value) => this.#put('answered', value),
    }),
    (error) => defect(error, { request: 'query', store: this.#name() }),
    (work) => this.#behind(work),
  )

  // The word a row is named by. `kind` is not a property and no client can
  // derive it: it is the most specific component this vocabulary says the
  // entity wears (@yaks/vocab `kindOf`), and only a store holding the
  // vocabulary can say which that is. Every caller above reads it — the
  // composing read calls a row by it (reach.ts), a page's listing draws with
  // it, and the guide documents it on every row.
  #kind = (row: Bundle): Bundle => kinded(this.#vocab, row)

  // Outputs speak human (listing.ts `named`): a property that references a
  // person answers `{eid, name}` on a query, and the name rides beside the eid
  // on a socket. Which properties reference is the vocabulary's word
  // (`refProps`), and who among the eids is a person is this store's own rows —
  // the writer it minted when they first wrote here, wearing what the kernel
  // said to call them.
  #names = (rows: Bundle[], graph = this.#graph): Names | Promise<Names> => {
    let { eids, refs } = mentions(rows as Row[], refsIn(graph.vocab))
    if (!eids.length) return { refs, names: {} }
    let missing = eids.filter((eid) => !this.#people.has(eid))
    // Only a person is named, so the read asks for one: a query that
    // requires `person` can match no description of the vocabulary, which
    // the graph would otherwise derive on an isolate's first answer to rule
    // the eids out (@yaks/code `describing`). A name is the title alone: the
    // read is charged to the page it names (@yaks/durable-object
    // `queryRows`), and a person's whole doc can outweigh any page. A store
    // without `doc` holds no titles to read.
    let read = missing.length && graph.vocab.comp('doc')
      ? graph.read(and(
        equals('entity.eid', list(...missing)),
        present('person'),
        projecting('doc.title'),
      ))
      : []
    return after(read, (found) => {
      for (let eid of missing) this.#people.set(eid, null)
      for (let b of found) {
        let title = (b.doc as { title?: string } | undefined)?.title
        if (title) this.#people.set(b.entity.eid, title)
      }
      let names: Record<string, string> = {}
      for (let eid of eids) {
        let name = this.#people.get(eid)
        if (name) names[eid] = name
      }
      return { refs, names }
    })
  }

  #speak = (
    rows: Bundle[],
    graph = this.#graph,
  ): Bundle[] | Promise<Bundle[]> =>
    after(
      this.#names(rows, graph),
      (said) => named(rows as Row[], said) as Bundle[],
    )

  // The read door's half of the graph's `teach`: `unknown prop: .recipe` is true and
  // useless on its own, so the store that holds the vocabulary adds where a
  // word of your own comes from, and which words the app declares. The
  // directory says nothing of the kind — its callers are the kernel's own —
  // and nor does a word no vocab.json can declare (`.$was`).
  async #taught(answer: Response, vocab: Vocab): Promise<Response> {
    if (answer.status != 400 || this.#get('name') == PLATFORM_STORE) {
      return answer
    }
    let said = await answer.json() as { error?: string; message?: string }
    let manifest = meant(this.#get('vocab'))
    let own = [...new Set(componentsOf([manifest, ...lentDocs(manifest)]))]
      .sort()
    let message = inAppWords(
      said.message ?? '',
      own,
      (c) => vocab.props(c),
    )
    return Response.json({
      ...said,
      ...(said.message == null
        ? {}
        : { message: taught(message, this.#bind, own, this.#released()) }),
    }, { status: answer.status, headers: answer.headers })
  }

  // The full-text hits for words, best first, over the text this reader may
  // see: what a bare word in a query matches by, and what search and ask
  // retrieve with (document-search.ts).
  #found(
    text: string,
    readOpts: ReadOpts,
    opts: { limit: number; screen?: Raw },
  ) {
    // The same declared fields the boot schema and membership were cut from.
    let searchable = fields(this.#vocab)
    return find(this.#sql, searchable, text, {
      ...opts,
      vocab: this.#vocab,
      scope: this.#graph.scope(readOpts),
    })
  }

  // The same rows on a subscription's frames, because a subscription is that
  // query still answering; @yaks/api already cuts each frame to what its query
  // names. A frame keeps each row in the store's own words and says the names
  // beside them, since a page's @yaks/client lands a row only in the words the
  // store speaks, where `created.by` is an eid; the served client paints them,
  // so a page that swaps `query()` for `subscribe()` gets the same rows
  // (@yaks/platform/client.js). Its question is asked the way the app's door asks a
  // page's query (listing.ts `asking`): the platform's own rows `words` names
  // are left out unless the line names one. The sink a socket hands in is
  // wrapped once per sink, since `close` and `drop` find a subscription by the
  // sink it was opened with.
  #naming(subs: Subs, words: string[]): Subs {
    return naming(subs, {
      query: (line) => {
        let asked = asking(line, words, this.#personal)
        if (this.#watched.size >= 256) this.#watched.clear()
        this.#watched.set(asked, line)
        return asked
      },
      kind: this.#kind,
      names: this.#names,
    })
  }

  // What a slot holds for this request, as JSON text: a candidate release's
  // own, else the serving release's.
  #held(request: Request, word: 'uses' | 'tools'): string {
    return heldDeclaration(request, word, (key) => this.#get(key as Word))
  }

  // One of the object's own memory slots as a door: a GET reads back what it
  // last accepted, a POST replaces it whole. The body is stored as written —
  // whoever posts it is the one that can check it against the app's words
  // (tools.ts `released`), and a slot that parsed its own content would be a
  // second vocabulary in the object.
  async #slot(request: Request, word: 'uses' | 'tools'): Promise<Response> {
    return await declarationSlot(
      request,
      word,
      (key) => this.#get(key as Word),
      (key, value) =>
        this.#releasing(() =>
          key == 'uses' || key == 'tools'
            ? this.#mutateApp(`declare ${word}`, () => this.#put(key, value))
            : this.#put(key as Word, value)
        ),
    )
  }

  // A release's own writes to its store: the declarations it stages, its
  // first seed, and selecting it once the directory moves its pointer. They
  // are a few rows, the platform's and never a person's data, so they run
  // free (@yaks/durable-object `free`): a store its data stopped still takes
  // a release, and a release is never blocked by data writes.
  #releasing = <T>(body: () => T): T => this.ceiling.free(body)

  // Whether this request is a release's or a draft's: the kernel staging a
  // candidate (app_preview, app_deploy), telling the store it was selected,
  // or making, merging or dropping a draft's branch (`#branching`), and any
  // read or write on a branch (app_test, a draft's preview). A store whose
  // space's budget is spent still takes the fix that recovers it, tested on
  // its branch first.
  #release = (request: Request) => {
    if (request.headers.has(BRANCH)) return true
    if (request.headers.get('x-yak-kernel') != '1') return false
    let path = new URL(request.url).pathname
    return !!candidate(request) || path == '/released' ||
      path.startsWith('/branches')
  }

  // Everything in this object, gone, and the object born again on the spot:
  // an app made later at the same address finds a planted, empty graph rather
  // than one with no tables at all. `deleteAll` takes the object's own memory
  // with it, so the name it answers to is written back before it boots — that
  // word is what says which vocabulary it speaks.
  async #erase(): Promise<Response> {
    await this.#forgetAppCopy()
    if (this.#lexis) {
      let store = this.#name() ?? ''
      await lexiconOf(this.#bind.LEXICON!).forget(store).catch((e) =>
        defect(e, { request: 'lexicon forget', store })
      )
    }
    return await eraseStore(this.#get('name') ?? '', {
      pages: this.#ctx.getWebSockets() as Closable[],
      close: (page) => this.#live.close(page),
      clear: () => clearStorage(this.#ctx.storage),
      plant: (name) => {
        this.#copyClosed = false
        this.#kv.clear()
        // The erased database's connection is gone. Bind the empty file
        // before planting its schema.
        this.#sql = driver(this.#ctx.storage, undefined, this.#measure)
        this.#slots.raise()
        this.#writes.raise()
        if (name) this.#put('name', name)
        this.#boot()
        return this.#refused ? this.#stalled() : Response.json({ ok: true })
      },
    })
  }

  // Where this object's storage is, and putting it back there
  // (bookmarks.ts): never the directory's through the app door, and the
  // lexicon forgotten first, since the rows a restore brings back may hold
  // words it never had, so the store is asked until its next write finds it
  // gone (`#telling`).
  async #recovery(request: Request): Promise<Response> {
    if (request.method != 'GET' && this.#get('name') == PLATFORM_STORE) {
      return refuse(
        new Refused('The directory cannot be restored through the app door'),
      )
    }
    let name = this.#get('name') ?? ''
    let rewind = this.#rewindOf(name)
    let url = new URL(request.url)
    if (url.pathname == APP_REWIND && !rewind) {
      throw new Refused('This store cannot carry sales through a rewind')
    }
    if (rewind && request.method == 'POST') {
      return await this.#rewindApp(request, rewind)
    }
    let carried = url.searchParams.get('carried')
    if (carried) {
      let done = this.#rewindMark()
      if (done?.id != carried || done.orders == null) {
        throw new Error('The app store did not finish its rewind')
      }
      return Response.json({ orders: done.orders })
    }
    return bookmarks(
      this.#ctx.storage,
      request,
      (e) => caught(e, { request: 'restore', store: name }),
      async () => {
        await this.#forgetAppCopy()
        await this.#forgetLexicon()
      },
    )
  }

  async #forgetLexicon() {
    if (this.#lexis) {
      await lexiconOf(this.#bind.LEXICON!).forget(this.#name() ?? '')
    }
  }

  #rewindOf(name: string) {
    let bucket = this.#bind.BLOBS
    return bucket && name && storeKind(name) == 'app'
      ? handoff(bucket, name, clockOf(this.#time))
      : null
  }

  #rewindRead?: ReturnType<ReturnType<typeof handoff>['read']>
  #restored = once()

  #pendingRewind(name: string) {
    return this.#rewindRead ??= this.#readRewind(name)?.catch((error) => {
      this.#rewindRead = undefined
      throw error
    })
  }

  // The start never goes on without this answer: a rewind it missed would lose
  // the sales it has to put back. An instance's bucket reads can hang while
  // the next instance's answer at once, so one still waiting after REWIND_WAIT
  // restarts the object, in words its callers send again on. The door reports
  // it too, since a report sent from here can hang with the reads. Live, both
  // reads and the report hung for over a minute while the object's answers and
  // its calls to other objects went out (bug 9e9b3e3e, 2026-12-22 14:53 UTC).
  #readRewind(name: string) {
    let reading = this.#rewindOf(name)?.read()
    if (!reading) return
    return within(
      reading.then((held) => ({ held })),
      REWIND_WAIT,
      clockOf(this.#time),
    ).then(async (read) => {
      if (read) return read.held
      let error = new Error(STALLED)
      await this.#stall('BLOBS.get', `.store-rewinds/${name}`, error)
      throw error
    })
  }

  #stalling?: Promise<void>

  // A call that never answered: file it, then restart the object. Calls that
  // stall together are one stall. `error` is what the call fails with, on file
  // here, so no catch it passes files it again. The line is what is left when
  // the report cannot be sent.
  #stall(call: string, asked: unknown, error: Error): Promise<void> {
    onRecord(error)
    return this.#stalling ??= (async () => {
      let store = this.#name()
      // A queue send's rows are no key.
      let key = typeof asked == 'string'
        ? asked
        : Array.isArray(asked)
        ? undefined
        : JSON.stringify(asked)
      console.warn('yak store stalled', JSON.stringify({ store, call, key }))
      await within(
        deliverDefect(
          new Error(`The Store restarted: ${call} did not answer`),
          { store, call, key },
          { fault: STORE_STALL },
        ).catch((e) => console.error('yak store stall not reported', e)),
        STALL_REPORT_WAIT,
        clockOf(this.#time),
      )
      this.#ctx.abort?.(STALLED)
    })()
  }

  #rewindMark(): { id: string; orders?: number } | null {
    return JSON.parse(this.#get('rewind') ?? 'null')
  }

  async #rewindApp(request: Request, rewind: ReturnType<typeof handoff>) {
    let { bookmark, carry } = await request.json() as {
      bookmark?: unknown
      carry?: unknown
    }
    if (
      typeof bookmark != 'string' || !bookmark ||
      carry != null && !(typeof carry == 'string' && mintedEid(carry))
    ) {
      throw new Refused('/restore takes a bookmark and a rewind identity')
    }
    let { storage, abort } = this.#ctx
    if (!storage.onNextSessionRestoreBookmark || !abort) {
      throw new Refused('This store does not offer point-in-time recovery')
    }
    let id = typeof carry == 'string' ? carry : mint()
    try {
      // The rows put back may hold eids the filter the directory names
      // lacks: it names none until the store makes one of the rows it holds.
      let keeps = this.#keepsEids()
      this.#rewinding = true
      await this.#forgetAppCopy()
      if (keeps) await this.#eids.forgot()
      await this.#forgetLexicon()
      this.#put('rewind', JSON.stringify({ id }))
      await storage.sync?.()
      await rewind.save(id, salesForRestore(this.#graph))
    } catch (error) {
      this.#rewinding = false
      this.#copyClosed = false
      this.#restored.forget()
      this.#rewindRead = undefined
      caught(error, { request: 'prepare app rewind', store: this.#name() })
      throw error
    }
    // A failed response can leave scheduling uncertain. Restart either way:
    // the marker on the next incarnation determines which file it has.
    let undo: string
    try {
      undo = await storage.onNextSessionRestoreBookmark(bookmark)
    } catch (error) {
      caught(error, { request: 'schedule app rewind', store: this.#name() })
      this.#rewound = true
      return this.#restart()
    }
    this.#rewound = true
    // Older callers still collect the undo bookmark before asking for restart.
    if (carry == null) return Response.json({ undo })
    return this.#restart()
  }

  #restart() {
    this.#ctx.abort?.(RESTORING)
    return Response.json({ ok: true })
  }

  async #replayRewind() {
    let name = this.#get('name') ?? ''
    let held = await this.#pendingRewind(name)
    if (!held) return
    let rewind = this.#rewindOf(name)!
    let before = this.#rewindMark()
    // The marker was committed after the target bookmark was chosen. If it
    // survived, the restart came before scheduling, or replay already landed.
    if (before?.id != held.id) {
      await rewind.replay(
        held,
        (rows: Bundle[]) => replaySales(this.#kernelGraph(this.#graph), rows),
      )
      this.#put('rewind', JSON.stringify({ id: held.id, orders: held.count }))
    }
    // What the put-back rows say this store told is from before: the
    // directory names no filter since the rewind began (`#rewindApp`).
    let kept = this.#get('eids')
    if (kept) {
      this.#put('eids', JSON.stringify({ ...JSON.parse(kept), told: false }))
    }
    await this.#ctx.storage.sync?.()
    await rewind.clear(held)
    this.#rewindRead = Promise.resolve(null)
  }

  // The platform's providers, stood up before a seed is checked or applied.
  // A seed names one by name (`using.provider: "workers-ai"`), which names
  // only a provider row that stands (@yaks/model `addressed`, @yaks/session
  // `naming`), and a fresh store holds none until a release's start-up
  // effect (`models_install`) or its first model turn plants them, both
  // after the seed.
  #providing(): void {
    let rows = planting(this.#graph.read, {
      meta: this.#get('name') == PLATFORM_STORE,
      app: this.#get('app'),
      env: this.#bind,
    })
    if (rows instanceof Promise) {
      throw new Error('a staged seed must read synchronously')
    }
    if (rows.length) this.#asIs(rows)
  }

  // Read the candidate's providers before its transaction rolls back, so the
  // refusal includes the same names the seed could have used.
  #seedRefusal(error: unknown): unknown {
    if (!(error instanceof Refused || error instanceof Unnamed)) return error
    if (error.comp != 'using' || error.prop != 'provider') return error
    let rows = this.#graph.read('.provider .fields=provider.name')
    if (rows instanceof Promise) return error
    let providers = rows.map(({ entity, provider }) => {
      let name = (provider as Comp | undefined)?.name
      return typeof name == 'string'
        ? `${JSON.stringify(name)} (${entity.eid})`
        : entity.eid
    }).sort()
    error.message += providers.length
      ? `\nProviders available to this seed: ${providers.join(', ')}.`
      : '\nNo providers are available to this seed.'
    error.message += ' To use a provider this space has not connected, first ' +
      'find it with integration_list and add it with connection_need.'
    return error
  }

  // Check a draft seed with its candidate vocabulary and hold it for the
  // release switch. The trial's schema and rows roll back together.
  async #seedDoor(request: Request): Promise<Response> {
    let release = this.#candidate(request)
    if (request.method != 'POST' || !release) {
      return json({ error: 'NotFound', message: 'no route' }, 404)
    }
    let params = new URL(request.url).searchParams
    let file = params.get('vocab')
    let from = params.get('from')
    let sown: ReturnType<typeof sowing> = { bundles: [], left: [] }
    try {
      let bundles = JSON.parse(await readBody(request)) as Bundle[]
      if (!Array.isArray(bundles)) {
        throw new Refused('/seed takes a JSON array of bundles')
      }
      let actor = await this.#auth(request)
      if (params.has('prior')) {
        this.#releasing(() =>
          keepPrior(
            (key) => this.#get(key as Word),
            (key, value) => this.#put(key, value),
            bundles,
          )
        )
        return Response.json({ ok: true })
      }
      let rollback = Symbol('candidate seed')
      try {
        this.#releasing(() =>
          this.#tx(() => {
            let next = this.#get(`vocab:${release}`)
            if (!next) throw new Refused('candidate vocabulary is not staged')
            this.#put('vocab', this.#prepared(next))
            this.#build(
              file ? ` — missing from the draft's ${file}` : undefined,
            )
            this.#providing()
            sown = sowing(
              this.#graph,
              bundles,
              priorSeed((key) => this.#get(key as Word), from).previous,
            )
            let result
            try {
              result = this.#graph.apply(signed(sown.bundles, actor), {
                check: true,
              })
            } catch (error) {
              throw this.#seedRefusal(error)
            }
            if (result instanceof Promise) {
              throw new Error('a staged seed must check synchronously')
            }
            throw rollback
          })
        )
      } catch (e) {
        if (e !== rollback) throw e
      } finally {
        this.#kv.clear()
        this.#boot()
      }
      if (this.#refused) return this.#stalled()
      if (params.get('check') != '1') {
        this.#releasing(() =>
          this.#put(`seed:${release}`, JSON.stringify({ bundles, actor, from }))
        )
      }
      // What the release will write and leave, as the store holds it now: the
      // release answer names both (tools.ts).
      return Response.json({
        ok: true,
        planted: sown.bundles.map((b) => b.entity?.eid),
        left: sown.left,
      })
    } catch (e) {
      return refuse(e, request)
    }
  }

  // The app's own components (vocab.json): a GET reads back what this store
  // last accepted, a POST replaces it. The manifest is loaded — and refused —
  // before a byte of it is written down, so a refusal leaves the store exactly
  // as it was. The kernel is the only caller; a client never writes a store's
  // path.
  //
  // The answer is what this app now says and what moved, which naming the
  // components does not tell whoever deployed it (C-32652 item 4): a renamed
  // property arrives beside the old one, and `added` is how they see that. A
  // word leaves only once nothing is stored under it (vocab.ts `grew`), so
  // each of `dropped` is a table or a column that held nothing.
  //
  // What is written, kept and answered is one thing: the document (T-37546).
  // A manifest is a JSON Schema document and nothing else — a keyword is the
  // property's (`search`, `stamped`, a reference's `death`), and a manifest
  // flattened to bare type words dropped every one of them before any store
  // could read it.
  #vocabDoor(request: Request): Response | Promise<Response> {
    let candidate = this.#candidate(request)
    if (request.method == 'GET') {
      return Response.json(meant(
        candidate
          ? this.#get(`vocab:${candidate}`) ?? this.#get('vocab') ?? '{}'
          : this.#get('vocab') ?? '{}',
      ))
    }
    if (request.method != 'POST') {
      return Response.json(
        { error: 'NotAllowed', message: '/vocab takes GET or POST' },
        { status: 405, headers: { allow: 'GET, POST' } },
      )
    }
    return readBody(request).then(async (body) => {
      try {
        let was = appDoc(this.#get('vocab') ?? '{}')
        let { doc, dropped, added, kept, retyped } = redeclared(
          request,
          was,
          body,
          (name, prop) => this.#rows(name, prop),
        )
        let prepare = () => contract(this.#sql, [...dropped, ...retyped])
        if (candidate) {
          // A draft is validated against the serving rows, but its schema
          // changes roll back. Only the declaration is kept for selection when
          // the directory moves the release pointer.
          let no = this.#tried(doc, prepare)
          if (no) return no
          stageDeclaration(
            request,
            'vocab',
            JSON.stringify(vocabFormat.write(doc)),
            (key, value) =>
              this.#releasing(() => this.#put(key as Word, value)),
          )
        } else {
          // The declaration and its DDL roll back together on boot failure.
          await this.#releasing(() =>
            this.#mutateApp('declare vocabulary', () =>
              this.#atomic(() => {
                let declared = JSON.stringify(vocabFormat.write(doc))
                stageDeclaration(
                  request,
                  'vocab',
                  declared,
                  (key, value) => this.#put(key as Word, value),
                )
                prepare()
                // A declaration already bound here needs its deployment pass,
                // while its graph and host capabilities can keep their lifetime.
                if (this.#shape(declared).vocab != this.#vocab) {
                  this.#build()
                }
              }))
          )
          if (this.#refused) return this.#stalled()
          await this.#deployed('run')
        }
        return Response.json({
          ok: true,
          // The app's own words, not the whole vocabulary it speaks: a store's
          // `/vocab` is what it homes, which is how a deploy across a space
          // knows whose a component is (reach.ts, T-32700).
          comps: Object.keys(doc.$defs ?? {}),
          vocab: doc,
          dropped,
          added,
          kept,
        })
      } catch (e) {
        // A manifest the store will not hold is the deploy's to fix; a
        // failure to plant one it would hold is ours (defects.ts `refusing`).
        let status = refusing(e, {
          request: 'POST /vocab',
          store: this.#name(),
        })
        return Response.json({
          error: 'Refused',
          message: e instanceof Error ? e.message : String(e),
        }, { status })
      }
    })
  }

  // Whether this store's rows would take `doc`'s schema, its words `prepare`
  // lets go of first, as a deploy's candidate is tried: in a transaction that
  // rolls back, answering the refusal, or null where they would.
  #tried(doc: object, prepare: () => void): Response | null {
    let rollback = Symbol('candidate schema')
    let undone: Error | undefined
    try {
      this.#tx(() => {
        prepare()
        undone = this.#schema(this.#shape(JSON.stringify(doc)))[0]
        throw rollback
      })
    } catch (e) {
      if (e !== rollback) {
        this.#kv.clear()
        defect(e, {
          request: 'schema candidate',
          store: this.#get('name') ?? '',
        })
        return Response.json({
          error: 'Refused',
          message: e instanceof Error ? e.message : String(e),
        }, { status: 503 })
      }
    }
    this.#kv.clear()
    // The draft's words ask for what the rows already here cannot hold
    // (a unique key they share): the caller's own data refuses its
    // deploy, which is an answer to it, not a defect of ours.
    if (undone) {
      return Response.json({
        error: 'Refused',
        message: undone.message,
      }, { status: 409 })
    }
    return null
  }

  // Whether one component holds rows, or with a property, any hold a
  // value there — the question only a store can answer, and what decides
  // whether a word the manifest stopped naming may leave. A table or a column
  // that is not there holds nothing.
  #rows(name: string, prop?: string): number {
    try {
      return occupied(this.#sql, name, prop) ? 1 : 0
    } catch {
      return 0
    }
  }
}
