import { APP_ROLES } from '@yaks/platform/app-authority'
import { builtIn } from '@yaks/member'
import { appRoleTools } from '@yaks/platform/app-role-tools'
import { knownRoles, roleGrants } from '@yaks/platform/app-roles'
import { appRoleRows } from './directory.ts'
import { appVocab } from './vocab.ts'
import { DOMAIN_RENEWAL } from '@yaks/platform/plans'
import { RAN } from '@yaks/platform/operator-timing'
import { managedBrowserTools } from './managed-browser-tools.ts'
import { transferTool } from './app-transfer.ts'
import { FRIEND, friendTools, recipientOf } from './friends.ts'
import { binnedDomain, trashedDomain } from './domain-trash.ts'
import { permit } from './newcomer.ts'
import { hostedFeedback } from './feedback.ts'
import { base64 } from './bytes.ts'
import { decodeHTML } from 'entities'
import { appTest } from './app-test.ts'
import { FILE_BYTES } from '@yaks/code-mode'
import { groupBy, lanes, size } from '@yaks/fp'
import { type LinkRewriter, pageLinks } from '@yaks/platform/page-links'
import { retried } from '@yaks/durable-object/resets'
import { tell } from './operator-updates.ts'
import { operatorTools } from './operator-tools.ts'
import { leftWith } from './operator-reach.ts'
import { mcpConnect, mcpRemove } from './connected-mcp.ts'
import { libraryTools } from './library-tools.ts'
import { uploadTools } from './upload-tools.ts'
import { numberTools } from './numbers.ts'
import { searchConsoleTools } from './search-console.ts'
import { placeTools } from './places.ts'
import {
  ownedPrefix,
  releasesPrefix,
  rootedPrefix,
} from '@yaks/platform/file-root'
// The connector's platform tools (D-32318 §Code, build, deploy): the least
// that makes an app. The generic graph tier is no longer here — @yaks/mcp
// brings graph_apply, graph_query, graph_show, graph_schema and search over
// the caller's reach as one graph (agent.ts, T-33812), and a second copy of
// them scoped to a (space, app) would be a dimmer one. What is here is the
// sugar: space_new, app_new,
// app_files, app_deploy, app_versions and app_rollback — the deploys an app
// keeps and the word that puts one back (versions.ts, T-32886) — app_set,
// app_delete, app_errors, app_list — the keys an app's worker reads are
// connections now, whose two tools are connections.ts's — the three that
// make an app a plugin: app_publish offers it to
// every space by a platform-wide name, app_unpublish withdraws the offer
// without touching anyone who took it, and app_published is what is on offer
// (T-32888), and the two that take one: app_install copies a published
// version into the caller's space as an ordinary app of theirs — its own
// store, its own R2 prefix, its own worker script, nothing shared but the
// code — pinned to the version it took, and app_update moves that pin,
// keeping the installer's data (T-32889) — and the two that say who an app
// is for: member_add and member_remove, the space
// owner's guest list, beside `app.access`, which is what an app lets a
// stranger with the link do (T-32504). A tool is one row here — name, what it
// does, its input as JSON Schema, and `run` — and agent.ts wears the table as
// a plugin's tools, which is how one server lists these beside the generic
// tier.
//
// src/mcp.ts's registry is the shape mirrored, not imported. Its `IO` seam
// wants fifteen methods — the whole eager graph, work lanes, the provider
// table, verification, the frozen-page upload — and its tools are this
// fleet's own: sessions, claims, memory, spawn. None of that exists in a
// hosted space. The rule for every write is session.ts's:
// an owner or editor of the space writes, a member reads, nobody else is
// answered at all. A deploy in v1 is a version bump, since an
// app's files serve live from its blob store — and the version it bumps to is
// kept, files and all, so app_rollback can put it back.
import { declarationOf, keepDeclaration, releasedDoc } from './declaration.ts'
import type { Reload } from '@yaks/platform'
import type { Rows } from './draft-merge.ts'
import { configured, deployWorker } from './deploy_worker.ts'
import { retirementLetter } from './durable-retirement.ts'
import { type Config, sourceOf } from './wrangler_app.ts'
import {
  type Compiled,
  compiled,
  hashedRelease,
  hashing,
  leftover,
} from './esbuild.ts'
import { bindingLines, bindings, boundOf } from './bindings.ts'
import {
  bodyOf,
  broken,
  holding as heldUpTo,
  mediaTypeOf,
  type Objects,
  PIECE,
  prefixed,
  type Put,
  stored as streamedTo,
} from '@yaks/blob'
import { Untaken } from '@yaks/blob/upload'
import { blobPrefix, shaOf } from './blob-key.ts'
import { belowFloor, uploaded } from './uploads.ts'
import { r2Objects, r2RawObjects } from './lib/objects.ts'
import {
  assetsIn,
  atRelease,
  departed,
  filesAt,
  staged,
  viewOf,
} from './release.ts'
import { checkedIndex, releaseView } from '@yaks/platform/release-index'
import { fullFiles } from './usage.ts'
import { TOOLS_EXAMPLE, viewsOf } from '@yaks/tools/declared'
import { CallError } from '@yaks/tools'
import {
  type Actor,
  type Bundle,
  type Comp,
  derivedEid,
  mint as mintEid,
} from '@yaks/graph'
import { unlike } from '@yaks/people'
import {
  appDoc,
  appWords,
  componentsOf,
  coreDocs,
  grew,
  heldWords,
  homed,
  type Homes,
  lentDocs,
  livesIn,
  meant,
  stated,
  teach,
  unsaid,
  unwritten,
  wordsOf,
} from './vocab.ts'
import {
  EXAMPLE,
  type Join,
  joinErrors,
  joinSchema,
  repairManifest,
  VOCABS,
  withoutJoin,
} from '@yaks/platform/manifest'
import { commandsOf } from '@yaks/platform/app-commands'
import { mode, reaches, reads } from '@yaks/member'
import type { PropSchema, VocabDoc } from '@yaks/vocab'
import type { Props, Sheet } from './csv.ts'
import {
  mimeOf,
  prefixOf,
  servesSaid,
  sourceOnly,
  warm,
  whereIn,
} from './files.ts'
import { entryPages, NOTES_LIMIT, seedy } from '@yaks/platform/files'
import { linkFor } from '@yaks/platform/preview'
import { glance, perusal, peruse } from './files_read.ts'
import { drawn, ICON_SVG } from './raster.ts'
import { type Unfound, unfound, unfoundSaid } from '@yaks/platform/asset-url'
import {
  type Access,
  addresses,
  type App,
  appStore,
  clamped,
  daysLeft,
  type Directory,
  directory,
  draftStore,
  folded,
  handle,
  homing,
  installOf,
  kept,
  type Listing,
  mailbox,
  type MailDomain,
  META,
  META_STORE,
  MODES,
  NO_UPTAKE,
  type Preview,
  ranked,
  RESERVED,
  type Role,
  type Space,
  stamp,
  TITLE,
  unspaced,
  url,
} from './directory.ts'
import * as dirPart from './directory.ts'
import { isFleetAddress } from '@yaks/platform/bots'
import { HELD, previewing } from './newcomer.ts'
import { latestSpeaks, ownSpeaks } from '@yaks/platform/lenses'
import {
  copying,
  landing,
  next,
  pinned,
  reloads,
  sandboxed,
  sandboxing,
  taken,
  vetted,
} from '@yaks/platform/installs'
import { fromPreview, kitSaid, unbranched, watching } from './preview.ts'
import { tools as previewTools } from './preview-tools.ts'
import { DEMO, demonstrate, ours } from './gallery-demo.ts'
import * as shared from './shared-skill.ts'
import { overBudget } from '@yaks/platform/directory-pages'
import { appFolder, landed, listing, sandboxPath } from './ship.ts'
import {
  commandListing,
  reachChanged,
  runCommand,
  viewsMoved,
} from './declared.ts'
// A whole store put back to a moment (T-34507) — the data half of what
// app_rollback does for an app's files.
import {
  mark,
  moment,
  oldest,
  putBack,
  recorded,
  type Restorable,
} from './recover.ts'
import { withdrew } from './withdrawn.ts'
import { operatorRecovery } from './build-door.ts'
import {
  inspect as inspectWrites,
  retry as retryWrite,
  retryEffects,
  said as writesSaid,
} from './write-log.ts'
import { KERNEL, metaOf } from './meta.ts'
import { inspect as inspectStore } from './store-inspect.ts'
// Only functions, and only ever called: tools.ts and standing.ts are a
// cycle through declared.ts, so nothing from there may be read while this
// module's own body runs.
import { appEntry, commandLine, tooLong } from './standing.ts'
import { installWarning } from './installed-icons.ts'
import { listable } from './shelf.ts'
import { meta } from './meta.ts'
import {
  doomed,
  door,
  keeping,
  kept as inTrash,
  letter,
  naming,
  nobodys,
  refused,
  restoredAddress,
  restoredWords,
  sharedWords,
  ticket,
  trash,
  trashedApp,
  trashSpace,
  untrash,
  untrashSpace,
} from './erase.ts'
import {
  apex,
  APEX_WAYS,
  customOf,
  domainNeed,
  HOST,
  provision,
  reachable,
  reading,
  records as domainRecords,
  refresh,
  registryOf,
} from './domains.ts'
import { find as findDomains, offerLine } from '@yaks/domains'
import { type Mail, placed, readMail, ready, setUp } from './domain-mail.ts'
import { subdomainBox, subdomainMail } from './space-mail.ts'
import type { DomainRecord } from '@yaks/host/senders'
import { bound, type Env } from './env.ts'
import { addressed as sourceAt, integrationEid } from '@yaks/connections'
// The gallery is its own part (gallery.ts): the two stamps, the letter that
// carries the decision, and the listing every door here reads.
import {
  codeReviewLetter,
  door as galleryDoor,
  drop as unGallery,
  expecting,
  feature,
  judge,
  letter as galleryLetter,
  pending,
  pictureOf,
  review as reviewCode,
  saying,
  searched,
  submit as submitGallery,
  ticket as ticketFor,
  type Verdict,
} from './gallery.ts'
import { reputation, reputed, standing as onGallery } from './gallery-row.ts'
import type { Caller } from './asking.ts'
import {
  DEFAULT,
  GRANT,
  GRANT_HOURS,
  held as granted,
  ledger,
  mint,
  revoke,
} from './grants.ts'
import { mail } from './mail.ts'
import { requested } from './confirm.ts'
import { NARROW, PAGES, uriOf, whole } from './guide.ts'
import { EITHER, guideText, NO_ARGS, PUBLIC, publics, what } from './preauth.ts'
import { BUDGET, paid, seconds, spending, workbench } from './sandbox.ts'
import { CWD } from '@yaks/sandbox/cloudflare'
import {
  attachmentBytes,
  attachmentStream,
  attachmentText,
} from './attachments.ts'
import { logoAt, logoBase64, logoed } from './logo.ts'
import {
  machineDeclared,
  machineTools,
  shellReceipt,
} from '@yaks/machine/tools'
import {
  backTo as sellingAt,
  connect,
  disconnect,
  linkable,
  platformFee,
  refusedSell,
  selling,
} from './sell.ts'
import { rate } from '@yaks/platform/fee'
import {
  payments,
  plans,
  shareDonationAccount,
  via as paymentProvider,
} from './payments.ts'
import { donationsOf } from '@yaks/platform/donation-loans'
import { billedTo } from './billing.ts'
import { PRICE, pricing, refusedPrice } from './pricing.ts'
import { INTERVALS, perUnit, priceTag } from '@yaks/platform/price'
import { pair } from './screen.ts'
import { appStarter } from '@yaks/platform/app-starter'
import { withoutKit } from '@yaks/platform/toolkit'
import { TOOLKIT } from './content.ts'
import { mailFrom } from '@yaks/platform/host'
import {
  apex as platformHost,
  spaceHost,
  url as hostUrl,
} from '@yaks/platform/host'
import {
  foreign,
  manageAt,
  pageAt,
  planSettings,
  styleGuideRead,
} from '@yaks/platform/routes'
import { fileAppMatches, SLUG } from '@yaks/platform/names'
import { fileOperation } from '@yaks/platform/file-operation'
import { globs, platformPath } from './router.ts'
import { vocabAt } from './reach.ts'
import { applying, seeding, seedPath } from './release-seed.ts'
import { sampled, unsampled } from './sample.ts'
import { acting, vouched, type Who } from './session.ts'
import { type Clock, clock } from './timing.ts'
import { addressee, canon } from './signin.ts'
import { nameOf } from './names.ts'
import { ACCEPTED } from './door.ts'
import { type Edit, patching } from '@yaks/platform/app-patch'
import { type Door } from '@yaks/durable-object/door'
import {
  asked,
  loaded,
  loadParts,
  parts,
  sow,
  type Sown,
  span,
  type Text,
} from './seed.ts'
import { said as sentence } from '@yaks/api/log'
import { archive, countedIn, folds, line, serve } from './unseen.ts'
import { scheduleUse, start } from './used.ts'
import { countedSpend } from './meter.ts'
import {
  atCeiling,
  billing,
  buildPaused,
  count,
  gauged,
  type Held,
  heldAloud,
  refusedSpend,
  standingOf,
  tooManySpaces,
} from '@yaks/platform/standing'
import { ceilings, paid as paying, planName } from '@yaks/platform/plans'
import {
  free,
  monthOf,
  requestUnits,
  VISITOR_CALLS,
  VISITORS,
} from '@yaks/platform/meter'
import { holding } from './held.ts'
import { an, invitedWords, room, send } from './invite.ts'
import { aloud, peopleOwned, shown } from './people.ts'
import {
  committed,
  drawn as fenceOf,
  fenced,
  LANES,
  latest,
  overtaken,
  record,
  releaseMessage,
  releaseOf,
  type ReleaseRecord,
  releaseRecord,
  TURN,
  unfenced,
  unheld,
  waiting,
} from './versions.ts'
import {
  addressed,
  backTo,
  changeNote,
  crossed,
  deployedOver,
  type Files,
  indented,
  KEEP,
  LOCK,
  noFile,
  noted,
  own,
  pins,
  recent,
  releases,
  saidChanged,
  SHA,
  type Version,
  whatChanged,
  withBuild,
} from '@yaks/platform/versions'
import {
  atTree,
  atTrees,
  changesAt,
  held as gitDirectory,
  importReleases,
} from './gitobj.ts'
import { digest } from '@yaks/graph/sha256'
import {
  crossedPaths,
  deployDraftRefusal,
  draftPaths,
  toolDraft,
} from '@yaks/platform/draft-choice'
import {
  anew,
  type AppDraft,
  applied,
  type Change,
  deleting,
  discarded,
  type Draft,
  drafting,
  draftsOf,
  type DraftTarget,
  fanned,
  goingBack,
  guessed,
  history,
  keptFile,
  modifying,
  NEW,
  openDraft,
  ownBy,
  releasing,
  replaced,
  replayed,
  restoring,
  selecting,
  served,
  shipping,
  strangers,
  when,
  whichDraft,
  type Written,
} from './written.ts'
import { promptly } from '@yaks/workerd/purge'
import { appTag, keepable, SHORT, spaceTag } from '@yaks/platform/kept'
import {
  accounted,
  admin,
  apart,
  APP,
  type Args,
  asCaller,
  byCaller,
  bytesOf,
  type Ctx,
  flag,
  inApp,
  inAppFiles,
  inBin,
  inSpace,
  integerIn,
  noApp,
  type Out,
  owner,
  owns,
  ownSpace,
  reacquire,
  refuse,
  rejected,
  renew,
  retainedApp,
  runOf,
  SAFE_NONNEGATIVE,
  SAFE_POSITIVE,
  seatIn,
  type Shape,
  SPACE,
  spaceBin,
  spaceRestoreHint,
  str,
  text,
  type Tool,
} from './tool.ts'
import { type Row, worded } from './tool-words.ts'
import type { Need } from './operator-route.ts'
import { read } from '@yaks/yaml'
import { viewsTools } from './views-tools.ts'
import { carried, rebind } from './connections.ts'
import { connectionTools } from './connection-tools.ts'
import { attachTools } from './attach-tools.ts'
import { background, caught } from './defects.ts'
import { step } from './funnel.ts'
import { adopt, unadopt, type Visit, visitOf } from '@yaks/platform/visits'
import { ledgerOf } from './visit.ts'
import { Stale } from '@yaks/graph/errors'
import { sendable } from '@yaks/mail'
import { gmailMailboxTool } from './gmail-mailbox.ts'

// What a tool IS, and the little kit for saying one, live in tool.ts — below
// this module, so a domain can say a row without importing the
// roster it joins. Said again here because this is still the door every other
// part of the Worker knows to ask.
export { type Args, type Ctx, inApp, type Out, type Shape, type Tool }

// The tool list, said out loud: the version that names it and every tool in
// it. It is what `about` adds for a signed-in caller — the answer to "is my
// list still the list", which a client cannot ask any other way.
let rostered = (ctx: Ctx) =>
  ctx.roster
    ? `The tools here right now, roster ${ctx.roster.version}:\n` +
      `${ctx.roster.names.join(', ')}\n\nIf a reply ever says the tool list ` +
      'changed, that is this version moving: reconnect, or call about again ' +
      'to see what is here.'
    : ''

// The apps in reach (standing.ts), whole: what each holds, the notes beside
// it, and what the person has said in the space. `initialize` named the apps
// and left the words out — a host classifies its instructions, and somebody
// else's prose there reads as an attempt to steer the model (T-34632) — so
// this is where they are handed over. Said here anyway for a second reason: a
// client caches the instructions at connect and a person's apps move under it,
// and an app made this morning is one the agent would otherwise not know to
// put this afternoon's recipe in.
let said = async (ctx: Ctx) => await ctx.standing?.() ?? ''

// Whom a funnel step the caller takes is for, and the campaign it counts
// under (funnel.ts `step`).
let stepper = (ctx: Ctx) => ctx.dir.stepper(ctx.person)

// How a caller got in, said the way a person would say it (identity.ts
// `Caller`).
let HOW: Record<Caller['via'], string> = {
  session: 'in a signed-in browser',
  oauth: 'through a connector you signed in to',
  grant: 'with a CLI grant',
}

// Who is asking, how they got in, and until when — the whoami a CLI has to
// have and had nowhere to ask (T-34385). It rides on `about` rather than
// standing as a tool of its own: "what is this place" and "who am I here" are
// one question, and `about` is the one tool every client may call, signed in
// or not — before signing in the answer to the second half is nobody, which is
// what the fixed text already says.
let whoami = async (ctx: Ctx) => {
  let who = ctx.who
  if (!who) return ''
  let me = await ctx.dir.known(ctx.person)
  return `You are signed in as ${me?.name ?? ctx.person}` +
    `${me ? ` <${me.email}>` : ''}, ${HOW[who.via]}` +
    `${who.grant ? ` ${who.grant}` : ''}` +
    `${
      who.space ? `, which reaches the space ${who.space} and no other` : ''
    }` +
    `${who.until ? `, until ${new Date(who.until * 1000).toISOString()}` : ''}.`
}

let HOSTNAME = str(
  'the full domain, as it will be typed into a browser: ' +
    'herbusiness.com, or www.herbusiness.com. No scheme and no path',
)

// What to say when the hostname is a domain's apex, where DNS forbids a
// CNAME. This is the step a non-technical person gives up at, so the answer
// they need is in the answer they already have, not a page away.
let apexHelp = (env: Env) =>
  `${APEX_WAYS} Call guide with page domains, which walks through each ` +
  `(${hostUrl(env, '/docs/domains.md')}).\n\n`

// What an app lets someone who is not a member do with its data (T-32504).
// The person's agent picks it from their ask, which is why the words are the
// ask and not the mechanism.
let ACCESS = {
  type: 'string',
  enum: [...MODES],
  description:
    'Private apps are readable by members. Public apps are readable by ' +
    'anyone with the link. Open apps also let anyone with the link add data ' +
    'and change what they added. Friends apps also let confirmed friends of ' +
    'a space owner read. Writing requires a writer role unless the app is open.',
}

let ROLES: Role[] = ['owner', 'editor', 'viewer']

// One file of a write, as `files` and each of `drafts` list them.
let FILE = {
  type: 'object',
  properties: {
    path: str('path relative to the app root'),
    content: str('the file text'),
    base64: str('the file bytes, base64, instead of content'),
  },
  required: ['path'],
}

// What app_files does to a file, in the order an app is built, and what each
// takes: the op's schema and its refusal both say them from here.
let TAKES: Record<string, string> = {
  list: 'an optional draft',
  read: 'path, paths, or neither for every text file',
  write: 'path and content (base64 for bytes), or files: [{path, content}, …]',
  patch: 'path, find and replace, or edits: [{path, find, replace}, …]',
  fetch: 'path and url',
  delete: 'path',
  history: 'path',
  restore: 'path with optional sha or at, or no path to undo the last write',
  discard: 'draft when several drafts are open',
}
let OPS = Object.keys(TAKES)
let DEFAULT_OP = 'A call with app and optional space or draft lists files. ' +
  'Omit op to read by path or paths, write with content or files, or patch with find and replace or edits.'

// app_files' arguments.
let FILES_INPUT: Shape = {
  type: 'object',
  properties: {
    space: SPACE,
    app: str(APP.description + ' A former slug or exact title also works.'),
    allow_missing: {
      type: 'boolean',
      description:
        'For a file list before a first deploy, return missing: true if the app slug is free in the selected space.',
    },
    op: {
      type: 'string',
      enum: OPS,
      description: DEFAULT_OP + ' ' +
        OPS.map((op) => `${op}: ${TAKES[op]}`).join('; '),
    },
    draft: str(
      'Pass an open draft id when several drafts are open, or to choose ' +
        'the draft to discard or use as the base for drafts. Omit draft ' +
        "to use this conversation's only current draft or the app's only current draft. " +
        "Read and history prefer this conversation's most recently edited current draft. " +
        'If the choice is still ambiguous, op: list shows the live files and draft IDs when the app has a release. ' +
        'With none current, a read sees the live ' +
        'files and a write opens a draft. Released or discarded ids are ' +
        'closed. Use an open id or write without draft if none are open. ' +
        'Use new to read or list live files, or to start a separate draft from them on a write.',
    ),
    path: str(
      'File path relative to the app root, such as index.html. Required ' +
        'for fetch, delete, history, a one-file write, and a patch without edits. For restore, ' +
        'leaving path, sha and at out goes back one write: every file ' +
        "the app's newest write changed returns to what it replaced",
    ),
    paths: {
      type: 'array',
      items: { type: 'string' },
      description: 'for read: several paths answered in one call, each ' +
        'with its SHA-256. With neither path nor paths, read answers ' +
        'every text file in the app',
    },
    content: str('the file text, for write'),
    encoding: {
      type: 'string',
      enum: ['base64'],
      description:
        'For read with a single path, return the original bytes in base64 (up to 1 MiB, optionally from offset).',
    },
    offset: {
      type: 'integer',
      minimum: 0,
      description:
        'For a single base64 read, start at this zero-based byte and return up to 1 MiB. Use the returned next_offset to continue.',
    },
    base64: str(
      'the file bytes, base64-encoded, instead of content: for a file ' +
        'that is not text, such as the .wasm a worker.js imports',
    ),
    find: str(
      'for patch: the exact text to replace, which must appear exactly ' +
        'once unless all is true',
    ),
    all: { type: 'boolean', description: 'for patch: replace every match' },
    edits: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          path: str('path relative to the app root'),
          find: str(
            'the exact text, which must appear once unless all is true',
          ),
          replace: str('what goes in its place; empty removes it'),
          all: {
            type: 'boolean',
            description: 'replace every match for this edit',
          },
        },
        required: ['path', 'find', 'replace'],
      },
      description: 'for patch: many edits in one call, instead of ' +
        "path, find and replace, across any of the app's files. They " +
        'apply in order, all or none, in one write. Send every edit a ' +
        'change needs as one patch call rather than one call each',
    },
    replace: str(
      'for patch: what goes in its place; the empty string removes the ' +
        'text',
    ),
    url: str(
      'for fetch: the https URL whose response body is written to ' +
        'path, which vendors a library into the app without transcribing ' +
        'it',
    ),
    sha: str(
      'for restore: the SHA-256 content hash of the version to put back, from op ' +
        'history. With both sha and at left out, the newest is put back',
    ),
    at: str(
      'for restore: put the file back to what it was at this moment, ' +
        'e.g. 2026-09-06T14:20:00Z',
    ),
    files: {
      type: 'array',
      items: FILE,
      description: 'several files to write at once, instead of ' +
        'path and content: the whole app in one call',
    },
    drafts: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        properties: {
          files: { type: 'array', items: FILE },
        },
        required: ['files'],
      },
      description: 'for options the person asked to choose between, each a ' +
        'different approach to their problem, never another look of one ' +
        'app. Each entry is ' +
        '{files: [{path, content}, …]} holding its own files, laid over ' +
        'what files shares. One entry is a plain write. Two to four entries ' +
        'write separate drafts. More than four is refused. Send at most four ' +
        'per call and use draft: new on later batches to start from live. ' +
        'The first lands in the draft the draft argument picks, each ' +
        'other opens one beside it, and the answer lists their ids.',
    },
  },
  required: ['app'],
}

// The names a caller that meant `content` sends it under.
let CONTENTISH = ['contents', 'text', 'body', 'code', 'source', 'html', 'data']

// The refusal of a call with no op and nothing to write (the schema refuses an
// op it does not list): the likely fix first, read off what the call did send,
// then any argument the tool has no use for, since a caller that left the op
// out has often guessed a name too (`contents` for `content`).
let opless = (args: Args) => {
  let stray = Object.keys(args).filter((k) => !(k in FILES_INPUT.properties))
  let unused = stray.length ? ` app_files takes no ${stray.join(', ')}.` : ''
  let meant = args.edits != null || args.find != null || args.replace != null
    ? 'patch'
    : args.url != null
    ? 'fetch'
    : args.paths != null
    ? 'read'
    : args.sha != null || args.at != null
    ? 'restore'
    : null
  if (meant) {
    return `Set op: '${meant}'. ${meant} takes ${TAKES[meant]}.`
  }
  let named = stray.find((k) => CONTENTISH.includes(k))
  if (named) {
    return `Send the file's text as content, not ${named}: a write takes ` +
      `${TAKES.write}, and may leave op out.${unused}`
  }
  return DEFAULT_OP + ' The available operations are ' +
    OPS.map((op) => `${op} (${TAKES[op]})`).join('; ') +
    `.${unused}`
}

// Give a terse argument refusal the shape its op takes (T-1031).
// A refusal with its own recovery already says what to send.
let fileReadAdvice = (run: Tool['run']): Tool['run'] => async (ctx, args) => {
  try {
    return await run(ctx, args)
  } catch (error) {
    let op = opOf(args)
    if (!overBudget(error) || !['list', 'read'].includes(op)) {
      throw error
    }
    let { space, app, draft, path, paths, encoding, offset } = args
    let at = { space, app, draft }
    let call = (input: Args) =>
      'app_files ' + JSON.stringify({ ...at, ...input })
    let asked = typeof path == 'string'
      ? path
      : Array.isArray(paths)
      ? paths[0]
      : undefined
    let same = call({ op: args.op, path, paths, encoding, offset })
    let detail = op == 'read' && paths == null && path != null
      ? `Retry when the Store's other reads finish with ${same}.`
      : op == 'read' && asked
      ? `Read one path at a time, starting with ${
        call({ op: 'read', path: asked })
      }.`
      : op == 'list'
      ? `Retry the listing when the Store's other reads finish with ${same}.`
      : `List the paths with ${
        call({ op: 'list' })
      }, then pass one path per read.`
    throw new CallError(
      'Refused',
      'Query page exceeds the Store read budget.',
      detail,
    )
  }
}

let shaped = <T extends Pick<Tool, 'run'>>(tool: T): T => ({
  ...tool,
  run: async (ctx, args) => {
    try {
      return await tool.run(ctx, args)
    } catch (e) {
      let op = opOf(args)
      if (!(e instanceof CallError) || e.code != 'arguments' || e.detail) {
        throw e
      }
      // Which space was meant is no question about what the op takes.
      if (e.summary.startsWith('space: ')) throw e
      if (!OPS.includes(op) || e.summary.includes(TAKES[op])) throw e
      throw new CallError(
        'arguments',
        `${e.summary} — ${op} takes ${TAKES[op]}`,
        e.detail,
      )
    }
  },
})

// The ops that need a writer, which is every one that changes a byte.
let WRITES = ['write', 'patch', 'fetch', 'delete', 'restore', 'discard']
export let writesFiles = (op: unknown) => WRITES.includes(String(op))
// The draft a call names (written.ts `chosen`), or none for the caller's own.
let draftArg = (args: Args) =>
  args.draft == null ? null : text(args.draft, 'draft')

// Where a write landed, as its answer ends: the draft's id, and the person's
// other open drafts of the app, so a conversation goes on in the one it means
// (D-414) and releases only its own.
let landedIn = (
  app: App,
  who: Who,
  id: string | null,
  drafts: AppDraft[],
) => {
  if (!id) return ''
  let others = drafts.filter((d) =>
    d.eid != id && (!d.by || d.by == who.person)
  )
  return `\nIn draft ${id}: pass draft: '${id}' to go on in it, and to ` +
    'app_deploy to release it.' +
    (others.length
      ? ` Your other open drafts of ${app.slug}: ${
        others.map((d) => d.eid).join(', ')
      }.`
      : '')
}

// The answer to a write of several drafts (`fannedAt`): the files they share,
// each draft's id with its own files, and what each next step takes.
let fannedOut = async (
  ctx: Ctx,
  space: Space,
  app: App,
  who: Who,
  shared: { path: string; bytes: Uint8Array }[],
  fan: { path: string; bytes: Uint8Array }[][],
  c: Clock,
  asked: DraftTarget,
) => {
  let { sent, each, drafts } = await fannedAt(
    ctx.env,
    ctx.dir,
    space,
    app,
    who,
    shared,
    fan,
    c,
    asked,
    ctx.call,
  )
  let said = (fs: typeof sent) =>
    fs.map((f) => `${f.path} — ${stored(f.path, f.bytes, f.sha)}`).join('\n')
  let ids = drafts.filter((d): d is string => !!d)
  return {
    text: `wrote ${ids.length} drafts of ${space.slug}/${app.slug}` +
      (sent.length ? `; shared by all:\n${said(sent)}` : ':') + '\n' +
      drafts.map((d, i) =>
        d
          ? `draft ${d}:\n${said(each[i])}`
          : `drafts[${i}] changed nothing the drafts started from, so ` +
            'opened no draft'
      ).join('\n') +
      "\napp_preview with draft: '<id>' shows one; decision_new with a " +
      "choice per draft, its shows the draft's id, asks the person which; " +
      "app_deploy with draft: '<id>' releases the one chosen.",
    space,
    value: { drafts: ids },
  }
}

export let opOf = fileOperation

// A list argument, forgiving of a model that sends one id bare: a string
// and a list of one mean the same thing, and refusing the string would only
// teach the agent to guess again.
let list = (v: unknown, what: string) =>
  v == null ? [] : (Array.isArray(v) ? v : [v]).map((one) => text(one, what))

// `seen: true` is "I have seen them all", the same as `all`.
let errorsToArchive = (
  args: Args,
) => [
  ...list(args.fixed, 'fixed'),
  ...(args.seen === true ? ['all'] : list(args.seen, 'seen')),
]

/** The app calls that can use platform-admin standing. The connector's
 * early lookup must ask with the same standing as the tool. */
export let appAdminStanding = (name: string, args: Args): boolean => {
  if (name == 'app_files') return !writesFiles(opOf(args))
  if (name == 'app_errors') return !errorsToArchive(args).length
  if (name == 'app_deploy') return args.clean_page_links != null
  return name == 'app_versions'
}

let decoder = new TextDecoder()
let decoded = (bytes?: Uint8Array) => decoder.decode(bytes)

let filePath = (value: unknown, field = 'path') => {
  if (typeof value == 'string' && value) return value
  throw refuse(
    'arguments',
    `${field} is required. Set ${field} to a file path relative to the app root, such as 'index.html'.`,
  )
}

// The many-file form of a write: `files: [{path, content}]`, so an app is one
// call and not one call per file (C-32624 item 5). Each refusal says which
// entry was wrong, since the model sent them all at once.
let files = (
  v: unknown,
  name = 'files',
): { path: string; bytes: Uint8Array<ArrayBuffer> }[] => {
  if (v == null) return []
  if (!Array.isArray(v)) {
    throw refuse('arguments', `${name}: a list of {path, content}`)
  }
  return v.map((one, i) => {
    if (!one || typeof one != 'object') {
      throw refuse('arguments', `${name}[${i}]: {path, content}`)
    }
    let f = one as Record<string, unknown>
    return {
      path: filePath(f.path, `${name}[${i}].path`),
      bytes: bytesOf(f, `${name}[${i}].`),
    }
  })
}

// One entry is a plain write. With several, each entry has its own draft.
let entries = (v: unknown) => {
  if (v == null) return []
  let say =
    'drafts takes one to four entries, each {files: [{path, content}, …]}'
  if (!Array.isArray(v) || !v.length) {
    throw refuse('arguments', say)
  }
  if (v.length > 4) {
    throw refuse(
      'arguments',
      'drafts takes at most four entries per call. Send the rest in later ' +
        'calls with draft: new to start those drafts from the live files.',
    )
  }
  return v.map((one, i) => {
    let own = files(
      (one as Record<string, unknown> | null)?.files,
      `drafts[${i}].files`,
    )
    if (!own.length) throw refuse('arguments', `drafts[${i}]: ${say}`)
    return own
  })
}

let access = (v: unknown): Access => {
  let s = text(v, 'access')
  if (!(MODES as readonly string[]).includes(s)) {
    throw refuse('arguments', `access: one of ${MODES.join(', ')}`)
  }
  return s as Access
}

// Where app_set's screenshot comes from: an image among the app's uploads,
// named as the call that kept it answered. An upload also answers an
// attachment, the row naming the image, which is 64 hex characters too.
let shotFrom = (app = '<app>') =>
  `the eid POST /${app}/api/blob answered for it (64 hex characters, not ` +
  'the attachment it answered beside it; the url it answered works too), ' +
  'or the screenshot app_preview answered with released: true and keep: true'

// What app_set says when its screenshot names no image among the app's
// uploads.
let unshot = (v: string, space: Space, app: App) =>
  `no image ${v} among ${space.slug}/${app.slug}'s uploads: screenshot is ` +
  shotFrom(app.slug)

// A CSS colour (apps.ts `manifesting`/`pinned`, T-33055) — a hex triple like
// `#4c773e`, an `rgb()`/`hsl()` function, or a named colour. Loose enough for
// any of those, tight enough that it can never break out of the HTML
// attribute it is woven into unescaped.
let CSS_COLOR = /^[#a-zA-Z0-9(),.%\s-]{1,64}$/
let color = (v: unknown, what: string) => {
  let s = text(v, what).trim()
  if (!CSS_COLOR.test(s)) {
    throw refuse('arguments', `${what}: a CSS colour like #4c773e`)
  }
  return s
}

// A yes or a no. Models send a JSON boolean where the schema says one and
// the word where they are typing prose, so both are read rather than
// teaching an agent to guess again (`list` above takes the same line).
// What store_restore puts back, and how its answers name it: an app's store,
// put back by whoever may write it, or with `operator` the space's Operator,
// which is the whole space's work, so only its owner puts it back.
let restorable = async (ctx: Ctx, args: Args, operator: boolean) => {
  if (operator) {
    let { space } = await owns(ctx, args)
    return {
      space,
      of: space as App | Space,
      name: `${space.slug}'s Operator`,
      store: operatorRecovery(ctx.env, space.eid) as Restorable,
      again: 'store_restore(operator: true',
    }
  }
  if (args.app == null) {
    throw refuse('arguments', 'app: the app whose store to put back')
  }
  let { space, app, store } = await inApp(ctx, args, true)
  return {
    space,
    of: app as App | Space,
    name: `${space.slug}/${app.slug}'s store`,
    store: store as Restorable,
    again: `store_restore(app: '${app.slug}'`,
  }
}

let role = (v: unknown): Role => {
  let s = text(v, 'role')
  if (!(ROLES as string[]).includes(s)) {
    throw refuse('arguments', `role: one of ${ROLES.join(', ')}`)
  }
  return s as Role
}

// An address, in the one spelling the platform stores (signin.ts canon), so
// an invite and the sign-in that answers it are the same person.
let address = (v: unknown) => {
  let at = canon(text(v, 'email'))
  if (!sendable(at)) {
    throw refuse('arguments', 'email: an address like name@example.com')
  }
  return at
}

// What a member tool adds about the Operators a seat's change took out of
// the space (operator-reach.ts `leftWith`).
let operatorsOut = (spaces: Space[]) =>
  spaces.length
    ? `; ${spaces.map((s) => `${s.slug}'s Operator`).join(' and ')} no longer ${
      spaces.length > 1 ? 'work' : 'works'
    } there`
    : ''

// A domain, as forgivingly as the rest of this file reads an argument: a
// model that pastes `https://herbusiness.com/` means the hostname in it, and
// refusing that would only teach it to guess again. A trailing dot is the
// same name, and the store keeps one spelling.
/** A hostname as a person typed it (a scheme, a path or a trailing dot
 * taken off), or a refusal saying what one looks like. */
export let hostname = (v: unknown) => {
  let s = text(v, 'hostname').trim().toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
    .replace(/[/?#].*$/, '')
    .replace(/\.$/, '')
  if (!HOST.test(s)) {
    throw refuse(
      'arguments',
      'hostname: a domain like herbusiness.com or www.herbusiness.com',
    )
  }
  return s
}

// The place a domain points at, written the way every other answer here
// writes an address: the space alone, or the one app in it (T-34596).
let place = (space: Space, app: App | null) =>
  app ? `${space.slug}/${app.slug}` : space.slug

// And what that means at the domain, in a sentence, because the difference is
// the whole feature: a space's domain is the space's own hostname under
// another name, and an app's domain is that app and nothing else.
let serving = (host: string, app: App | null, to: string | null = null) =>
  to
    ? `It sends every visitor to https://${to}/, path and all.`
    : app
    ? `The app answers at https://${host}/.`
    : `Its front page answers at https://${host}/ and every app at ` +
      `https://${host}/<app>/.`

// One DNS record as a line a person copies from, and an MX record's priority,
// which their registrar asks for beside it.
let recordLine = (
  r: { type: string; name: string; value: string; priority?: number },
) =>
  `  ${r.type}  ${r.name}  →  ${r.value}` +
  (r.priority == null ? '' : `  (priority ${r.priority})`)

// The mailboxes a place has at its mail domain, as post.ts `mailedTo` reads
// them: at an app's domain every one is the app's; at a space's, an app's name
// is that app and any other is the space's own mailbox.
let mailboxes = (
  mail: string,
  space: Space,
  app: App | null,
  apps: App[],
) => {
  if (app) return `Every address at ${mail} reaches ${place(space, app)}.`
  let named = apps.filter((a) => !a.trashed).map((a) => `${a.slug}@${mail}`)
  return `An app's name at ${mail} reaches that app` +
    (named.length ? ` (${named.join(', ')})` : '') + `, and any other name, ` +
    `such as clerk@${mail}, reaches the space's home app inbox and its Operator.`
}

// What an attach that is not serving yet files for the space's owners.
let STEPPED = (host: string) =>
  `The space's owners also have adding ${host}'s records as a step in ` +
  'Finish setting up on yaks.app, written for its DNS provider, which ' +
  'checks itself off once the domain is live.'

let dmarc = (mail: string) =>
  `If the domain has no DMARC policy, add TXT _dmarc.${mail} → v=DMARC1; p=none.`

// Why a mail domain has no records to show yet, and the verb that finishes it.
let unready = (host: string, mail: string, m: Mail) =>
  `Mail at ${mail} is not set up yet: ${
    m.waiting ?? m.failed ?? 'its provider does not hold it'
  }. domain_attach(hostname: '${host}') again sets it up and answers its ` +
  'records.'

// Where a domain's mail is, said once it is decided: beside any mail the
// domain already takes, or below its CNAME, which leaves no room for an MX.
let mailAt = (host: string, mail: string, via: string) =>
  `Mail is at ${mail}, carried by ${via}` +
  (mail == host
    ? ''
    : apex(host)
    ? `, beside any mail ${host} already takes, which keeps working`
    : `: ${host} is served by its CNAME, which DNS lets hold no MX`) +
  '.'

// A mail record's line in domain_status, marked as `reading` marks a step.
let arrival = (r: DomainRecord) =>
  `${r.arrived ? '✓' : '…'}${recordLine(r).slice(1)}`

let TO = str(
  'another domain of the same space or app, already attached, that this one ' +
    'sends every visitor to, path and all: www.herbusiness.com, so ' +
    'herbusiness.com opens it. Leave it out and this domain serves the place ' +
    'itself. Attaching a domain that is already attached sets this again',
)

let slug = (v: unknown, what: string) => {
  let s = text(v, what)
  if (!SLUG.test(s)) {
    throw refuse('arguments', `${what}: not a slug (a-z, 0-9, -)`)
  }
  return s
}

// A slug about to become an address, which may not be one the platform keeps
// for itself (directory.ts `RESERVED`).
let unreserved = (s: string, what: string, kept = RESERVED.has(s)) => {
  if (kept) {
    throw refuse(
      'conflict',
      `${what}: ${s} is kept for yaks.app itself, so that nobody reads an ` +
        'address as the platform speaking. Choose another.',
    )
  }
  return s
}

let fresh = (v: unknown, what: string) => unreserved(slug(v, what), what)
// A space's, which no address the apex serves a page at may be either, since
// a space's own is `yaks.app/<space>` (directory.ts `unspaced`).
let freshSpace = (v: unknown, what: string) => {
  let s = slug(v, what)
  return unreserved(s, what, unspaced(s))
}

// A space's or an app's title: folded to one line, and refused over the cap
// with the number rather than cut, so the person's name is never half kept
// (directory.ts `folded`, T-37885).
let titled = (v: unknown) => {
  let s = folded(text(v, 'title'))
  let n = Array.from(s).length
  if (n > TITLE) {
    throw refuse(
      'arguments',
      `title: ${n} characters — ${TITLE} at most. A title is the app's or ` +
        "the space's name; what it is for belongs in its files.",
    )
  }
  return s
}

// The caller as the space's owner, of what a door found: who belongs is the
// owner's to say. An editor writes the data and the files; they do not hand
// out keys.

// The caller as the space's owner, on one of its apps. Offering an app to the
// whole platform is the space's act, not one its editors make: an editor
// writes the app's files, and publishing hands the code to strangers.
// `over` is the platform admin's standing as an owner in every space, which
// only an ask that skips gallery review uses (`skipping`).
let ownsApp = async (ctx: Ctx, args: Args, over = false) =>
  owner(await inApp(ctx, args, true, over))

let inspectsApp = async (ctx: Ctx, args: Args, forInspection = false) => {
  try {
    return owner(await retainedApp(ctx, args))
  } catch (e) {
    if (e instanceof CallError && e.code == 'access') {
      if (forInspection && await admin(ctx)) {
        let call = JSON.stringify(args)
        throw refuse(
          'access',
          `Retry with admin_store_inspect ${call} using your platform-admin account. ` +
            e.message,
        )
      }
      throw refuse(
        'access',
        e.message +
          ' Store inspection requires an owner of the space. Connect ' +
          'with your owner account, then retry with space and app from app_list().',
      )
    }
    throw e
  }
}

let STORED_APP = str(
  "the app slug listed by app_list(space: '<space slug>'), or the eid " +
    'from its trash to inspect a retained store without restoring it',
)

// Asking for the gallery (gallery.ts, T-34476), from either door that takes
// the word — `app_publish(gallery: true)` and `app_set(gallery: true)`. The
// ask is one stamp and a letter to the platform's owner, who decides; the
// listing is not the app owner's to write, because the page it lands on is
// ours (M-4522).
//
// An ordinary repeat keeps the pending review's original timestamp. A listed
// app can still refresh its demo.
//
// `skip` is the platform admin listing the app with no letter, which an agent
// does only when the platform's owner asks (`skipping`). It passes the same
// checks an ask does, and writes the decision a review would.
let waitingForGallery = (at: string) => `already waiting for review since ${at}`

let toGallery = async (
  ctx: Ctx,
  space: Space,
  app: App,
  skip: Actor | null = null,
) => {
  if (!app.published) {
    throw refuse(
      'conflict',
      `${space.slug}/${app.slug} is not published — the gallery shows what ` +
        'people can install, so app_publish it first (or app_publish(app, ' +
        'gallery: true), which does both)',
    )
  }
  if (onGallery(app) == 'listed') {
    await demonstrate(ctx, space, app, call)
    return saying('listed', ctx.env)
  }
  if (!skip && app.gallery?.askedAt) {
    return waitingForGallery(app.gallery.askedAt)
  }
  if (!await pictureOf(ctx.env, space, app)) {
    throw refuse(
      'conflict',
      `${space.slug}/${app.slug} needs a screenshot before gallery review — ` +
        'pass app_set(screenshot: …) an image among its uploads: ' +
        `${shotFrom(app.slug)}; or give its index.html an og:image`,
    )
  }
  if (skip) {
    await demonstrate(ctx, space, app, call)
    await judge(ctx.env, app, true, skip, 'listed without review')
    return saying('listed', ctx.env)
  }
  let owner = await ctx.dir.nameAt(ctx.person) ?? space.slug
  let now = new Date()
  let asking = await ours(ctx.dir, space)
    ? await reviewLetter(ctx, space, pending(app, now), owner)
    : codeReviewLetter({
      title: app.title,
      about: app.published.about,
      url: url(space, app, ctx.env),
      owner,
      app: `${space.slug}/${app.slug}`,
      name: app.published.name,
      version: app.published.version,
    })
  try {
    await submitGallery(ctx.env, app, asking, now)
  } catch (e) {
    if (
      e instanceof Stale && e.comp == 'gallery' && typeof e.current == 'string'
    ) {
      if (e.prop == 'listed_at') return saying('listed', ctx.env)
      if (e.prop == 'asked_at') return waitingForGallery(e.current)
    }
    throw new Error(
      `${space.slug}/${app.slug} is published, but the gallery could not be ` +
        'asked: the submission and letter could not be recorded. Ask again to retry.',
      { cause: e },
    )
  }
  return saying('asked', ctx.env)
}

// The platform owner's review letter (gallery.ts `letter`), with its two
// signed answers, and the code review that preceded it when there was one.
let reviewLetter = async (
  ctx: Ctx,
  space: Space,
  app: App,
  owner: string,
  code?: Verdict,
) => {
  let secret = ctx.env.SESSION_SECRET
  if (!secret) throw new Error('the platform cannot sign a gallery link here')
  return galleryLetter({
    title: app.title,
    about: app.published?.about ?? '',
    url: url(space, app, ctx.env),
    owner,
    yes: galleryDoor(await ticketFor(app, true, secret), ctx.env),
    no: galleryDoor(await ticketFor(app, false, secret), ctx.env),
    ...(code ? { code } : {}),
  }, ctx.env)
}

// Who a gallery decision is recorded as (gallery.ts `decision`). The admin's
// credential acts for whoever asked an agent to use it: `by` names that actor,
// the platform's owner by his address when he asked for this exact act, else
// the agent's project, and `via` the session. Unsaid, the caller and its
// credential.
// What `app_rate` names (T-160643): a published app or skill by its
// published name, or an integration in the directory, with the spaces that
// installed it and its reputation as it reads now.
let ratable = async (ctx: Ctx, args: Args) => {
  if (args.integration != null) {
    let name = text(args.integration, 'integration')
    let i = (await ctx.dir.integrations()).find((i) => i.name == name)
    if (!i) {
      throw refuse('missing', `${name} is not in the integration directory`)
    }
    return {
      name,
      eid: integrationEid(name),
      installers: () => ctx.dir.integrationInstallers([i]),
      reputation: async () => ({
        reviewed: null,
        ...(await ctx.dir.integrationUptakes([i])).get(name) ?? NO_UPTAKE,
        featured: !!i.featured,
      }),
    }
  }
  let name = slug(args.name, 'name')
  let app = await ctx.dir.offered(name)
  let skill = app ? null : await ctx.dir.skillOffered({ name })
  let at = app?.app.published
    ? { shared: app.app, eid: app.app.eid, maker: app.space }
    : skill
    ? { shared: skill.skill, eid: skill.skill.eid, maker: skill.space }
    : null
  if (!at) {
    throw refuse(
      'missing',
      `nothing is published as ${name} — app_published lists what is on offer`,
    )
  }
  let { shared: what, eid, maker } = at
  return {
    name,
    eid,
    installers: () => ctx.dir.installers([{ of: eid, maker: maker.eid }]),
    reputation: async () =>
      reputation(what, await ctx.dir.uptake(eid, maker.eid), maker),
  }
}

let decider = async (ctx: Ctx, args: Args): Promise<Actor> => {
  let by = args.by == null ? ctx.person : text(args.by, 'by')
  if (by.includes('@')) {
    let person = await ctx.dir.personAt(by.toLowerCase())
    if (!person) throw refuse('missing', `nobody on yaks.app is ${by}`)
    by = person
  }
  let via = args.via == null ? ctx.who?.instrument : text(args.via, 'via')
  return { by, ...(via ? { via } : {}) }
}

// `review: false` beside `gallery: true`: the ask lists the app at once, with
// no letter. Only the platform admin may, and an agent holding that credential
// does it only when the platform's owner asks; every other ask goes to him.
let skipping = async (ctx: Ctx, args: Args): Promise<Actor | null> => {
  if (args.review == null || flag(args.review, 'review')) return null
  if (args.gallery == null || !flag(args.gallery, 'gallery')) {
    throw refuse('arguments', 'review: false goes with gallery: true')
  }
  if (!await admin(ctx)) {
    throw refuse(
      'access',
      'only the platform admin lists an app without review; ask with ' +
        'gallery: true and yaks.app reviews it',
    )
  }
  return await decider(ctx, args)
}

// What app_set and app_publish say about skipping review, the same on both.
let SKIP = {
  review: {
    type: 'boolean',
    description: 'false, with gallery: true, lists the app at once without ' +
      "review. Only the platform admin may, and only when the platform's " +
      'owner asks; every other ask goes to him for review',
  },
  by: str(
    "with review: false, who the listing is recorded as: the platform's " +
      'owner (his address) when he asked for it; never a session',
  ),
  via: str('with review: false, the session listing it'),
}

// What every app in the space declares as its own, ranked as homes are
// (directory.ts `ranked`) — the routing table a deploy reads to find a word's
// home (T-32728).
// A store's `/vocab` answers only the words it homes, so a use never looks
// like a second declaration and the first entry here is always the home.
//
// Each answer is the document that store keeps (reach.ts `vocabAt`), keywords
// and all: a home's manifest is written back whole when a sibling grows it,
// and read as types alone it would come back with every `search` erased.
let vocabs = async (ctx: Ctx, space: Space, app?: App) => {
  // A trashed app keeps its store for restoration, but it no longer homes
  // component names for apps that are serving in the space.
  let all = ranked((await ctx.dir.apps(space)).filter((a) => !a.trashed))
  if (app && !all.some((a) => a.eid == app.eid)) all = [...all, app]
  return new Map(
    await Promise.all(
      all.map(async (one) =>
        [one.slug, await vocabAt(ctx.env, space, one)] as const
      ),
    ),
  )
}

// Where each word of the space lives, ranked app first — the first app to
// declare a word is its home (T-32728), and a word this app already declares
// stays its own, because a store's vocabulary is additive forever. `said` is
// every app's manifest beside it, since growing a home means writing the
// home's whole manifest back.
//
// A sandboxed app (@yaks/platform/installs, T-37926) is on neither side of
// that: it borrows no word, so every word it declares is planted in its own
// store, and it is no home, so the space's own apps never write their rows into
// a store whose code is a stranger's. Sandboxing it, or letting it out, moves
// its words at its next release.
let homesIn = async (ctx: Ctx, space: Space, slug: string, app?: App) => {
  let said = await vocabs(ctx, space, app)
  let ours = said.get(slug)?.$defs ?? {}
  let homes: Homes = {}
  if (app && sandboxed(app)) return { said, homes }
  let walled = new Set(
    (await ctx.dir.apps(space)).filter(sandboxed).map((a) => a.slug),
  )
  for (let [at, doc] of said) {
    if (at == slug || walled.has(at) || doc.local) continue
    for (let [name, schema] of Object.entries(doc.$defs ?? {})) {
      if (name in homes || name in ours) continue
      homes[name] = { at, props: schema.properties ?? {}, schema }
    }
  }
  return { said, homes }
}

// The app's data files, as text (seed.ts) — the seed ones for a release, the
// ones a path names for store_load. Only the named ones are read: an app's
// bytes are its pictures as well as its pages, and neither caller has any
// business decoding those.
let texts = (
  blobs: Objects,
  prefix: string,
  paths: string[],
): Promise<Text[]> =>
  Promise.all(paths.map(async (path) => ({
    path,
    text: decoded(await blobs.get(prefix + path)),
  })))

// `map {header: property}` as one argument: its shape, checked once, so a model
// that sent a list or a nested object hears that rather than a header that
// silently went nowhere. Whether a mapped name is a property is csv.ts's, which
// is where the header it came from is still known.
let mapping = (v: unknown): Record<string, string> | undefined => {
  if (v == null) return undefined
  if (typeof v != 'object' || Array.isArray(v)) {
    throw refuse('arguments', 'map: {"Serves how many": "serves"}')
  }
  return Object.fromEntries(
    Object.entries(v as Record<string, unknown>).map(([header, prop]) => [
      header,
      text(prop, `map[${JSON.stringify(header)}]`),
    ]),
  )
}

// What a CSV is read as (csv.ts): the component a row becomes, and the type
// each of its properties takes. The words are the platform's own plus this
// app's, each property as the word that names its type (vocab.ts
// `wordsOf`) — a core property that is a reference or a closed set holds the
// text a cell has anyway, and an object or a list is a cell of JSON.
let sheetOf = async (
  store: Door,
  as: string,
  map?: Record<string, string>,
  env: Pick<Env, 'APEX'> = {},
): Promise<Sheet> => {
  let mine = wordsOf(appDoc(await answer(store, '/vocab')))
  let words: Record<string, Props> = {}
  for (let doc of coreDocs()) Object.assign(words, wordsOf(doc))
  Object.assign(words, mine)
  if (!(as in words)) {
    throw refuse(
      'arguments',
      `as: ${as} is not a component — this app declares ${
        Object.keys(mine).sort().join(', ') || 'none yet'
      }, and the platform declares doc, task, comment, …${teach(env)}`,
    )
  }
  return { as, props: words[as], map }
}

// Whether a manifest can land on this app at all, asked before anything moves
// (app_update). The same two rules a deploy holds it to, both of which throw
// rather than answer: a word another app in the space homes keeps that home's
// property types (vocab.ts `homed`), and this app's own properties keep the
// types their rows were written under (`grew`). Neither writes, so a refusal
// leaves the app exactly as it was — code included.
let fits = async (
  ctx: Ctx,
  space: Space,
  app: App,
  store: Door,
  source: string,
  file: string,
  accepted: string[] = [],
) => {
  let [{ said, homes }, mine] = await Promise.all([
    homesIn(ctx, space, app.slug, app),
    store.consume(
      '/vocab',
      async (r) => r.ok ? meant(await r.json()) : {},
    ),
  ])
  let split = homed(
    unsaid(
      appDoc(source, file),
      heldWords(said.get(app.slug), mine),
      file,
      accepted,
    ),
    homes,
  )
  grew(mine, split.mine)
}

// A release, whichever door asked for it — app_deploy, app_install,
// app_update. Its private draft becomes one immutable source only after the
// version record commits: the components its vocab.json declares planted where the
// space says each word lives, the tools it declares beside them handed to the
// store, its worker.js uploaded to the dispatch namespace, and the version
// moved on — recorded as a version of its own (versions.ts), so app_rollback
// can put this release back later. The answer is every line said beneath the
// door's own sentence.
// A committed release stays successful even if its notification or reporter
// is unavailable. The store's door owns authentication and response cleanup.
export let releaseNotice = async (
  store: Door,
  version: number,
  tags: Record<string, string>,
  report = caught,
  wait?: (ms: number) => Promise<void>,
) => {
  try {
    await retried(
      () =>
        store.consume('/released', async (res) => {
          if (!res.ok) {
            throw Object.assign(new Error(`release notice: ${res.status}`), {
              status: res.status,
            })
          }
          await res.arrayBuffer()
        }, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ version }),
        }, { 'x-yak-kernel': '1' }),
      true,
      (e) =>
        [502, 503, 504].includes(
          (e as { status?: number } | null)?.status ?? 0,
        ),
      wait,
    )
  } catch (e) {
    try {
      report(e, tags)
    } catch { /* the release is already live */ }
  }
}

export let releaseUpdate = async (
  ctx: Ctx,
  space: Space,
  app: App,
  who: Who,
  message?: string,
) => {
  let { person, agent, actor } = who
  let summary = message?.split(/\r?\n\s*\r?\n/, 1)[0].replace(/\s+/g, ' ')
    .trim()
  if (!summary || !person || agent || actor && actor != person) return
  if (isFleetAddress(await ctx.dir.emailAt(person) ?? '')) return
  await tell(ctx.env, space, {
    to: space.eid,
    subject: app.title || app.slug,
    words: summary,
    about: app.eid,
    by: person,
    id: `changed|${app.eid}|${person}|${new Date().toISOString().slice(0, 13)}`,
  })
}

// Read file indexes only when a candidate is missing a dependency.
let releaseRefusal = async (
  ctx: Ctx,
  app: App,
  closing: AppDraft | null,
  missing: Unfound[],
): Promise<string> => {
  let blobs = r2RawObjects(ctx.env.BLOBS)
  let [live, drafts] = await Promise.all([
    served(blobs, app, ctx.env),
    draftsOf(ctx.dir, app),
  ])
  let other = await Promise.all(
    drafts.filter((draft) => draft.eid != closing?.eid).map(async (draft) =>
      [draft.eid, (await drafting(blobs, ctx.dir, app, draft)).files] as const
    ),
  )
  return unfoundSaid(missing, app.version, live, other, closing?.eid)
}

type Released = {
  version: number
  said: string
  serves?: string
  review?: DeployReview
}

export type DeferredRelease = {
  /** The app's own commit of what this releases, which a push makes beside
   * the release (git_receive.ts) and the release's record waits for. */
  sourceCommit: string | Promise<string>
  incoming?: ReadonlyMap<string, Uint8Array<ArrayBuffer>>
  previous?: ReleaseRecord
  fence?: string
  final?: boolean
  /** Hands over the release's rows, what follows its record, and what
   * follows its going live (versions.ts `recordLive`), before its record. */
  collect: (
    release: ReleaseRecord,
    finish: () => Promise<Released>,
    live?: () => void,
  ) => void
  cleanup: (fence: string, unfence: () => Promise<unknown>) => void
}

let published = async (
  ctx: Ctx,
  space: Space,
  standing: App,
  who: Who,
  store: Door,
  release: string,
  fence: string | null,
  files: Awaited<ReturnType<typeof staged>>,
  target?: Version,
  reload?: Reload,
  preserve = false,
  accepted: string[] = [],
  recompile = false,
  message?: string,
  keep = false,
  closing: AppDraft | null = null,
  rows: Rows = 'none',
  repair = false,
  deferred?: DeferredRelease,
  releaseEid?: string,
): Promise<Released> => {
  let c = ctx.clock ?? clock()
  let blobs = files.files
  let app: App = { ...standing, source: release }
  let prefix = fileKey(space, app, '')
  let bytesAt = (path: string) => blobs.read(prefix + path)
  // The reads the compile does not change, sent now and awaited after it,
  // since each is a round trip of its own and none waits on another
  // (T-124005): the versions this release follows, the app's manifest, and
  // for a release put back whole, whether its bytes are all still kept (a
  // head each, not the bytes).
  //
  // The versions say what this release will be called. Its seed is staged
  // under that version and applied when the directory moves the declaration
  // pointer. The manifest is the app's own components, if it declares any; a
  // manifest the store refuses fails the release: the words and the tables
  // must agree, and a half-planted vocabulary is what `unknown component` is
  // made of.
  let kept = !recompile && target?.source && target.script
    ? {
      ...target,
      files: await releaseFiles(ctx, target),
    }
    : undefined
  let held = pins(r2Objects(ctx.env.BLOBS))
  let early = Promise.all([
    deferred?.previous?.next ??
      ctx.dir.deployHead(standing, !!closing?.commit && !deferred && !target),
    declaring(blobs, space, app),
    ...Object.values(kept?.files ?? {}).map(async (sha) => {
      if (!await held.has(sha)) throw refuse('missing', `no blob for ${sha}`)
    }),
  ])
  // A compile that refuses is the answer; these are read again by nobody.
  early.catch(() => {})
  // And what the words and the worker below read that nothing before them
  // changes: every app's words in the space, and this app's bindings. Its own
  // words are the serving release's, read from `standing`: `app` pairs this
  // release's source with the serving declaration, kept under the serving
  // source, and an app trashed while this runs is read as given.
  let homing = homesIn(ctx, space, app.slug, standing)
  homing.catch(() => {})
  let bound = kept ? undefined : bindings(ctx.env, app)
  bound?.catch(() => {})
  // And the serving release's words, read before the next one is prepared,
  // which also gives a store first reached during a deploy the declaration
  // to keep on failure, and its uses beside it, for what this release stops
  // borrowing below. Most releases ask the compiler nothing (a draft its
  // preview built, a page edited), so they go now, beside everything else
  // read here, rather than wait for a compile to say so.
  let servingWords = Promise.all([
    answer(store, '/vocab'),
    answer(store, '/uses'),
  ])
  servingWords.catch(() => {})
  // And what the last compile left in these files, which the compile reads
  // first and needs nothing below to read.
  let left = kept ? undefined : leftover(blobs, space, app)
  let parsed = await c.time('configured', () => configured(bytesAt))
  // Every key under the app, listed once for the compile and the seed. The
  // release index also records any package-lock.json the compile writes.
  let keys = (await c.time('list', () => blobs.list(prefix)))
    .map((k) => k.slice(prefix.length))
  // The folder the app's addresses serve has to hold something, or every
  // address would answer nothing.
  let dir = parsed.config.assets?.directory
  if (dir && !keys.some((k) => k.startsWith(`${dir}/`))) {
    throw refuse(
      'arguments',
      `wrangler's assets.directory is ${dir}, and ${dir} holds no files: ` +
        `ship the build into it (sandbox_ship with into: "${dir}") or name ` +
        'the folder it is in',
    )
  }
  // A new release is read for what its pages load, beside the compile: an
  // element's file or a module imported by address that the release does not
  // hold is a page broken for every visitor (bug 2badcf95), refused here with
  // the file and the reference rather than heard from a visitor's console.
  // Only plain pages and modules are read; what the compile bundles it
  // resolves itself. An app with a worker is left alone, since the worker may
  // answer any address no file does, and a release put back or installed, or
  // made of the live files rather than the draft (`keep`), was already
  // somebody's live release.
  let paths = own(keys)
  let present = new Set(paths)
  let main = sourceOf(parsed.config, (p) => present.has(p))
  let scripted = present.has(main)
  let broken = target || keep || preserve || scripted
    ? Promise.resolve([])
    : c.time('references', () =>
      unfound(
        paths,
        async (path) => {
          let bytes = await bytesAt(path)
          return bytes && decoded(bytes)
        },
        dir,
        !!app.rooted,
        platformPath,
      ))
  broken.catch(() => {})
  // A space trying modules of their own (D-499) releases each script as one,
  // and packages from /__m/, without the compiler's container, when its lock
  // pins every package it names.
  // A draft carries no lock, which the compile kept in the release it made:
  // the serving release's goes on in this one. A push's files carry it
  // already (`pinnedGit`).
  let modular = !kept && hashing(ctx.env, space)
  if (modular && !files.manifest()[LOCK] && standing.source && !deferred) {
    let lock = await blobs.read(`${standing.source}/${LOCK}`)
    if (lock) await blobs.put(prefix + LOCK, lock)
  }
  let modules = modular
    ? await hashedRelease(
      ctx.env,
      blobs,
      prefix,
      files.manifest,
      scripted ? main : null,
      standing.source,
      (stage, work, of) =>
        c.time(stage, work, of ? () => JSON.stringify(of) : undefined),
    )
    : null
  let hashed = modules?.hashed ?? null
  // Compile in the private release candidate. A failure leaves serving alone.
  let made: Compiled = kept || modules
    ? { lines: [], ...modules?.worker ? { worker: modules.worker } : {} }
    : await c.time(
      'compile',
      () =>
        compiled(
          ctx,
          space,
          app,
          parsed.config,
          keys,
          blobs,
          files.manifest,
          preserve,
          recompile ? 'platform' : 'space',
          left,
        ),
    )
  // The release's index is complete once the compile has written into it, and
  // nothing selects it until `record` moves the pointers, so it goes to the
  // bucket now, beside everything below rather than after it (T-124005). The
  // release it replaces is the one serving now, whose assets it no longer
  // serves are kept for the pages open on it (release.ts `departed`).
  let snapshot = c.time(
    'snapshot',
    () =>
      files.finish(
        parsed.config,
        standing.source,
        undefined,
        hashed ?? undefined,
      ),
  )
  snapshot.catch(() => {})
  let [
    [head, { file: vocabFile, source, pkg }],
    [stored, serving],
  ] = await c.time('serving', () => Promise.all([early, servingWords]))
  let version = target?.version ?? head.newest + 1
  // The files are final once compiled, and so is what the release commits:
  // its app's commit and its space's are made and stored now, beside its
  // words and its worker, which neither waits on; only the rows that select
  // the release wait for all of them (versions.ts `committed`). A push's
  // commit is the push's own, made beside it, and its record its caller's.
  let pinned = files.manifest()
  if (!target && message == null) {
    let live = standing.version
      ? (standing.version == head.newest ? head.files : undefined) ??
        await served(r2RawObjects(ctx.env.BLOBS), standing, ctx.env)
      : null
    message = changeNote(live, pinned)
  }
  let committing = deferred
    ? undefined
    : c.time('commits', () =>
      committed(ctx.dir, who, app, version, pinned, '', {
        taken: closing,
        target,
        message,
        git: ctx.env,
        head,
        releaseEid,
      }))
  committing?.catch(() => {})
  // And what its declaration is called. A rollback selects a version again,
  // so it declares under a name of its own: a declaration once written is
  // never written again, which is what lets discovery keep one
  // (declaration.ts).
  let pointer = target || deferred
    ? `${version}-${crypto.randomUUID()}`
    : String(version)
  let draft = draftStore(ctx.env.STORE, space, app, pointer)
  // The file the app declares its words in — and its name, for every sentence
  // below that tells somebody to go and edit it — with the packages whose
  // words its package.json lends it.
  let statedDoc = stated(source, vocabFile, pkg)
  let { join, ...wordsDeclared } = statedDoc
  let declaration = app.installed ? wordsDeclared : statedDoc
  if (target) accepted = Object.keys(declaration.$defs ?? {})
  // A command was once declared in a file of its own; it is an entry in the
  // manifest now (T-38021), and a file still saying one that way is refused in
  // the sentence that says where it goes, rather than left unread.
  let stray = (await Promise.all(
    ['tools.yml', 'tools.json'].map(async (file) =>
      await blobs.has(fileKey(space, app, file)) ? file : ''
    ),
  )).find(Boolean)
  if (stray) {
    throw refuse(
      'arguments',
      `${stray} is not read: a command is a $defs entry in ${vocabFile} ` +
        'marked "tool": true — move each one there, with each argument a ' +
        'JSON Schema and the ones a caller must send listed under required, ' +
        `and delete ${stray}: ${TOOLS_EXAMPLE}`,
    )
  }
  let planted: string[] = []
  let dropped: string[] = []
  // What this manifest moved, which naming the components does not say: a
  // renamed property arrives beside the old one, and the old one keeps every
  // row already written under it (C-32652 item 4).
  let added: string[] = []
  let retained: string[] = []
  // And the words this app uses rather than homes (T-32728).
  let uses: Record<string, string> = {}
  let staged: { app: App; release: string }[] = []
  // The manifest as written, which is where a kind says what it means. It is
  // what the tools below are generated from.
  let manifest: VocabDoc = {}
  let vocabTook = c.since()
  // The manifest as one document (vocab.ts `appDoc`, @yaks/yaml — the file
  // may be .json or .yml): a property's keywords ride all the way to the
  // store that plants it.
  // One word, one home: a word another app in the space already declares is
  // that app's, so this release records a use of it instead of planting a
  // second table, and any property it adds grows the HOME's.
  let { said, homes } = await homing
  manifest = unsaid(
    declaration,
    heldWords(said.get(app.slug), meant(stored)),
    vocabFile,
    accepted,
  )
  let split = homed(manifest, manifest.local ? {} : homes)
  uses = split.uses
  // A word @yaks/people keeps that this app means something else by: its
  // sign-ups leave those rows alone, which the answer says (T-161957).
  let apart = unlike(appWords(manifest).vocab)
  let peers: Promise<VocabDoc[]> | undefined
  let peerDocs = () =>
    peers ??= ctx.dir.apps(space).then((all) =>
      Promise.all(
        all.filter((one) =>
          one.eid != app.eid && !one.trashed && !sandboxed(one)
        ).map((one) => releasedDoc(ctx.dir, blobs, one)),
      )
    )
  // A home release may withdraw a component or property its borrower still
  // declares. Build its next declaration from its own file and the serving
  // manifests of peers.
  let current = said.get(app.slug)?.$defs ?? {}
  let changed = Object.entries(current).some(([name, schema]) =>
    !(name in (split.mine.$defs ?? {})) ||
    Object.entries(schema.properties ?? {}).some(([prop, was]) =>
      JSON.stringify(was) !=
        JSON.stringify(split.mine.$defs?.[name]?.properties?.[prop])
    )
  )
  if (changed && !manifest.local) {
    let defs: Record<string, PropSchema> = { ...split.mine.$defs }
    let names = new Set([...Object.keys(current), ...Object.keys(defs)])
    for (let peer of await peerDocs()) {
      if (peer.local) continue
      let homeWords: Homes = Object.fromEntries(
        [...names].map((name) => [name, {
          at: app.slug,
          props: defs[name]?.properties ?? {},
          schema: defs[name] ?? current[name],
        }]),
      )
      let borrowed = homed(peer, homeWords)
      for (let name of Object.keys(borrowed.uses)) {
        let props = borrowed.grows[app.slug]?.[name]
        if (defs[name] && !props) continue
        defs[name] = {
          ...(defs[name] ?? current[name] ?? peer.$defs?.[name]),
          component: true,
          properties: { ...defs[name]?.properties, ...props },
        }
      }
    }
    split.mine = { ...split.mine, $defs: defs }
  }
  let oldUses: Record<string, string> = JSON.parse(serving)
  let retired: Record<string, Record<string, string[]>> = {}
  if (Object.keys(oldUses).length) {
    let previous = await releasedDoc(ctx.dir, blobs, app)
    let gone = Object.entries(oldUses).flatMap(([name, slug]) =>
      Object.keys(previous.$defs?.[name]?.properties ?? {})
        .filter((prop) => !(prop in (manifest.$defs?.[name]?.properties ?? {})))
        .map((prop) => ({ name, slug, prop }))
    )
    if (gone.length) {
      let docs = await peerDocs()
      for (let { name, slug, prop } of gone) {
        if (
          docs.some((doc) => prop in (doc.$defs?.[name]?.properties ?? {}))
        ) {
          continue
        }
        let props = retired[slug] ??= {}
        props[name] = [...(props[name] ?? []), prop]
      }
    }
  }
  let willSeed = !repair && deferred?.final !== false && !app.seeded &&
    keys.some(seedy)
  // The manifest as a value, for its commands (below) and its views.
  let sent = source?.trim() ? read(source, vocabFile) : {}
  // A tool is checked against the names, so the names are all this reads: the
  // core every app's store plants, the app's own, the ones its dependencies
  // lend, and the ones it borrows. And the two tools every kind this app
  // declares is worth (@yaks/platform/app-commands), beside whatever the
  // manifest said: an app that declared a recipe and no tool of its own still
  // has a verb for putting one in and one for finding it again, which is how
  // the next agent discovers the app at all.
  let commands = (taken: VocabDoc) => {
    let accepting = appDoc(taken)
    return commandsOf(
      sent,
      manifest,
      `${space.slug}/${app.slug}`,
      [
        ...componentsOf(coreDocs()),
        ...componentsOf([accepting, ...lentDocs(accepting)]),
        ...Object.keys(uses),
      ],
      vocabFile,
    )
  }
  // A release that would tell the store what it told the serving release
  // tells it nothing (D-499): the store goes on serving the declaration it
  // holds, and this release names that declaration again, copied under its
  // own name as a save copies it (save.ts). Each declaration keeps the digest
  // of what its release told the store, so the same is what was sent, not
  // what came back; a declaration without one is planted again, as is one
  // whose store kept words the manifest no longer names.
  let told = await digest(JSON.stringify([split.mine, accepted, uses]))
  let standingWords = !target && !repair && !willSeed &&
      standing.declaration && !Object.keys(split.grows).length &&
      !Object.keys(retired).length
    ? await declarationOf(ctx.env, space, standing).catch(() => null)
    : null
  let carried = standingWords?.told == told &&
      JSON.stringify(commands(standingWords.vocab)) ==
        JSON.stringify(standingWords.tools)
    ? standingWords
    : null
  if (carried) {
    pointer = standing.declaration!
    draft = draftStore(ctx.env.STORE, space, app, pointer)
  }
  // Stage the home's table before recording the consumer release. Its whole
  // manifest is written back, so it stays the document the home declared —
  // projected to types, a sibling's deploy would silently unsearch the
  // home's own properties (T-37546).
  for (
    let slug of new Set([
      ...Object.keys(split.grows),
      ...Object.keys(retired),
      ...(willSeed ? Object.values(uses) : []),
    ])
  ) {
    let home = await ctx.dir.app(space, slug)
    if (!home) continue
    let was = said.get(slug) ?? {}
    let defs: Record<string, PropSchema> = { ...was.$defs }
    for (let [name, props] of Object.entries(retired[slug] ?? {})) {
      let remaining = { ...defs[name]?.properties }
      for (let prop of props) delete remaining[prop]
      defs[name] = { ...defs[name], properties: remaining }
    }
    let grown = split.grows[slug] ?? {}
    for (let [name, props] of Object.entries(grown)) {
      defs[name] = {
        ...defs[name],
        properties: { ...defs[name]?.properties, ...props },
      }
      for (let prop of Object.keys(props)) added.push(`${name}.${prop}`)
    }
    let whole: VocabDoc = { ...was, $defs: defs }
    let release = crypto.randomUUID()
    await answer(appStore(ctx.env.STORE, space, home, ctx.env), '/vocab')
    let candidate = draftStore(ctx.env.STORE, space, home, release)
    let accepted = JSON.parse(
      await answer(
        candidate,
        '/vocab',
        {
          method: 'POST',
          body: JSON.stringify(whole),
        },
        vouched(who),
      ),
    )
    await keepDeclaration(ctx.env, space, home, release, {
      vocab: accepted.vocab ?? JSON.parse(await answer(candidate, '/vocab')),
      tools: (await declarationOf(ctx.env, space, home)).tools,
    })
    staged.push({ app: home, release })
  }
  // The words it uses go to the candidate beside the ones it plants: each is
  // a slot of the candidate's own, and neither reads the other.
  let plant = async () => {
    let [planting] = await Promise.all([
      answer(
        draft,
        '/vocab',
        {
          method: 'POST',
          body: JSON.stringify(split.mine),
        },
        { ...vouched(who), [ACCEPTED]: JSON.stringify(accepted) },
      ),
      answer(
        draft,
        '/uses',
        {
          method: 'POST',
          body: JSON.stringify(uses),
        },
        vouched(who),
      ),
    ])
    let mine = JSON.parse(planting)
    planted = mine.comps ?? []
    dropped = mine.dropped ?? []
    added = [...added, ...(mine.added ?? [])]
    retained = mine.kept ?? []
    // The candidate returned its fitted document. A Store from the previous
    // Worker version still answers it at its read door.
    return mine.vocab ?? JSON.parse(await answer(draft, '/vocab'))
  }
  let taken: VocabDoc = carried ? carried.vocab : await plant()
  vocabTook('vocab')
  // And the app's own commands (T-32685, T-38021): the manifest's `$defs`
  // entries marked `"tool": true`, read after the components, since a tool may
  // write a word this very release planted. The declaration is replaced whole
  // — it holds no rows — so an app whose manifest declares none releases none.
  // A `view` names a page in the app's own files (T-32687), so this is the one
  // thing about the manifest the store cannot check: it holds the words, the
  // blobs hold the pages. A view nobody deployed would be a tool whose answer
  // renders nothing, which is worse than a refusal.
  let missing: string[] = []
  for (let file of viewsOf(sent)) {
    if (!await blobs.has(fileKey(space, app, file))) missing.push(file)
  }
  if (missing.length) {
    throw refuse(
      'arguments',
      `${vocabFile}: ${missing.join(', ')} — a view names a page in this ` +
        "app's own files; deploy the page beside index.html",
    )
  }
  // And the manifest is checked here, against the words this app has after the
  // release above: a tool writing a component nobody declared is refused where
  // the vocabulary can be read. The store keeps a declaration as written
  // (graph.ts `/tools`) — a store that parsed its own tools would be a second
  // vocabulary inside the object, and the one that plants the words is the one
  // that can say which they are.
  let checked = carried ? carried.tools : commands(taken)
  // What this release declares is now known, and nothing below changes it, so
  // it goes to the bucket while the seed, the commands and the worker are
  // staged: nothing selects it until `record` moves the pointers, and a write
  // to the bucket is most of a second (T-124005). It is put even where the
  // release names the serving declaration: a declaration is kept under the
  // release whose source reads it (declaration.ts `name`).
  let declare = c.time(
    'declare',
    () =>
      keepDeclaration(ctx.env, space, app, pointer, {
        vocab: taken,
        tools: checked,
        // Words the store kept that the manifest stopped naming are dropped
        // once their rows go, which only a release that plants again finds.
        ...retained.length ? {} : { told },
      }),
  )
  declare.catch(() => {})
  // Check the seed against the candidate words. The store applies it when the
  // directory moves the release pointer; until then the serving rows stay put.
  let sowed: Sown[] = []
  let seedTook = c.since()
  if (willSeed) {
    let head = await byCaller(ctx, who)
    let apply = applying(draft, head, seedPath(vocabFile))
    if (Object.keys(uses).length) {
      await declare
      let named = { space, app: { ...app, declaration: pointer }, who }
      apply = seeding(ctx.env, named, draft, staged, head, vocabFile)
    }
    sowed = await sow(
      await texts(blobs, prefix, own(keys).filter(seedy)),
      apply,
    )
  }
  seedTook('seed')
  let toolsTook = c.since()
  let tooled: { tools?: string[]; views?: boolean } = carried
    ? { tools: Object.keys(checked) }
    : JSON.parse(
      await answer(
        draft,
        '/tools',
        {
          method: 'POST',
          body: JSON.stringify(checked),
        },
        vouched(who),
      ),
    )
  let declared: string[] = tooled.tools ?? []
  // A view list that moved is news to every agent connected who can reach this
  // app (declared.ts, T-33004): a page a command draws its answer in is a
  // resource of theirs, and it appeared or went.
  //
  // The tool list is not news, because it did not move (T-34541): what this
  // deploy grew is a command inside `command`, and what a moved vocabulary
  // grew is graph_apply's schema, not its name. The roster is the same for
  // everybody and moves only when the platform is released (stream.ts).
  toolsTook('tools')
  let script = kept?.script ?? `app-${app.eid}-r-${crypto.randomUUID()}`
  let stagedApp = {
    ...app,
    source: release,
    script,
    lenses: latestSpeaks(dirPart.storeName(space, app), manifest, app.lenses),
  }
  // A release put back runs its kept script, bound to the connections the
  // app had when that release was last live: it is brought up to date with
  // today's before it serves. The release goes back either way, so a binding
  // that did not take is ours to hear about.
  if (kept) {
    await rebind(ctx.env, space, { ...stagedApp, worker: kept.worker })
      .catch((e) =>
        caught(e, { request: 'rebind', space: space.slug, app: app.slug })
      )
  }
  // A page that loads a file the release lacks is refused before anything
  // is deployed or selected; the index and the words above are kept under
  // the candidate, which nothing selects.
  let unloaded = await broken
  if (unloaded.length) {
    throw refuse(
      'arguments',
      await releaseRefusal(ctx, standing, closing, unloaded),
    )
  }
  let deployed = kept
    ? { ready: true, worker: kept.worker, lines: [] }
    : await c.time(
      'worker',
      () =>
        deployWorker(
          ctx.env,
          space,
          stagedApp,
          bytesAt,
          parsed,
          made.worker,
          c,
          bound,
        ),
    )
  if (!deployed.ready) {
    throw refuse(
      'unavailable',
      `app_deploy did not deploy the worker: ${deployed.lines.join('; ')}`,
    )
  }
  let worker = deployed.worker
  let ran = [...made.lines, ...deployed.lines].map((line) => `\n${line}`)
    .join('')
  // What this release IS, kept so one word puts it back (T-32886): the files
  // as a manifest of path to the name of their bytes, those bytes pinned
  // beside them, and Cloudflare's name for the script this uploaded. The
  // app's live pointer and its move record commit together, once the
  // declaration and the release's index sent above have landed: the record
  // makes the release's commits meanwhile, and waits for them, and for what
  // the index shows, only to write the rows that select it.
  let view = Promise.all([declare, snapshot]).then(([, { index }]) =>
    index && reads(mode(stagedApp.access), null)
      ? releaseView(release, index, parsed.config)
      : null
  )
  view.catch(() => {})
  // A push's own commit is made while its objects are stored; the rows that
  // put the release live don't wait for it (versions.ts `recordLive`).
  let sourceCommit = deferred?.sourceCommit
  let recording: Parameters<typeof releaseRecord> = [
    ctx.dir,
    who,
    stagedApp,
    version,
    pinned,
    worker,
    {
      homes: staged,
      sourceWas: standing.source,
      taken: closing,
      fenceWas: fence,
      seeded: sowed.length > 0,
      reload,
      target,
      declaration: pointer,
      join: app.installed ? undefined : (join as Join | undefined) ?? {},
      speaks: ownSpeaks(
        dirPart.storeName(space, app),
        appDoc(source ?? {}, vocabFile),
      ),
      message,
      git: ctx.env,
      head,
      view,
      sourceCommit,
      releaseEid,
      made: committing,
    },
  ]
  // What the draft's preview wrote on its branch merges into the live rows
  // now that the release is live where the release asked for them (rows:
  // all), written as this caller's act, a property both changed waiting for
  // the person's pick; otherwise they stay on the branch until merged or
  // discarded (draft-merge.ts).
  let branched = closing?.branch != null
    ? { ...closing, branch: closing.branch }
    : null
  // What the released pages draw without the kit (preview.ts `kitSaid`),
  // read through the release's own reader, so a page the compile read is
  // not read again. A release put back, remade or repaired says nothing.
  let kitting = target || recompile || repair ? undefined : kitSaid(
    Object.keys(files.manifest() ?? {}),
    async (path) => decoder.decode(await bytesAt(path) ?? new Uint8Array()),
    { space: space.slug, app: app.slug },
  )
  let finish = async (): Promise<Released> => {
    // The rows a kept branch holds are counted beside the reacquire below: a
    // read, acted on only once the caller stands again.
    let counted = branched && rows != 'all'
      ? import('./draft-merge.ts').then(({ rowsOn }) =>
        rowsOn(appStore(ctx.env.STORE, space, app, ctx.env), branched.branch)
      )
      : undefined
    counted?.catch(() => {})
    // Recording the release changed the directory epoch. Replace the app,
    // caller and Store door together before any protected follow-up work.
    if (ctx.reopen) {
      let current = await reacquire(ctx, space, app, true, !!who.administrative)
      if (
        current.app!.source != release || current.app!.declaration != pointer ||
        current.app!.version != version
      ) {
        throw refuse('conflict', 'release changed before its follow-up work')
      }
      space = current.space
      app = current.app!
      who = current.who
      store = current.store!
    }
    // What follows a live release asks three different doors and none waits on
    // another: the store hears its release, connected agents hear a moved view
    // list, and the tracker closes what earlier versions broke.
    let after = <T>(work: () => Promise<T>) =>
      work().catch((e): undefined => {
        // The release is out; an open break is the softer wrong, and the tracker hears.
        try {
          caught(e, { tool: 'app_deploy', space: space.slug, app: app.slug })
        } catch { /* the release is already live */ }
      })
    if ('retirement' in deployed && deployed.retirement) {
      let letter = await after(() =>
        retirementLetter(ctx.env, ctx.dir, space, deployed.retirement!)
      )
      ran += `\n${
        letter ??
          'The retired storage is kept. Its confirmation letter could not be sent yet.'
      }`
    }
    // The view that follows a release is the person opening what they changed:
    // its files are asked for once now, so that view finds them cached
    // (files.ts `warm`). And the store tells the pages open on it that a
    // release went out; the answer says nothing that depends on either, so
    // nobody waits on them (T-124005).
    background(
      after(() => warm(ctx.env, app.eid, release, Object.keys(pinned), dir))
        .then(() => {}),
    )
    background(
      releaseNotice(store, version, {
        tool: 'app_deploy',
        space: space.slug,
        app: app.slug,
      }),
    )
    // One Update per app, person and hour, with the release's own description.
    if (!target && !recompile && !repair) {
      background(after(() => releaseUpdate(ctx, space, app, who, message)))
    }
    // A preview link open on the draft this released goes on showing it: its
    // pages show what was released.
    if (closing && (closing.previewed || (!closing.by && app.followed))) {
      background(
        watching(ctx.env, space, app)({
          app: app.eid,
          link: linkFor(app, closing),
          draft: null,
          branch: closing.branch,
          files: [],
          at: new Date().toISOString(),
        }),
      )
    }
    let live = { ...app, version, declaration: pointer }
    let merging = branched && rows == 'all'
      ? await after(async () => {
        let { draftReleased } = await import('./draft-merge.ts')
        return await draftReleased(ctx.env, space, live, branched, who)
      })
      : undefined
    let left = branched && rows != 'all'
      ? await after(async () => {
        let { draftKept } = await import('./draft-merge.ts')
        return await draftKept(
          ctx.env,
          ctx.dir,
          space,
          live,
          branched,
          version,
          who,
          counted,
        )
      })
      : undefined
    if (tooled.views) await after(() => viewsMoved(ctx, space))
    // A published app's offer does not move with a deploy: publishing is the
    // owner's deliberate act and pins the version strangers install, so an
    // editor's deploy must not change what the whole platform gets. Silence
    // was the bug (T-33146) — installers kept taking v1 while v2 served and
    // nothing said so — and the fix is that the deploy door says it.
    let offer = app.published
    let trailing = offer && offer.version != version
      ? `\noffered as ${offer.name} is still v${offer.version}, so anyone ` +
        'installing it gets that code — app_publish again to offer this one'
      : ''
    let serves = parsed.config.assets?.directory
    return {
      version,
      serves,
      said: ran +
        trailing +
        (await kitting ?? '') +
        mergedSaid(merging) +
        keptSaid(left, closing, space, standing) +
        servesSaid(serves) +
        // What this app can now be asked to do, as `command` takes them: bare
        // names, because a command is said with its app beside it rather than
        // spliced into it (declared.ts, T-34541).
        (declared.length ? `\ncommands: ${declared.join(', ')}` : '') +
        (planted.length ? `\ncomponents: ${planted.join(', ')}` : '') +
        // The documentation an agent will not find: each component says what
        // it is and where a person sees it, or only its name (D-162751). A word
        // another app homes is documented there, so only this app's own count.
        unwritten(split.mine, vocabFile).map((one) => `\n${one}`).join('') +
        // The data the app came with, said once — the deploy after this one
        // finds the mark and seeds nothing.
        (sowed.length
          ? `\nseeded ${sowed.length} ${
            sowed.length == 1 ? 'entity' : 'entities'
          } from ${[...new Set(sowed.map((s) => s.file))].join(', ')}`
          : '') +
        // A word another app in the space already homes: this app writes it,
        // and the answer says where its rows land (T-32728).
        livesIn(uses).map((one) => `\n${one}`).join('') +
        apart.map((word) =>
          `\n${word} differs from @yaks/people's ${word}, so a sign-up here ` +
          'never matches or adds people in it: declare it as @yaks/people ' +
          'does, or name the package in package.json and drop it from ' +
          `${vocabFile}, or give this word another name`
        ).join('') +
        (added.length ? `\nadded: ${added.join(', ')}` : '') +
        // What to DO about a property the manifest stopped naming, which the bare
        // list never said: the board that read "5.2 mi in null min" was a
        // rename nobody was told to finish (C-32730 item 4).
        // …named in the file the app actually wrote, since either format of
        // it is a manifest (`spelled` above, M-34605).
        (retained.length
          ? `\nkept, not in ${vocabFile} (the rows are there): ${
            retained.join(', ')
          } — name it in ${vocabFile} again to keep writing it, or move its ` +
            'rows to the new word yourself, a row at a time with graph_query ' +
            'then graph_apply. Nothing is migrated behind you; once no row ' +
            'holds a value under it, the next deploy drops it.'
          : '') +
        (dropped.length
          ? `\ndropped (nothing stored in it): ${dropped.join(', ')}`
          : ''),
    }
  }
  if (deferred) {
    deferred.collect(
      await c.time('prepare', () => releaseRecord(...recording)),
      finish,
    )
    return { version, said: '' }
  }
  await c.time('record', () => record(...recording))
  return await c.time('after', finish)
}

// What a release said of the rows its draft's preview left on its branch
// (draft-merge.ts `draftKept`), and how to merge or drop them.
let keptSaid = (
  rows: number | undefined,
  draft: AppDraft | null,
  space: Space,
  app: App,
) =>
  !rows || !draft ? '' : `\n${plural(rows, 'row')} the draft's preview wrote ` +
    `${rows == 1 ? 'stays' : 'stay'} on its branch, out of the live app: ` +
    `app_deploy(app: '${app.slug}', space: '${space.slug}', draft: ` +
    `'${draft.eid}', rows: 'all') merges ${them(rows)} into the live ` +
    `rows, and app_files(app: '${app.slug}', space: '${space.slug}', ` +
    `op: 'discard', draft: '${draft.eid}') drops ${them(rows)}`

// `n` of `thing`, the plural where it is not one.
let plural = (n: number, thing: string, things = `${thing}s`) =>
  `${n} ${n == 1 ? thing : things}`
let them = (n: number) => n == 1 ? 'it' : 'them'

// What a release said of its draft's preview rows (draft-merge.ts).
let mergedSaid = (
  m?: { conflicts: unknown[]; merged: number; asked: string | null },
) =>
  !m
    ? ''
    : m.conflicts.length
    ? `\n${
      plural(m.conflicts.length, 'property', 'properties')
    } the draft's preview and the live app both changed ` +
      `${m.conflicts.length == 1 ? 'waits' : 'wait'} ${
        m.asked
          ? 'for the person to pick a side in their Updates'
          : 'for a pick'
      }, and nothing else the preview wrote merges until then`
    : m.merged
    ? `\nmerged what the draft's preview wrote into the live app's rows (${
      plural(m.merged, 'entity', 'entities')
    })`
    : ''

type DeployReview = {
  base: number
  version: number
  removed: string[]
  replaced: string[]
}

/** Refuse building in a space whose trial is over and that pays for no
 * plan (D-476, @yaks/platform/standing `buildPaused`): a new app, an install
 * or a deploy. Its apps keep running, and saving content, rolling back and
 * taking a maker's update to an installed copy all still work: those build
 * nothing new of the space's own. */
export let paused = (ctx: Ctx, space: Space) => {
  let no = buildPaused(space, ctx.env)
  if (no) throw refuse('limit', no)
}

/** Each app a refused space push put live, back at the version it served
 * before (git_receive.ts): what the push put live is in no commit on the
 * space's branch. `live` is the version the push put live, by app; an app
 * something has moved on from it since is left where it is. */
export let takenBack = async (
  ctx: Ctx,
  space: Space,
  before: App[],
  live: Map<string, number>,
) => {
  for (let was of before) {
    let ours = live.get(was.eid)
    if (ours == null || !was.version) continue
    let { app, who, store } = await reacquire(ctx, space, was)
    if (app?.version != ours) continue
    let want = await ctx.dir.deployAt(app, was.version)
    if (!want) continue
    await released(ctx, space, app, who, store!, {
      target: want,
      expectedVersion: ours,
    })
  }
}

let deployDraftCall =
  (space: Space, app: App, options: Args) => (draft: string) =>
    `app_deploy ${
      JSON.stringify({ space: space.slug, app: app.slug, draft, ...options })
    }`

let closedDeployDraft = async (
  dir: Directory,
  app: App,
  draft: string,
  retry: (draft: string) => string,
  drafts?: AppDraft[],
): Promise<CallError> => {
  let [open, release] = await Promise.all([
    drafts ?? draftsOf(dir, app),
    dir.draftRelease(app, draft),
  ])
  return deployDraftRefusal(app, draft, open, release, retry)
}

export let released = async (
  ctx: Ctx,
  space: Space,
  app: App,
  who: Who,
  store: Door,
  {
    target,
    reload,
    preserve = false,
    accepted = [],
    base,
    confirm = false,
    expectedVersion,
    recompile = false,
    fence: drew,
    holder,
    message,
    over,
    keep = !!over,
    draft: asked = null,
    files: pushed,
    rows = 'none',
    patience,
    repair = false,
    purgeInBackground = false,
    deferred,
    copyFeedback,
    releaseEid,
  }: {
    target?: Version
    reload?: Reload
    preserve?: boolean
    accepted?: string[]
    base?: number
    confirm?: boolean
    expectedVersion?: number
    /** `target` made again from its files, compiled by today's toolkit,
     * rather than its kept release put back. */
    recompile?: boolean
    /** The fence to take, drawn and kept by a caller that can die holding
     * it (versions.ts `drawn`). */
    fence?: string
    /** The name the fence this release draws carries, for a caller whose
     * recovery lifts it if the release died holding it (versions.ts
     * `unheld`). */
    holder?: string
    /** What the release changed and why (app_deploy `message`). */
    message?: string
    /** The files to release made from the live ones while the fence holds
     * them, in place of the draft's (save.ts): two callers each change what
     * the one before them released. */
    over?: (live: Files) => Promise<Files>
    /** The draft stays as it is, its edits still unreleased: this release is
     * not made of it. */
    keep?: boolean
    /** The draft this release is made of (written.ts `releasing`), which it
     * closes; none releases the live files again. A release of other files
     * (`target`, `over`, `files`) takes none, and leaves every draft open.
     * A caller still reading which it is hands the read, which goes on
     * beside the reacquire. */
    draft?: AppDraft | null | Promise<AppDraft | null>
    /** The files to release, pinned already, in place of a draft's: a space
     * push releases what it carried with no draft between (`pinnedGit`). */
    files?: Files
    /** Which rows the draft's preview wrote merge into the live ones
     * (app_deploy `rows`): none, the default, keeps them on its branch. */
    rows?: Rows
    /** How long it waits its turn behind another release (versions.ts
     * `waiting`, `TURN`). */
    patience?: number
    /** A platform vocabulary repair changes live files and schema only. */
    repair?: boolean
    /** Confirm an editor save at commit and purge its pages after it. */
    purgeInBackground?: boolean
    deferred?: DeferredRelease
    copyFeedback?: import('@yaks/copy').Feedback & { visitor?: string }
    releaseEid?: string
  } = {},
): Promise<Released> => {
  if (!target && message != null) message = releaseMessage(message)
  let c = ctx.clock ?? clock()
  // A push hands over the seat it read since its last directory write
  // (git_receive.ts), so its release reads it again only after a fence.
  if (ctx.reopen && !deferred) {
    let current = await reacquire(ctx, space, app, true, !!who.administrative)
    space = current.space
    app = current.app!
    who = current.who
    store = current.store!
  }
  let taken = target || over || keep || pushed ? null : await asked
  let closedDraft = (app: App, draft: string) =>
    closedDeployDraft(
      ctx.dir,
      app,
      draft,
      deployDraftCall(space, app, {
        reload,
        base,
        confirm: confirm || undefined,
        message,
        rows: rows == 'all' ? rows : undefined,
      }),
    )
  // Releases of one app take turns: each waits for the fence before it, and
  // one that took the fence or committed between this read and the take
  // moves the row, so the take reads it again and waits behind it. The row
  // the reacquire just read is the first look: one with no fence on it is
  // taken as it stands.
  let looked = !!ctx.reopen
  let standing: App, fence: string | null
  if (deferred?.fence) {
    standing = app
    fence = deferred.fence
    if (standing.fence != fence) {
      throw refuse('conflict', 'the release hold moved; retry')
    }
  } else if (deferred && app.version) {
    // A push to a live app takes no fence: it holds no draft, plants its
    // words in a candidate store of their own, and its record moves the app
    // row only as the push read it (versions.ts `releaseRecord`), so a
    // release that went first refuses it rather than being overwritten.
    // What it saves is a directory write on the way to live (D-499).
    standing = app.fence
      ? await c.time(
        'turn',
        () => waiting(ctx.dir, space, app, who, undefined, patience),
      )
      : app
    fence = null
    if (expectedVersion != null && standing.version != expectedVersion) {
      throw refuse('stale', `v${expectedVersion} is no longer live`)
    }
  } else {for (;;) {
      standing = looked && !app.fence ? app : await c.time(
        'turn',
        () => waiting(ctx.dir, space, app, who, undefined, patience),
      )
      looked = false
      if (expectedVersion != null && standing.version != expectedVersion) {
        throw refuse('stale', `v${expectedVersion} is no longer live`)
      }
      if (base != null && base > (standing.version ?? 0)) {
        throw refuse(
          'invalid',
          `base v${base} is ahead of live v${standing.version ?? 0}`,
        )
      }
      try {
        fence = await c.time(
          'fence',
          () =>
            fenced(
              ctx.dir,
              standing,
              deferred ? null : taken,
              who,
              drew ?? fenceOf(holder),
            ),
        )
        break
      } catch (error) {
        // Another release took this one's draft (a legacy draft is the app
        // row's own `draft`), so there is nothing left to release.
        if (
          taken && error instanceof Stale && (
            error.eid == taken.eid ||
            error.eid == standing.eid && error.prop == 'draft'
          )
        ) {
          ctx.dir.reread()
          let app = await latest(ctx.dir, space, standing)
          throw await closedDraft(app, taken.eid)
        }
        if (!overtaken(error, standing)) throw error
        ctx.dir.reread()
      }
    }}
  let blobs = r2RawObjects(ctx.env.BLOBS)
  let kept = !recompile && target?.source && target.script ? target : undefined
  let release = kept?.source ?? releaseOf(space, standing)
  let reviewing = base != null && base < (standing.version ?? 0) && !confirm
  // A draft discarded just before the fence was acquired may already have a
  // tombstone, so it is read again while this release holds it, and its
  // files beside it: the fence holds edits off, so the draft read here is the
  // one this release takes. Both go beside the reacquire below, and are used
  // only once it stands.
  let was = taken
  let opening = was && openDraft(
    ctx.dir,
    standing,
    was.eid,
    () => closedDraft(standing, was.eid),
  )
  let reading = kept || target || over || pushed
    ? null
    : c.time('staged', () => drafting(blobs, ctx.dir, standing, taken))
  for (let read of [opening, reading]) read?.catch(() => {})
  // The fence is a directory commit. Acquire a new app and caller together;
  // none of the standing from before that commit authorizes the next phase.
  // A push to a live app took none, so its standing still holds.
  if (ctx.reopen && fence != null) {
    let current = await reacquire(ctx, space, app, true, !!who.administrative)
    if (current.app!.fence != fence) {
      throw refuse('conflict', 'release changed while acquiring authorization')
    }
    space = current.space
    standing = current.app!
    who = current.who
    store = current.store!
  }
  // Deploy starts purging under the release fence, when Site keeps none of
  // the app's pages, and answers once the purge has spread, or once it hears
  // the account's purge bucket holds it back: a page kept before the fence
  // lives at most SHORT whatever the deploy waits for, and the purge lands
  // behind the answer, which says so. An editor save
  // confirms the committed release and leaves its purge to run in the
  // background. The release commit itself owes no app purge (pages-graph.ts).
  // A first release also purges the space's cached 404s. Site may keep an
  // app's files whatever its worker, at the paths its release leaves the
  // files (@yaks/platform/kept `keepable`), so its worker decides nothing.
  let tags = reviewing ? [] : [
    ...keepable({ ...standing, worker: '' }) ? [appTag(standing.eid)] : [],
    ...standing.version ? [] : [spaceTag(space.eid)],
  ]
  let purging = (spread: boolean) => {
    let { whole, landed } = promptly(ctx.env.PURGER, tags, spread)
    let heard = (e: unknown) =>
      caught(e, { request: 'release purge', space: space.slug, app: app.slug })
    return { whole: whole.catch(heard), landed: landed.catch(() => true) }
  }
  let purgePages = (spread: boolean) => purging(spread).whole
  let purged = purgeInBackground ? null : purging(true)
  // A committed release clears the fence in its own record (versions.ts
  // `record`), so only a release that stopped short has one left to lift.
  let released = false
  try {
    if (opening) taken = await opening
    if (deferred && !pushed && taken?.commit != deferred.sourceCommit) {
      throw refuse('conflict', 'the pushed draft changed; retry')
    }
    // A deploy names the shas its draft holds, and a version put back that
    // kept no release names the shas its manifest does: neither reads or
    // copies a byte to make the release. Its files were read by the commit
    // the draft named before the fence; one an edit moved since is read
    // again by the commit it names now.
    // A version put back already has its index; what it no longer serves
    // of the release it replaces is kept for the pages open on that one.
    let drafted = reading && (
      taken?.commit == was?.commit ? await reading : await c.time(
        'staged',
        () => drafting(blobs, ctx.dir, standing, taken),
      )
    )
    let next = kept
      ? null
      : target
      ? await releaseFiles(ctx, target)
      : over
      ? await over(await served(blobs, standing, ctx.env))
      : pushed ?? drafted!.files
    // A draft its preview already built releases that build rather than
    // asking the compiler for the same files again. A draft nobody previewed
    // or follows has no build to look for.
    let shown = taken && (taken.previewed || (!taken.by && standing.followed))
    let carried = (files: Files) =>
      shown && drafted
        ? c.time(
          'previewed',
          () =>
            fromPreview(blobs, space, standing, taken!, drafted.files, files),
        )
        : Promise.resolve({ files, built: null })
    let start = kept
      ? null
      : target || repair || reviewing
      ? { files: next!, built: null }
      : await carried(
        await (await import('./copy-files.ts')).releaseCopy(
          ctx.env,
          space,
          standing,
          next!,
          copyFeedback,
        ),
      )
    let files = kept
      ? {
        files: r2Objects(ctx.env.BLOBS),
        manifest: () => kept.files,
        finish: async (_config?: unknown, previous?: string | null) => {
          let index = await atRelease(blobs, kept.source!)
          if (index) await checkedIndex(blobs, index)
          await departed(
            blobs,
            releasesPrefix(space, standing),
            previous,
            await assetsIn(blobs, kept.source!),
          )
          return {
            files: kept.files,
            index,
          }
        },
      }
      : staged(blobs, start!.files, release, deferred?.incoming, start!.built)
    // The fence holds both the serving pointer and the candidate's edits.
    // Inspect losses before compiling, planting a schema or deploying a worker.
    if (reviewing && base != null) {
      // What serves, as app_files compares a draft with it.
      let live = await served(blobs, standing, ctx.env)
      let candidate = files.manifest()
      if (!candidate) {
        throw new Error('release has a file without a pinned sha')
      }
      let paths = own(Object.keys(live)).sort()
      return {
        version: standing.version!,
        said: '',
        review: {
          base,
          version: standing.version!,
          removed: paths.filter((path) => !(path in candidate)),
          replaced: paths.filter((path) =>
            path in candidate && candidate[path] != live[path]
          ),
        },
      }
    }
    let out = await published(
      ctx,
      space,
      standing,
      who,
      store,
      release,
      fence,
      files,
      target,
      reload,
      preserve,
      accepted,
      recompile,
      message,
      keep,
      taken,
      rows,
      repair,
      deferred && {
        ...deferred,
        collect: (release, finish) =>
          deferred.collect(
            release,
            finish,
            () => background(purgePages(false)),
          ),
      },
      releaseEid,
    )
    released = true
    if (deferred) {
      let held = fence
      if (held) {
        deferred.cleanup(held, () => unfenced(ctx.dir, standing, held, who))
      }
    } else if (purged) {
      if (!await c.time('purge', () => purged.landed)) {
        background(purged.whole)
        return { ...out, said: out.said + clearing }
      }
    } else background(purgePages(false))
    return out
  } finally {
    if (!released && fence) await unfenced(ctx.dir, standing, fence, who)
  }
}

// What a deploy whose purge waits for the account's bucket says of it.
let clearing =
  `\nThe previous version may still be served for up to ${SHORT} seconds while caches clear.`

// The release row is also the receipt for this invocation. Its identity is
// fixed before work starts, but the row exists only if the release commits.
let deployReceipt = (call: string) => derivedEid(`app-deploy:${call}`)

// The name the fence of this invocation's release carries, so its recovery
// lifts the fence a run that died left (versions.ts `unheld`).
let deployHolder = (call: string) => derivedEid(`app-deploy-fence:${call}`)

let deployedAnswer = (
  ctx: Ctx,
  space: Space,
  app: App,
  version: number,
  draft?: string | null,
  said = '',
  serves?: string,
): Out => ({
  text:
    `deployed ${space.slug}/${app.slug} v${version}${
      draft ? ` from draft ${draft}` : ''
    }: ${url(space, app, ctx.env)}` + said,
  space,
  value: {
    deployed: true,
    version,
    ...serves && { serves },
    ...draft && { draft },
  },
})

let repairVocab = async (ctx: Ctx, args: Args): Promise<Out> => {
  if (!await admin(ctx)) throw refuse('access', 'platform admin required')
  let base = args.base
  if (!integerIn(base, SAFE_POSITIVE)) {
    throw refuse('arguments', 'base is the live version to repair')
  }
  let message = args.message === undefined
    ? undefined
    : releaseMessage(args.message, 'message')
  let source = repairManifest(text(args.repair_vocab, 'repair_vocab'))
  let { space, app, who, store } = await inApp(ctx, args, true, true)
  let raw = r2RawObjects(ctx.env.BLOBS)
  let [file] = await hashed([{
    path: 'vocab.json',
    bytes: new TextEncoder().encode(source),
  }])
  let { version, said } = await released(ctx, space, app, who, store, {
    expectedVersion: base,
    message,
    patience: TURN,
    repair: true,
    over: async (live) => {
      if (VOCABS.some((path) => path in live)) {
        throw refuse(
          'conflict',
          'the live release already has a vocabulary file',
        )
      }
      let full = await fullAt(ctx.env, space, [file])
      if (full) throw refuse('space_full', full)
      await raw.put(addressed(file.sha), file.bytes)
      return { ...live, [file.path]: file.sha }
    },
  })
  return {
    text: `repaired ${space.slug}/${app.slug} v${version}${said}`,
    space,
    value: { deployed: true, version },
  }
}

declare let HTMLRewriter: { new (): LinkRewriter }

let cleanLinks = async (ctx: Ctx, args: Args): Promise<Out> => {
  if (!await admin(ctx)) throw refuse('access', 'platform admin required')
  let { space, app, who, store } = await inApp(ctx, args, true, true)
  let base = app.version ?? 0
  let raw = r2RawObjects(ctx.env.BLOBS)
  let live = await served(raw, app, ctx.env)
  let paths = own(Object.keys(live))
  let read = async (path: string) =>
    live[path] ? await raw.read(addressed(live[path])) : null
  let { config } = await configured(read)
  let mount = url(space, app, ctx.env)
  let slug = `${app.slug}/`
  let hosts = paths.some((p) => /\.html$/i.test(p))
    ? await ctx.dir.hosts(space)
    : []
  let mounts = [
    mount,
    ...app.home ? [mount + slug] : [],
    ...hosts.flatMap((host) =>
      host.trashed || host.to
        ? []
        : host.serves == app.eid
        ? [`https://${host.name}/`]
        : host.serves == space.eid
        ? [`https://${host.name}/${app.home ? '' : slug}`]
        : []
    ),
  ]
  let { changes, skipped } = await pageLinks(
    paths,
    config,
    mounts,
    !!app.rooted,
    async (path) => {
      let bytes = await read(path)
      return bytes && decoded(bytes)
    },
    () => new HTMLRewriter(),
    decodeHTML,
  )
  let files = changes.map(({ path, count }) => ({ path, count }))
  let target = `${space.slug}/${app.slug}`
  if (!files.length || args.clean_page_links == 'report') {
    return {
      text: `${target} v${base}: ${files.length} files with legacy page links`,
      space,
      value: { deployed: false, version: base, files, skipped },
    }
  }
  if (args.base != base) {
    throw refuse('stale', `v${args.base} is no longer live`)
  }
  let writes = await hashed(changes.map(({ path, content }) => ({
    path,
    bytes: new TextEncoder().encode(content),
  })))
  let { version, said } = await released(ctx, space, app, who, store, {
    expectedVersion: base,
    message: 'Use extensionless links to app pages',
    patience: TURN,
    repair: true,
    over: async (current) => {
      if (writes.some(({ path }) => current[path] != live[path])) {
        throw refuse('stale', 'the live files changed; read the report again')
      }
      let full = await fullAt(ctx.env, space, writes)
      if (full) throw refuse('space_full', full)
      await Promise.all(
        writes.map(({ sha, bytes }) => raw.put(addressed(sha), bytes)),
      )
      return {
        ...current,
        ...Object.fromEntries(writes.map(({ path, sha }) => [path, sha])),
      }
    },
  })
  return {
    text: `updated ${target} v${version}${said}`,
    space,
    value: { deployed: true, version, files, skipped },
  }
}

/** Make an app's live version again as itself, its pages and worker compiled
 * by the toolkit that serves it now, where the toolkit it was compiled with
 * has moved on (toolkit.ts): how a fix in a shared package reaches an app
 * that has not deployed since. Its files and its draft are as they were.
 *
 * It takes the fence `take`, and `left` is the one its last run took (both
 * remake.ts `remade`'s). That run died holding it, so it is lifted here
 * rather than waited out, and the person's edits it held go on. */
export let recompileRelease = async (
  ctx: Ctx,
  space: Space,
  app: App,
  { left, take, behind }: {
    left?: string | null
    take?: string
    /** only when its toolkit moved on: a remake's (remake.ts) */
    behind?: boolean
  } = {},
) => {
  let current = await ctx.dir.app(space, app.slug)
  if (!current || current.eid != app.eid || current.source != app.source) {
    return
  }
  let who: Who = { person: null, role: 'owner', administrative: true }
  if (left && current.fence == left) {
    await unfenced(ctx.dir, current, left, who)
  }
  // A remake's page was served by a kernel whose toolkit had moved on; the
  // directory whose alarm runs this can still be on the deploy before,
  // with that deploy's catalog. A remake there compiled the old source again
  // and recorded it, so every later page asked again (T-2720). It waits for a
  // page served once the toolkit here is the new one.
  if (behind) {
    let { stale } = await import('./toolkit.ts')
    if (!await stale(ctx.env, current.source!)) return
  }
  let live = current.version
    ? await ctx.dir.deployAt(current, current.version)
    : undefined
  if (!live) {
    throw new Error(
      `${space.slug}/${app.slug} serves version ${current.version}, which ` +
        'has no retained release to make again',
    )
  }
  await released(
    ctx,
    space,
    current,
    who,
    appStore(ctx.env.STORE, space, current, ctx.env),
    {
      target: live,
      expectedVersion: live.version,
      recompile: true,
      fence: take,
    },
  )
}

// Select the publication, rather than whatever its publisher currently serves.
// Older versions without a release source still have their pinned file bytes.
// The release an install copies: the published one, or, for an app of the
// demo space, an earlier one asked for. Elsewhere a release before
// publishing was never offered, so only the published one is.
let installing = (
  offer: { space: Space; app: App },
  asked: unknown,
) => {
  let published = offer.app.published!.version
  if (asked == null) return published
  let version = Number(asked)
  if (offer.space.slug != DEMO) {
    throw refuse(
      'arguments',
      'version is only for the apps of the demo space; an install takes ' +
        'the published release',
    )
  }
  if (!Number.isInteger(version) || version < 1 || version > published) {
    throw refuse(
      'arguments',
      `version is a release from v1 to the published v${published}`,
    )
  }
  return version
}

// One of a publisher's releases (`theirs`, directory.ts `deploys`), by its
// version.
let releaseAt = <V extends Version>(theirs: V[], number: number) => {
  let version = theirs.find((v) => v.version == number)
  if (!version) {
    throw refuse(
      'missing',
      `published version ${number} has no retained release`,
    )
  }
  return version
}

let versionSource = (ctx: Ctx, version: Version) =>
  version.tree ? atTree(ctx.env, version.tree) : Promise.resolve(version.files)

// Several versions' files by eid, their Git trees walked together so the
// directories and files they share are read once.
let versionSources = async (ctx: Ctx, of: Version[]) => {
  let trees = await atTrees(ctx.env, of.flatMap((v) => v.tree ? [v.tree] : []))
  return new Map(of.map((v) => [v.eid, v.tree ? trees.get(v.tree)! : v.files]))
}

// What each version changed over the one it went out over (null for none),
// as one clause. Where both are Git trees, the trees are compared, reading
// only the directories that differ: listing every file of each version read
// every directory of twenty trees (T-5277). A version kept as a manifest
// compares files.
let versionChanges = async (ctx: Ctx, pairs: [Version | null, Version][]) => {
  let treed = ([a, b]: [Version | null, Version]) =>
    !!b.tree && (!a || !!a.tree)
  let [diffs, files] = await Promise.all([
    changesAt(
      ctx.env,
      pairs.filter(treed).map(([a, b]) => [a?.tree ?? null, b.tree!]),
    ),
    versionSources(
      ctx,
      pairs.filter((p) => !treed(p)).flatMap(([a, b]) => a ? [a, b] : [b]),
    ),
  ])
  let n = 0
  return pairs.map(([a, b]) =>
    treed([a, b])
      ? saidChanged(diffs[n++], !a)
      : whatChanged(a ? files.get(a.eid)! : null, files.get(b.eid)!)
  )
}

let releaseFiles = async (ctx: Ctx, version: Version): Promise<Files> => {
  if (!version.tree) return version.files
  let [source, built] = await Promise.all([
    versionSource(ctx, version),
    version.source ? filesAt(r2RawObjects(ctx.env.BLOBS), version.source) : {},
  ])
  return withBuild(source, built)
}

let copyMessage = async (
  ctx: Ctx,
  app: App,
  all: Version[],
  was: number,
  to: number,
  message: unknown,
) => {
  if (message != null) return releaseMessage(message)
  let releases = all.filter((v) => v.version > was && v.version <= to)
  if (releases.some((v) => !v.message?.trim())) {
    await importReleases(ctx.env, gitDirectory(meta(ctx.env)), app.eid)
    ctx.dir.reread()
    releases = await ctx.dir.deploys(app, to)
  }
  let note = crossed(releases, was, to)
  return note.trim() ? note : undefined
}

// The files a copy of a release takes.
let offered = async (ctx: Ctx, version: Version) =>
  taken(
    version.tree
      ? await releaseFiles(ctx, version)
      : version.source
      ? await filesAt(r2RawObjects(ctx.env.BLOBS), version.source)
      : version.files,
  )

// Whether `space` vets each of a publisher's releases (`theirs`) to run out
// of the sandbox (@yaks/platform/installs `vetted`, T-1857): the space's
// members and who made each release, read once.
let vetting = async (
  ctx: Ctx,
  space: Space,
  from: { space: Space },
  theirs: Version[],
) => {
  let kin = from.space.eid == space.eid || await ours(ctx.dir, from.space)
  let [members, persons] = kin
    ? [new Set<string>(), new Map<string, string>()]
    : await Promise.all([
      ctx.dir.members(space).then((m) => new Set(m)),
      ctx.dir.authors(theirs.flatMap((v) => v.by ?? [])),
    ])
  return (v: Version) =>
    vetted(
      { reviewed: v.reviewed, author: v.by ? persons.get(v.by) : null },
      { kin, members },
    )
}

// The space's owners hear in their Updates that v`to` of `named` waits for
// review before their unsandboxed copy takes it (T-1899), once per held
// version: the notice's id names the copy and the version, so a later check
// tells nobody again.
let heldBack = async (
  ctx: Ctx,
  space: Space,
  app: App,
  named: string,
  to: number,
  at: number,
) => {
  let { tell } = await import('./operator-updates.ts')
  for (let owner of await ctx.dir.owners(space)) {
    await tell(ctx.env, space, {
      to: owner,
      about: app.eid,
      subject: `${app.title || app.slug}: v${to} waits for review`,
      words: `A newer version of ${named}, v${to}, is waiting for review: ` +
        `${UNVETTED(space)}. ${app.title || app.slug} stays at v${at} and ` +
        'runs like your own apps until then. To take it now, put the app in ' +
        'the sandbox (app_set sandboxed: true) and update it; that is your ' +
        'choice.',
      id: `held|${app.eid}|${to}|${owner}`,
    })
  }
}

// What an install or an update says of a copy of a release nobody vetted.
let UNVETTED = (space: Space) =>
  `yaks.app has not reviewed its code and nobody in ${space.slug} made it`

// A publication's source and completed build travel together, named by their
// shas, so an install copies no bytes. The copy earns its own history, and its
// uploaded blobs and store data stay its own. It lands in a draft of its own,
// which the release after it takes, so a draft the installer holds is
// neither released with it nor written over.
let copied = async (
  ctx: Ctx,
  from: Files,
  onto: { space: Space; app: App },
  who: Who,
  manifest: Change | null,
) => {
  let out = await modifying(
    r2RawObjects(ctx.env.BLOBS),
    ctx.dir,
    onto.space,
    onto.app,
    who,
    (draft) => {
      let { changes, wrote, gone } = copying(from, draft.files)
      if (manifest) changes.push(manifest)
      return Promise.resolve({ changes, value: { wrote, gone } })
    },
    watching(ctx.env, onto.space, onto.app, who.person),
    anew(NEW, ctx.call),
  )
  return {
    ...out.value,
    draft: out.drafts.find((d) => d.eid == out.draft) ?? null,
  }
}

let answer = (
  store: Door,
  path: string,
  init?: RequestInit | Request,
  headers?: Record<string, string>,
) =>
  store.consume(
    path,
    async (r) => {
      // A store refuses in JSON, and the caller hears its sentence.
      if (!r.ok) throw rejected(r.status, await sentence(r))
      return await r.text()
    },
    init,
    headers,
  )

// A file's key: its source prefix, then its app-relative path.
let fileKey = (space: Space, app: App, path: string) =>
  `${prefixOf(space, app)}/${path.replace(/^\/+/, '')}`

// ---- addresses left behind (T-34658, T-34659) -------------------------------
//
// An app and a space keep the same address history and change it in the same
// two ways, so the words and the arithmetic are here once rather than twice in
// two tools that would drift.

// Who may join an app through its own rows (join.ts), as app_set takes it.
let JOIN = {
  ...joinSchema,
  description:
    'Who may join this app without an invitation. Uses the join shape in ' +
    "the Sharing guide. An installed copy uses its space owner's policy. " +
    'Set {} to clear the join policy. Only an owner may set it.',
}

// The `join` app_set was given, checked against the words the app declares,
// or null for {}: what the row's component becomes.
let joining = async (
  ctx: Ctx,
  space: Space,
  app: App,
  given: unknown,
): Promise<Join | null> => {
  if (given && typeof given == 'object' && !Object.keys(given).length) {
    return null
  }
  let defs = (await declarationOf(ctx.env, space, app)).vocab.$defs
  let wrong = joinErrors(given, defs)
  if (wrong.length) throw refuse('arguments', `join: ${wrong.join('; ')}`)
  return given as Join
}

let FORGET = str(
  'a previous slug (not a URL) this has moved away from, to stop redirects ' +
    'and let it be taken again; never the current slug. Forgetting is final',
)

/** Whether an address is one this row has actually left. A refusal rather than
 * a shrug, because forgetting an address is the one thing here that breaks a
 * link somebody holds, and doing it to the wrong name is not a thing to guess
 * at. */
let forgotten = (live: string, had: string[], drop: string) => {
  if (drop == live) {
    throw refuse(
      'conflict',
      `${drop} is where it IS — move it first, and the address it leaves is ` +
        'the one there is to forget',
    )
  }
  if (!had.includes(drop)) {
    throw refuse(
      'missing',
      `${live} does not answer at ${drop}${
        had.length ? ` — it answers at ${had.join(', ')}` : ' any more'
      }`,
    )
  }
}

/** What forgetting an address costs, said in what stops working. The whole
 * answer a person needs: the links are the thing they cannot get back. */
let lost = (address: string) =>
  `${address} stops redirecting and is free for anyone to take, so a link ` +
  'or a letter still aimed there now finds nothing'

// The first numbered address beside `slug` that no app answers at, live or
// by redirect: the one to build at instead.
let vacancy = (ctx: Ctx, space: Space, slug: string) =>
  landing(slug, slug, async (at) => {
    if (RESERVED.has(at)) return false
    let [held, left] = await Promise.all([
      ctx.dir.app(space, at),
      ctx.dir.former(space, at),
    ])
    return (!held || !!held.trashed) && !left
  })

// What a caller asking for an address an app holds is answered: that app,
// and where to build instead. Nothing was made, and the app stays.
let occupied = (ctx: Ctx, space: Space, app: App, free: string) =>
  `app ${app.slug} exists in ${space.slug}: ${app.title} (${app.eid}), ` +
  `${url(space, app, ctx.env)}. Nothing was made or changed. Build at ` +
  `${free}, which is free; an app is never deleted, moved or replaced to ` +
  `take its slug. To change ${app.slug}, ` +
  (app.installed
    ? `use app_update(app: '${app.slug}') to take its publisher's release, `
    : '') +
  `write files with app_files and release them with app_deploy(app: '${app.slug}').`

let occupiedAt = async (ctx: Ctx, space: Space, app: App, slug: string) =>
  refuse('conflict', occupied(ctx, space, app, await vacancy(ctx, space, slug)))

// Taking an address supersedes redirects and any legacy trash reservation.
// `apps`, where the caller has already read the space's, answers who holds
// the address without asking the directory again.
let taking = async (
  ctx: Ctx,
  space: Space,
  slug: string,
  who: Who,
  by?: string,
  apps?: App[],
) => {
  let taken = apps
    ? apps.find((a) => a.slug == slug) ?? null
    : await ctx.dir.app(space, slug)
  if (taken && taken.eid != by) {
    if (!taken.trashed) {
      throw await occupiedAt(ctx, space, taken, slug)
    }
    await trash(ctx.env, ctx.dir, space, taken, who)
  }
  return ctx.dir.claimApp(space, slug, by, apps)
}

/**
 * An app's row as it is born, at both doors that make one — app_new and
 * app_install. The eid is minted here rather than by a `$alias` the store
 * resolves, because the handle everything the platform keeps for this app is
 * named by is made out of it (directory.ts `handle`) and there is no second
 * moment to write it in. `former` opens at the slug it is born at: the first
 * line of an address history, which is all that word is now (T-34657). An app
 * installed over a visit (@yaks/platform/visits) takes that visit's store and
 * uploads, so nothing moves.
 */
// Born in a space the box was given a site's address for, an app is that
// site's preview (newcomer.ts `previewing`): private, whatever was asked.
let born = (
  space: Space,
  slug: string,
  o: {
    title: string
    access: Access
    kept?: Pick<Visit, 'store' | 'blobs'> | null
    previews?: Preview | null
  },
): Bundle => {
  let eid = crypto.randomUUID()
  let files = rootedPrefix(space, { eid })
  return {
    entity: { eid },
    doc: { title: o.title },
    app: {
      slug,
      space: space.eid,
      version: 0,
      // No release has built it a worker, so no view asks the dispatch
      // namespace for one (dispatch.ts `called`).
      worker: '',
      access: o.previews ? 'private' : o.access,
      store: o.kept?.store ?? handle(space, slug, eid),
      files,
      blobs: o.kept?.blobs ?? blobPrefix(space, { slug, files }),
    },
    former: { slug },
  }
}

/**
 * Start the object a born row names while the birth reads and writes the
 * directory (T-143307): a write sent the moment app_new answered waited on it,
 * since the store app_new asks for behind its answer was still starting. A
 * birth refused after it leaves nothing.
 */
let warmed = (env: Env, row: Bundle) =>
  start(env, (row.app as { store: string }).store)

/**
 * The manifest an app declares, as the bytes it is stored in, whichever
 * format it was written in: the `.yml` first — YAML is the warm path
 * (M-34605), and every parser here reads it through the same door as the
 * JSON (@yaks/yaml `read`) — then the `.json`, which every app that already
 * has one keeps. `file` is what a refusal calls it, and `source` is null where
 * the app declares no words, which is most apps. Beside them `pkg`, the
 * package.json whose `"platform"` dependencies lend the store their words
 * (vocab.ts `stated`). All are read at once, since each is a round trip to the
 * bucket.
 */
let declaring = async (
  blobs: Objects,
  space: Space,
  app: App,
): Promise<{ file: string; source: string | null; pkg: string | null }> => {
  let files = [...VOCABS, 'package.json']
  let read = await Promise.all(
    files.map((file) => blobs.read(fileKey(space, app, file))),
  )
  let at = read.slice(0, 2).findIndex(Boolean)
  let pkg = read[2] ? decoded(read[2]) : null
  return at < 0
    ? { file: 'vocab.json', source: null, pkg }
    : { file: files[at], source: decoded(read[at]!), pkg }
}

// The installable manifest. Joining is configured by the destination owner.
let offeredWords = async (raw: Objects, files: Files) => {
  let file = VOCABS.find((path) => path in files)
  let bytes = file ? await raw.read(addressed(files[file])) : null
  if (file && !bytes) throw refuse('missing', `no blob for ${files[file]}`)
  if (!file || !bytes) return { file: 'vocab.json', source: null, change: null }
  let text = decoded(bytes)
  let source = withoutJoin(text, file)
  if (source === text) return { file, source, change: null }
  let clean = new TextEncoder().encode(source)
  return {
    file,
    source,
    change: { path: file, bytes: clean, sha: await digest(source) },
  }
}

// A file named as a picture is one, refused at the write with what is wrong
// and what to send instead, whichever door brought it (@yaks/blob `broken`). A
// chat model asked for a PNG transcribes one it cannot checksum, and kept as it
// came, that file served as the app's icon and drew nothing (T-123684).
let pictured = async (files: { path: string; bytes: Uint8Array }[]) => {
  for (let f of files) {
    let path = f.path.replace(/^\/+/, '')
    let why = await broken(f.bytes, mimeOf(path))
    if (why) {
      throw refuse(
        'arguments',
        `${path} does not decode: ${why}. ${instead(path)}`,
      )
    }
  }
}

// An icon.svg is drawn at the write too, since the app's icon is drawn from it
// (raster.ts), and one that cannot be is refused now rather than drawing
// nothing later. Its bytes are the write's own, or else the ones pinned at its
// sha by a write that learned where a file lands only after the bytes had gone
// (a drop takes a zip's shared folder off once the zip is read).
let iconed = async (env: Env, app: App, sent: Change[]) => {
  for (let f of sent) {
    if (f.path != ICON_SVG || !f.sha) continue
    let bytes = f.bytes ?? await r2RawObjects(env.BLOBS).get(addressed(f.sha))
    let drawing = await drawn(env, decoded(bytes), app.slug)
    if (typeof drawing == 'string') {
      throw refuse(
        'arguments',
        `${f.path} cannot be drawn as the app's icon: ${drawing}`,
      )
    }
  }
}

// What to send in place of a picture that does not decode.
let instead = (path: string) =>
  path == 'icon.png'
    ? `Write the icon as ${ICON_SVG} instead. Send its markup as content ` +
      'and the platform will draw each install size.'
    : mimeOf(path) == 'image/svg+xml'
    ? "Send the SVG's markup as content"
    : "Send the picture's own bytes (op: 'fetch' from its https URL, or " +
      'sandbox_ship from the sandbox), or draw it as an SVG sent as content'

/**
 * Bytes into the next release's private draft —
 * the write half of app_files, with no tool call in it, because bytes arrive
 * by other doors too: a zip somebody dropped on their space's page carries
 * pictures (drop.ts, T-34230), and `sandbox_ship` carries what a compiler
 * made (T-34264). Neither is `content: string` — a `.wasm` would not survive
 * a decode — which is why this takes bytes. Answers their app-relative paths,
 * and which of them the draft already held as sent (written.ts `modifying`),
 * so a write sent again after it was cut off says what had landed.
 *
 * Each file costs one put, at its content address, and the files go out at
 * once (T-34986); the draft records them in one directory write after (T-124791).
 * `files` is the wall clock of both.
 */
export let wroteAt = async (
  env: Env,
  space: Space,
  app: App,
  who: Who,
  files: { path: string; bytes: Uint8Array }[],
  c: Clock = clock(),
  draft?: DraftTarget,
  replace?: string,
) => {
  await c.time('pictures', () => pictured(files))
  return await wrotePinned(
    env,
    space,
    app,
    who,
    await hashed(files),
    c,
    draft,
    replace,
  )
}

/**
 * Files named by their sha into the next release's private draft, each
 * carrying its bytes for the draft to put (`wroteAt`, once it has hashed them)
 * or already pinned (`pinning`). What turns on where a file lands is checked
 * here, by the path it lands at: the app's notes, the one file with a ceiling
 * of its own (standing.ts), handed whole to any agent that can reach the app,
 * so refused over the cap at the write rather than truncated at the read; and
 * an icon.svg, drawn. Then the space's room, then the draft: the one
 * `draft` names, else the writer's own (written.ts `modifying`).
 */
export let wrotePinned = async (
  env: Env,
  space: Space,
  app: App,
  who: Who,
  sent: Change[],
  c: Clock = clock(),
  draft?: DraftTarget,
  replace?: string,
) => {
  await admitted(env, space, app, sent, c)
  let landing = await c.time(
    'files',
    () => drafted(env, space, app, who, sent, draft, replace),
  )
  return { ...landing, paths: sent.map((f) => f.path) }
}

// What turns on where files land, checked before any of them is written
// (`wrotePinned`).
let admitted = async (
  env: Env,
  space: Space,
  app: App,
  sent: Change[],
  c: Clock,
) => {
  for (let f of sent) {
    let no = tooLong(f.path, f.size ?? 0)
    if (no) throw refuse('limit', no)
  }
  await c.time('icon', () => iconed(env, app, sent))
  let stopped = await c.time('quota', () => fullAt(env, space, sent))
  if (stopped) throw refuse('limit', stopped)
}

/** A Git snapshot made ready to release with no draft between (a space
 * push, git_receive.ts): each file the release it follows (`live`) lacks is
 * checked as any write is and put at its content address. The answer is the
 * files the release serves, the snapshot with that release's build, and
 * `kept`, the puts, which the release's record waits for and nothing before
 * it does: a release reads the bytes a push carried from its hand. */
export let pinnedGit = async (
  ctx: Ctx,
  space: Space,
  app: App,
  files: Files,
  live: Files,
  read: NonNullable<import('@yaks/blob').Blobs['get']>,
): Promise<{ files: Files; kept: Promise<unknown> }> => {
  let c = ctx.clock ?? clock()
  let fresh = new Map(
    Object.entries(files).filter(([path, sha]) => live[path] != sha),
  )
  let bytes = new Map<string, Uint8Array>()
  await lanes(LANES)([...new Set(fresh.values())], async (sha) => {
    let body = await read(sha)
    if (!body) throw new Error(`git: no bytes stored under ${sha}`)
    bytes.set(sha, body)
  })
  let changes = [...fresh].map(([path, sha]) => ({
    path,
    sha,
    bytes: bytes.get(sha)!,
    size: bytes.get(sha)!.length,
  }))
  await pictured(changes)
  let gone = own(Object.keys(live)).filter((path) =>
    !Object.hasOwn(files, path)
  )
    .map((path) => ({ path }))
  await admitted(ctx.env, space, app, [...changes, ...gone], c)
  let raw = r2RawObjects(ctx.env.BLOBS)
  let kept = c.time(
    'kept',
    () =>
      lanes(LANES)([...bytes], ([sha, body]) => raw.put(addressed(sha), body)),
  )
  kept.catch(() => {})
  return { files: withBuild(files, live), kept }
}

/** Stage a Git snapshot through the same write admission and draft transaction
 * as app_files. The incoming commit and its ref move with the draft. */
export let wroteGitDraft = async (
  ctx: Ctx,
  space: Space,
  app: App,
  who: Who,
  files: Files,
  read: NonNullable<import('@yaks/blob').Blobs['get']>,
  git: import('./written.ts').GitEdit,
  target: DraftTarget,
) => {
  let raw = r2RawObjects(ctx.env.BLOBS)
  let c = ctx.clock ?? clock()
  let get = new Map<string, Promise<Uint8Array | undefined>>()
  return await modifying(
    raw,
    ctx.dir,
    space,
    app,
    who,
    async (draft, standing) => {
      if (standing.version != app.version) {
        throw refuse('stale', 'the live app changed; pull before pushing again')
      }
      let changes = await Promise.all(
        Object.entries(files)
          .filter(([path, sha]) => draft.files[path] != sha)
          .map(async ([path, sha]) => {
            let bytes = get.get(sha) ?? Promise.resolve(read(sha))
            get.set(sha, bytes)
            let body = await bytes
            if (!body) throw new Error(`git: no bytes stored under ${sha}`)
            return { path, sha, bytes: body, size: body.length }
          }),
      )
      await pictured(changes)
      let gone = own(Object.keys(draft.files))
        .filter((path) => !Object.hasOwn(files, path)).map((path) => ({ path }))
      let sent = [...changes, ...gone]
      await admitted(ctx.env, space, app, sent, c)
      return { changes: sent, value: null }
    },
    watching(ctx.env, space, app, ctx.person),
    target,
    undefined,
    git,
  )
}

/**
 * Several drafts of an app from one write (app_files `drafts`): each holds
 * what the call's own draft held, then `shared`, then its entry's own files
 * (written.ts `fanned`). Every file is checked once, as any write checks it.
 * The later drafts are written first and the call's own last, so a call sent
 * again after it was cut off, its own draft holding the first entry already,
 * finds every later one open and gives it nothing of that entry. Bytes are put
 * by the first draft that names them, and the rest name their sha. Answers
 * the drafts in entry order, none where an entry changed nothing.
 */
export let fannedAt = async (
  env: Env,
  dir: Directory,
  space: Space,
  app: App,
  who: Who,
  shared: { path: string; bytes: Uint8Array }[],
  own: { path: string; bytes: Uint8Array }[][],
  c: Clock,
  asked: DraftTarget,
  call?: string,
) => {
  await c.time('pictures', () => pictured([...shared, ...own.flat()]))
  let [sent, ...each] = await Promise.all([shared, ...own].map(hashed))
  await admitted(env, space, app, [...sent, ...each.flat()], c)
  let { from, into, fresh } = await fanned(
    dir,
    app,
    await draftsOf(dir, app),
    who,
    asked,
    own.length,
    call,
  )
  let carry = replayed(from ? await dir.written(app, from.eid) : [])
  let put = new Set<string>()
  let once = (changes: Change[]) =>
    changes.map(({ bytes, ...ch }) => {
      if (!bytes || !ch.sha || put.has(ch.sha)) return ch
      put.add(ch.sha)
      return { ...ch, bytes }
    })
  let drafts: (string | null)[] = []
  for (let i of [...into.keys()].slice(1).concat(0)) {
    let changes = once([...fresh[i] ? carry : [], ...sent, ...each[i]])
    drafts[i] = (await c.time(
      'files',
      () => drafted(env, space, app, who, changes, into[i]),
    )).draft
  }
  return { sent, each, drafts }
}

/**
 * A stream's files pinned as they arrive (drop.ts): `pin` checks a file as
 * any write does, names it by its sha and puts it at its content address,
 * then answers once no more than `held` bytes wait on their puts, so however
 * long the stream, its files hold that much and the one in hand. A file is
 * held whole only up to {@link PIECE} bytes, so small files go up several at
 * once; a larger one streams to its address alone (`stored`), and is not read
 * whole to check that it decodes. `pinned` answers each file as a write
 * records it, bytes let go, once the last put is done, and `wrotePinned`
 * records them. A put that failed fails whichever of the two comes next.
 */
export let pinning = (
  blobs: Objects,
  held: number,
  reuse = false,
) => {
  let sent: Change[] = []
  let flying = new Set<Promise<void>>()
  let waiting = 0
  let failed: { error: unknown } | null = null
  let fail = () => {
    if (failed) throw failed.error
  }
  return {
    pin: async (file: { path: string; bytes: Put }) => {
      fail()
      let bytes = reuse && file.bytes instanceof Uint8Array
        ? file.bytes
        : await heldUpTo(file.bytes, PIECE)
      if (!(bytes instanceof Uint8Array)) {
        await Promise.all(flying)
        let { sha, size } = await streamedTo(prefixed(blobs, SHA), bytes)
        let f = { path: file.path.replace(/^\/+/, ''), sha, size }
        sent.push(f)
        fail()
        return f
      }
      await pictured([{ path: file.path, bytes }])
      let [{ path, sha, size }] = await hashed([{ path: file.path, bytes }])
      let f = { path, sha, size }
      sent.push(f)
      waiting += f.size
      let key = addressed(f.sha)
      let put: Promise<void> = (async () => {
        if (!reuse || !await blobs.has(key)) await blobs.put(key, bytes)
      })()
        .catch((error) => void (failed ??= { error }))
        .finally(() => {
          waiting -= f.size
          flying.delete(put)
        })
      flying.add(put)
      while (waiting > held) await Promise.race(flying)
      fail()
      return f
    },
    pinned: async () => {
      await Promise.all(flying)
      fail()
      return sent
    },
  }
}

// Above the former SDK whole-file ceiling, ship puts data in the app's store.
let SHIP_DRAFT_LIMIT = 32 * 1024 * 1024

let shipBlob = async (
  ctx: Ctx,
  { space, app, who, store }: Awaited<ReturnType<typeof inApp>>,
) => {
  let denied = await belowFloor(ctx.env, space, app, who)
  if (denied) throw refuse('access', denied.message)
  let graph = metaOf(store, await byCaller(ctx, who))
  return async (bytes: Put, path: string) => {
    try {
      let file = await uploaded(ctx.env, space, app, graph, bytes, {
        mime: mimeOf(path),
        name: path.split('/').at(-1)!,
      })
      return {
        url: `${url(space, app, ctx.env)}api/blob/${file.path}`,
        eid: file.sha,
        bytes: file.bytes,
      }
    } catch (e) {
      if (e instanceof Untaken) throw refuse(e.code, `${path}: ${e.message}`)
      let status = (e as { status?: number })?.status
      if (status && status < 500 && !(e instanceof CallError)) {
        throw rejected(status, (e as Error).message)
      }
      throw e
    }
  }
}

/** Files named by their sha, as a write records them. */
export let hashed = (files: { path: string; bytes: Uint8Array }[]) =>
  Promise.all(files.map(async (f) => ({
    path: f.path.replace(/^\/+/, ''),
    bytes: f.bytes,
    sha: await digest(new Uint8Array(f.bytes)),
    size: f.bytes.byteLength,
  })))

/** Why the space has no room for what a write sends, or '' when it has. */
export let fullAt = (env: Env, space: Space, sent: Change[]) =>
  fullFiles(
    env,
    space,
    sent.flatMap((f) =>
      f.sha && f.size ? [{ key: addressed(f.sha), bytes: f.size }] : []
    ),
  )

export let wrote = async (...args: Parameters<typeof wroteAt>) =>
  (await wroteAt(...args)).paths

/**
 * Changes into an app's draft (written.ts `modifying`), with the wrangler
 * config the app serves by once they have landed, worked out beside them so
 * it adds no wait. Answers which paths the draft already held as sent, the
 * draft they landed in and the app's open drafts. With `replace`, all other
 * files under that folder are deleted in the same write.
 */
export let drafted = async (
  env: Env,
  space: Space,
  app: App,
  who: Who,
  changes: Change[],
  asked?: DraftTarget,
  replace?: string,
) => {
  let raw = r2RawObjects(env.BLOBS)
  let config: Promise<Config> = Promise.resolve({})
  let keep = replace ? new Set(changes.map((c) => c.path)) : null
  let { already, draft, drafts, value: gone } = await modifying(
    raw,
    directory(bound(env.DIRECTORY, dirPart.fetch, env), { git: env }),
    space,
    app,
    who,
    (draft) => {
      let gone = keep
        ? own(Object.keys(draft.files)).filter((path) =>
          path.startsWith(`${replace}/`) && !keep.has(path)
        )
        : []
      let next = gone.length
        ? [...changes, ...gone.map((path) => ({ path }))]
        : changes
      config = configAfter(raw, next, draft)
      config.catch(() => {})
      return Promise.resolve({ changes: next, value: gone })
    },
    watching(env, space, app, who.person),
    asked,
  )
  if (!who.administrative) scheduleUse(env, app.eid)
  return { config: await config, already, draft, drafts, gone }
}

/**
 * The wrangler config an app serves by once `changes` have landed: bytes the
 * call sent, else what the draft holds after it. The draft names its files,
 * so an app with no wrangler file costs no read at all.
 */
let configAfter = async (raw: Objects, changes: Change[], draft: Draft) => {
  let sent = new Map(changes.map((c) => [c.path, c.bytes]))
  let files = applied(draft.files, changes)
  let view = viewOf(raw, draft.root, files)
  return (await configured((p) =>
    sent.get(p)
      ? Promise.resolve(sent.get(p) as Uint8Array<ArrayBuffer>)
      : p in files
      ? view.read(`${draft.root}/${p}`)
      : Promise.resolve(null)
  )).config
}

/**
 * How big the bytes a path's history names are, as a history says it
 * ("4213 B, "): what the write that left them recorded, and where none did,
 * the bucket's word for one asked to `look`, else nothing.
 */
let sizes =
  (blobs: Objects, rows: Written[]) => async (sha: string, look = false) => {
    let n = rows.find((w) => w.sha == sha && w.size != null)?.size ??
      (look ? (await blobs.open(addressed(sha)))?.size : null)
    return n == null ? '' : `${size(n)}, `
  }

/**
 * What a write says about the bytes it stored: how many there are, their
 * sha256, for a `.json` file whether they parse, and for an icon.svg what it
 * becomes.
 *
 * A model writes a file by transcribing it, and a long one comes out with a
 * bracket run miscounted. Answering the measurement in the same call that
 * made the file means the mistake is caught where it was made, instead of
 * once the app is served broken (T-34337). The sha is what a second write
 * is compared against, and the byte count is what a hand-counted file is.
 */
export let stored = (
  path: string,
  bytes: Uint8Array | number,
  sha: string,
) =>
  `${
    typeof bytes == 'number' ? bytes : bytes.byteLength
  } bytes, sha256 ${sha}` +
  (/\.(json|yml)$/.test(path) && typeof bytes != 'number'
    ? `, ${parses(path, bytes)}`
    : '') +
  (path == ICON_SVG ? ', rendered by the platform at each install size' : '')

/**
 * Where a file answers once a write has landed, in a sentence: its address,
 * or that it is source only, when the app's wrangler `config` serves a folder
 * (files.ts `servedAt`).
 */
let placing = (ctx: Ctx, space: Space, app: App, config: Config) =>
  whereIn(url(space, app, ctx.env), config)

// A declaration file's verdict, in its own language: a `.json` through
// JSON.parse, whose error carries the position — "at position 45971" names the
// bracket, and nothing else in the answer could — and a `.yml` through the
// YAML door, whose error names the line.
export let parses = (path: string, bytes: Uint8Array) => {
  let text = decoded(bytes)
  let json = path.endsWith('.json')
  try {
    if (json) JSON.parse(text)
    else read(text, path)
    return 'parsed'
  } catch (e) {
    return `NOT valid ${json ? 'JSON' : 'YAML'} — ${(e as Error).message}`
  }
}

// The names a caller that meant `find` or `replace` sends them under: another
// editor's words for the same two strings.
let EDITISH: Record<string, 'find' | 'replace'> = {
  old_string: 'find',
  old_str: 'find',
  old: 'find',
  search: 'find',
  new_string: 'replace',
  new_str: 'replace',
  new: 'replace',
  replacement: 'replace',
  with: 'replace',
}

/**
 * A patch's edits, from either form of the call: `edits: [{path, find,
 * replace}]`, or the lone `path`, `find` and `replace` it has always taken.
 * Empty is a legal replacement — it is how a line is removed — so `replace`
 * asks for a string rather than for something.
 */
export let edits = (args: Record<string, unknown>): Edit[] => {
  let one = (f: Record<string, unknown>, at: string) => {
    if (typeof f.replace != 'string') {
      let misnamed = Object.keys(f).filter((k) => Object.hasOwn(EDITISH, k))
      throw refuse(
        'arguments',
        `${at}replace is required: ` +
          (misnamed.length
            ? `send ${
              misnamed.map((k) => `${at}${k} as ${at}${EDITISH[k]}`).join(
                ' and ',
              )
            }`
            : `the text that takes find's place, or '' to remove it`),
      )
    }
    return {
      path: filePath(f.path, `${at}path`).replace(/^\/+/, ''),
      find: text(f.find, `${at}find`),
      replace: f.replace,
      ...f.all != null ? { all: flag(f.all, `${at}all`) } : {},
    }
  }
  if (args.edits == null) return [one(args, '')]
  if (args.all != null) {
    throw refuse(
      'arguments',
      'Put all on each edits entry that should replace every match.',
    )
  }
  if (!Array.isArray(args.edits) || !args.edits.length) {
    throw refuse('arguments', 'edits: a list of {path, find, replace}')
  }
  return args.edits.map((f, i) => {
    if (!f || typeof f != 'object') {
      throw refuse('arguments', `edits[${i}]: {path, find, replace}`)
    }
    return one(f as Record<string, unknown>, `edits[${i}].`)
  })
}

/**
 * A file off the web, for `op: fetch` to write into an app — so vendoring a
 * library is one call and not a transcription of minified code (T-34337).
 *
 * https only: an app is made of bytes somebody can vouch for.
 */
export let fetched = async (said: string, send: typeof fetch = fetch) => {
  let at: URL
  try {
    at = new URL(said)
  } catch {
    throw refuse('arguments', `url: ${said} is not a URL`)
  }
  if (at.protocol != 'https:') {
    throw refuse(
      'arguments',
      `url: https only, not ${at.protocol.replace(':', '')}`,
    )
  }
  let r = await send(at)
  if (!r.ok) throw refuse('arguments', `${at} answered ${r.status}`)
  return {
    // As it arrives: a file larger than a write holds streams to its address.
    body: bodyOf(r),
    // What the response said it is, without its parameters. An app serves
    // the file by its path (files.ts mimeOf), so this is a fact about where
    // the bytes came from — and the sentence to read when a `.js` written to
    // a `.txt` path serves as text.
    mime: (r.headers.get('content-type') ?? '').split(';')[0].trim(),
  }
}

// The same digest a `<script integrity>` attribute wants: base64, not hex.
// So a page that goes on loading the file from a CDN can be pinned to the
// bytes this fetch actually got.
export let sri = (sha: string) =>
  btoa(String.fromCharCode(...sha.match(/../g)!.map((b) => parseInt(b, 16))))

/**
 * One of these tools, run as this caller. The drop door (drop.ts) is a page
 * doing what an agent does — make the app, write its files, release it — and
 * this is how it does exactly that rather than a second implementation of it:
 * every ceiling, guard and sentence is the tool's own.
 */
export let call = (ctx: Ctx, name: string, args: Args): Promise<Out> => {
  let tool = TOOLS.find((t) => t.name == name)
  if (!tool) throw new Error(`no tool ${name}`)
  return tool.run(ctx, args)
}

/** An answer recoverable from the tool's own record of a prior invocation. */
export let recover = (
  ctx: Ctx,
  name: string,
  args: Args,
): Promise<Out | undefined> =>
  TOOLS.find((tool) => tool.name == name)?.recover?.(ctx, args) ??
    Promise.resolve(undefined)

/** Discard an open draft and let go of its preview. */
export let discardOpen = async (
  ctx: Ctx,
  space: Space,
  app: App,
  who: Who,
  of: AppDraft,
): Promise<Out> => {
  let paths = draftPaths(await ctx.dir.written(app, of.eid))
  try {
    await discarded(ctx.dir, app, of, who)
  } catch (error) {
    if (!(error instanceof Stale)) throw error
    throw refuse(
      'conflict',
      'The draft or its app changed. Check the open drafts and try again.',
    )
  }
  background(
    unbranched(ctx.env, space, app, of).catch((e) =>
      caught(e, {
        request: 'drop draft branch',
        space: space.slug,
        app: app.slug,
      })
    ),
  )
  return {
    text: `discarded draft ${of.eid} of ${space.slug}/${app.slug}: ` +
      'nothing of it was released. What it wrote stays in each ' +
      `file's history (${paths.join(', ') || 'it wrote nothing'}); ` +
      'op: history and op: restore bring a file back.',
    space,
    value: { discarded: of.eid },
  }
}

// ---- the workbench (sandbox.ts, T-34264) -----------------------------------

/**
 * One turn at the build session's workbench: the container, and the seconds
 * it cost.
 *
 * A caller that holds its own `spend` pays for it itself. A call that arrives
 * with none mints one and pays for its own seconds here, leaving the
 * container to sleep on its own (sandbox.ts `SLEEP`), because the person may
 * well call again in a moment and a fresh container is a fresh `cargo build`.
 *
 * Two things are asked before the container is reached (T-37882, T-37883):
 * the month's sandbox seconds, the account's on a free space, with what this
 * build has held so far; then, in `workbench`, whether other members already
 * hold as many sandboxes awake in this space as its plan allows.
 */
let bench = async <T>(
  ctx: Ctx,
  space: Space,
  body: (bench: Awaited<ReturnType<typeof workbench>>) => Promise<T>,
): Promise<T> => {
  let spend = ctx.spend ?? spending()
  let no = refusedSpend(space, 'seconds', ctx.env, seconds(spend))
  if (no) throw refuse('limit', no)
  ctx.doing?.(WAKING)
  let { clock } = ctx
  let prepare = () =>
    workbench(ctx.env, space, ctx.person, spend, clock && { time: clock.time })
  let box = await (clock ? clock.time('workbench_prepare', prepare) : prepare())
  try {
    return await body(box)
  } finally {
    // The seconds are counted behind the answer: the count is a directory
    // write, seconds on a busy directory, and none of the caller's latency
    // (bug 860dea81).
    if (!ctx.spend) {
      background(
        paid(spend, (s) => countedSpend(ctx.env, space, 0, s)).then(
          () => {},
          (e) => caught(e, { request: 'sandbox spend', space: space.slug }),
        ),
      )
    }
  }
}

// What a sandbox call still running says while `workbench` wakes its
// container: a sandbox that slept restores its kept files first.
let WAKING = 'the sandbox is waking: starting its container and restoring ' +
  'the files it kept, which takes longer the more it keeps'

// Preparation is shared by every sandbox operation. The command's own timeout
// can only start once the workbench can answer.
export let sandboxJob = (args: Args, ctx: Ctx, fields?: unknown[]) => ({
  key: runOf(args, ctx, fields),
  progress: 'The sandbox is preparing to run your request.',
})

// The machine tools (@yaks/harness), declared there once and listed here as
// sandbox_<name>, run on this space's container (sandbox.ts
// `workbench`). The door adds the space to each one's arguments, says
// what each may do to the world. The result boundary retains large answers.
let HINTS: Record<
  string,
  Pick<Row, 'readOnly' | 'destructive' | 'idempotent' | 'openWorld' | 'slots'>
> = {
  // What a build may spend, out of the one place that decides it
  // (sandbox.ts BUDGET).
  shell: { destructive: true, openWorld: true, slots: { budget: `${BUDGET}` } },
  wait: { readOnly: true },
  // Stopping cancels the command's run.
  stop: { destructive: true, idempotent: true },
  read: { readOnly: true },
  // A path that already holds something is overwritten.
  write: { destructive: true, idempotent: true },
}

// What space_set's `logo` takes the logo off with.
let UNLOGO = 'none'

// The picture space_set's `logo` or `logo_base64` names: its stream, null to
// take the logo off, or undefined where neither came.
let logoSent = async (ctx: Ctx, space: Space, args: Args, who: Who) => {
  if (args.logo != null && args.logo_base64 != null) {
    throw refuse('arguments', 'one of logo or logo_base64')
  }
  if (args.logo_base64 != null) {
    return logoBase64(text(args.logo_base64, 'logo_base64'))
  }
  if (args.logo == null) return undefined
  let id = text(args.logo, 'logo')
  if (id == UNLOGO) return null
  if (!/^https?:/i.test(id)) return attachmentStream(ctx.env, space, id, who)
  let read = await logoAt(id)
  if (typeof read == 'string') throw refuse('arguments', read)
  return read
}

// A file the person attached in a conversation with their Operator, which
// sandbox_write puts in the sandbox as its bytes in place of written text: a
// spreadsheet export a script parses, an image a build embeds.
let ATTACHMENT = {
  type: 'string',
  description:
    'an attachment id from the conversation (64 hex characters), naming the bytes of a file',
}

// What sandbox_write writes from an attachment, refused where the space keeps
// no file by that id; none where it writes the text sent as content.
let attachedFile = async (ctx: Ctx, space: Space, args: Args, who: Who) => {
  if ((args.content == null) == (args.attachment == null)) {
    throw refuse('arguments', 'one of content or attachment')
  }
  if (args.attachment == null) return undefined
  let id = text(args.attachment, 'attachment')
  let bytes = await attachmentBytes(ctx.env, space, id, who)
  return { path: text(args.path, 'path'), bytes }
}

let SANDBOX: Row[] = machineDeclared().map((t) => {
  let shape = t.parameters as Omit<Shape, 'type'>
  let writes = t.name == 'write'
  let shell = t.name == 'shell'
  return {
    ...HINTS[t.name],
    name: `sandbox_${t.name}`,
    ...shell ? { resumablePreparation: true as const } : {},
    // Keep the key of commands already running across a deploy.
    outlasts: shell
      ? (args, ctx) => ({
        ...sandboxJob(args, ctx, [args.space, args.command, args.timeout]),
        progress: 'The sandbox is preparing or running your command.',
      })
      : sandboxJob,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        ...shape.properties,
        ...writes ? { attachment: ATTACHMENT } : {},
      },
      required: writes ? ['path'] : shape.required,
    },
    run: async (ctx, args) => {
      let { space, who } = await inSpace(ctx, args, true)
      let file = writes ? await attachedFile(ctx, space, args, who) : undefined
      let said = await bench(
        ctx,
        space,
        async ({ workspace, provider, ref }) => {
          ctx.doing?.(
            shell
              ? 'the sandbox is running the command'
              : t.name == 'wait'
              ? 'the sandbox is checking the process'
              : 'the sandbox is handling your request',
          )
          if (!file) {
            if (shell) await ctx.beforeEffect?.()
            let run = async () =>
              await machineTools(workspace, { cwd: () => CWD, call: ctx.call })
                .find((m) => m.name == t.name)!.run(args)
            return await (shell && ctx.clock ? ctx.clock.time(RAN, run) : run())
          }
          await provider.put(ref, file)
          return `wrote ${file.path}`
        },
      )
      return { text: said, space }
    },
    ...writes || t.name == 'shell'
      ? {
        recover: async (ctx: Ctx, args: Args) => {
          let { space, who } = await inSpace(ctx, args, true)
          let said = await bench(
            ctx,
            space,
            async ({ workspace, provider, ref }) => {
              if (!writes) return shellReceipt(workspace, ctx.call)
              let file = await attachedFile(ctx, space, args, who)
              let path = file?.path ?? text(args.path, 'path')
              let bytes = file?.bytes ??
                new TextEncoder().encode(String(args.content))
              let [found] = await workspace.stat([path])
              if (found?.kind != 'file') return
              for await (let kept of provider.export(ref, [found.canonical])) {
                if (
                  kept.bytes.length == bytes.length &&
                  kept.bytes.every((byte, index) => byte == bytes[index])
                ) return `wrote ${path}`
              }
            },
          )
          return typeof said == 'string' ? { text: said, space } : undefined
        },
      }
      : {},
  }
})

// What an app's access means where it is felt: what happens when the person
// sends someone the link. Said on every tool that sets it, so the agent can
// repeat it and the person is never surprised by who can act on their app.
let told = (access: Access) =>
  access == 'open'
    ? 'anyone with the link can use it, signed in or not'
    : access == 'friends'
    ? 'space owners, confirmed friends of a space owner and people with an app grant can read it'
    : access == 'private'
    ? 'only its members can see it; member_add mails an invitation to one'
    : 'anyone with the link can see it; only its members can change it'

// The inviter's own message, where they sent one (T-32963): a line or two
// saying what this is, carried at the top of the invitation. A paragraph, not
// a newsletter — an invitation mails an address the sender chose, so free text
// stays modest, and past the cap it is a refusal rather than a silent trim,
// which would send half a sentence in somebody's name. Control characters go
// because a letter is lines; markup cannot happen at all, since mail.ts
// escapes the whole body into the html part.
let NOTE = 500

let noteOf = (v: unknown) => {
  let said = text(v, 'note')
    // deno-lint-ignore no-control-regex
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '')
    .trim()
  if (said.length > NOTE) {
    throw refuse(
      'limit',
      `note: ${said.length} characters, and a note is at most ${NOTE} — ` +
        'a line or two saying what this is, not a newsletter',
    )
  }
  return said
}

/** Refused where the caller already owns as many free spaces as they get:
 * their own allowance, else one person's (@yaks/platform/plans `freeSpaces`,
 * `SPACES`, T-131887). A space in the trash is on
 * its way out, so it does not count; one somebody else made and invited them
 * into is not theirs, and one on the Plus plan is paid for on its own. */
let roomFor = async (ctx: Ctx) => {
  let { held, allowed, canCreate } = await ctx.dir.spaceRoom(ctx.person)
  if (!canCreate) {
    throw refuse('limit', tooManySpaces(held, ctx.env, allowed))
  }
}

// The pages the `guide` tool offers, said two ways: the names alone for the
// argument, and a name with its few words for the description, which is where
// an agent chooses one (guide.ts `brief`).
let SLUGS = PAGES.map((p) => p.slug).join(', ')
let COVERING = PAGES.map((p) => `${p.slug} (${p.brief})`).join(', ')

// The caller's spaces holding a live app at `app`, out of their listing: what
// tool.ts `ownSpace` asks them for.
let holdingIn = (listing: Listing, app: string) =>
  listing.seats.map((s) => s.space).filter((space) =>
    !space.trashed &&
    listing.apps.some((a) =>
      a.space == space.eid && a.slug == app && !a.trashed
    )
  )

// The spaces a person's last listing read the trackers of, with the living
// apps it listed in each, kept by this isolate beside the tracker that
// answered. A tracker is asked by the space's eid, which only the directory's
// answer tells, so the next listing asks these again beside its directory
// read (`trackAhead`), and each space it still lists is answered from that
// reading (hops.ts `recall`). One it no longer lists, or no longer seats the
// person in, is read and never said.
type Tracked = { space: Space; role: Who['role']; apps: string[] }
let trackers = new WeakMap<object, Map<string, Tracked[]>>()

let tracking = (ctx: Ctx, listing: Listing) => {
  let tracker = ctx.env.TRACKER
  if (!tracker) return
  let by = trackers.get(tracker) ?? new Map<string, Tracked[]>()
  trackers.set(tracker, by)
  if (by.size > 1000) by.clear()
  by.set(
    ctx.person,
    listing.seats.flatMap(({ space, role }) => {
      let apps = listing.apps.filter((a) => a.space == space.eid && !a.trashed)
      return apps.length && !space.trashed
        ? [{ space, role, apps: apps.map((a) => a.slug) }]
        : []
    }),
  )
}

// Begin the tracker reads this listing is likely to make: of the space named,
// of the spaces holding the app named, or of every space last listed.
let trackAhead = (ctx: Ctx, space: string | null, app: string | null) => {
  let last = ctx.env.TRACKER && trackers.get(ctx.env.TRACKER)?.get(ctx.person)
  for (let at of last ?? []) {
    let likely = space != null
      ? at.space.slug == space
      : app == null || at.apps.includes(app)
    if (!likely) continue
    void countedIn(ctx.env, at.space, asCaller(ctx, at.role))
      .catch(() => {})
  }
}

/** Whether a space takes payments, as its Selling page says (sell.ts), and
 * what yaks.app keeps of a sale (`cut`). */
let sells = (space: Space, cut: string) => {
  let state = selling(space)
  let kept = space.seller?.house
    ? 'on yaks.app’s own account, with no fee'
    : `yaks.app keeps ${perUnit(cut, 'sale')}`
  return state == 'ready'
    ? `It takes payments, ${kept}.`
    : state == 'setup'
    ? `Selling waits on an owner completing setup at Stripe (space_sell gives the link again); then ${kept}.`
    : `It takes no payments yet (space_sell sets that up on the Plus plan; ${kept}).`
}

/** An app's place among published apps: what it offers others, or what it
 * was installed from. */
let sharing = (app: App) =>
  app.published
    ? `published as ${app.published.name} (version ${app.published.version})`
    : app.installed
    ? `installed from a published app at its version ${app.installed.version}${
      app.installed.sandboxed ? ', walled off' : ''
    }`
    : ''

/** Someone in a space or an app, as app_list answers them (people.ts). */
type Someone = ReturnType<typeof shown>

/** One space as app_list answers it as data, `value.spaces`: everything the
 * listing knows, where its words say only what a person needs. `members`,
 * `invited`, `guests` are there only in a space the caller owns. */
export type Listed = {
  slug: string
  title: string
  url: string
  role: Role
  trashed: { days: number } | null
  apps: {
    slug: string
    title: string
    url: string
    mailbox: string
    version: number
    access: Access
    errors: number
    home: boolean
    drafts?: string[]
    usage: { requests: number; bytes: number } | null
    // Its share of what the space holds against `standing.limits.bytes` and
    // `.files`: its data and its photos and files (held.ts).
    held: Held
    bindings: {
      name: string
      type: string
      resource: string
      pending: boolean
    }[]
    guests?: Someone[]
    invited?: Someone[]
  }[]
  trash: {
    eid: string
    slug: string
    title: string
    days: number
    held: Held
    drafts?: string[]
  }[]
  members?: Someone[]
  invited?: Someone[]
  standing: ReturnType<typeof standingOf>
}

let TRACE_NEXT = { type: 'integer', minimum: 0, maximum: 100 }
let TRACE_RATE = { type: 'number', minimum: 0, maximum: 1 }
let STARS = { type: 'integer', minimum: 1, maximum: 5 }

let storeInspection = (administrative: boolean): Row => ({
  name: administrative ? 'admin_store_inspect' : 'store_inspect',
  readOnly: true,
  connectorOnly: administrative,
  input: {
    type: 'object',
    properties: {
      space: SPACE,
      app: str(
        "the app in this space, using its slug from app_list(space: '<space slug>') " +
          "or its eid from that list's trash. A bare Store's direct /inspect needs no app.",
      ),
      seq: SAFE_POSITIVE,
      eid: { type: 'string', minLength: 1, maxLength: 256 },
      since: { type: 'string', format: 'date-time' },
      until: { type: 'string', format: 'date-time' },
      after: { type: 'integer', minimum: 0 },
    },
    required: ['app'],
  },
  run: async (ctx, args) => {
    if (administrative && !await admin(ctx)) {
      throw refuse(
        'access',
        'platform admin required. Space owners can call store_inspect with the same arguments.',
      )
    }
    let { space, store } = administrative
      ? await retainedApp(ctx, args, true)
      : await inspectsApp(ctx, args, true)
    let seq = args.seq == null ? undefined : Number(args.seq)
    if (seq != null && !integerIn(seq, SAFE_POSITIVE)) {
      throw refuse('arguments', 'seq must be a positive integer')
    }
    let result = await inspectStore(store, {
      seq,
      eid: args.eid == null ? undefined : String(args.eid),
      ...(args.since != null || args.until != null
        ? {
          deletions: {
            since: String(args.since ?? ''),
            until: String(args.until ?? ''),
            after: args.after == null ? undefined : Number(args.after),
          },
        }
        : {}),
    })
    return { text: '', value: result, space }
  },
})

// The platform's own rows. The roster every door serves is these plus what
// the plugins bring — `TOOLS`, at the foot of this file.
let appRoleTarget = async (ctx: Ctx, args: Args) => {
  let { space, who } = await owns(ctx, args)
  let app = await ctx.dir.app(space, text(args.app, 'app'))
  if (!app) throw await noApp(ctx, space, args.app)
  return { space, app, who }
}

let selectedRoles = async (
  ctx: Ctx,
  space: Space,
  app: App,
  roles: unknown,
) => {
  if (!Array.isArray(roles) || roles.some((name) => typeof name != 'string')) {
    throw refuse('arguments', 'Roles must be a list of names')
  }
  let names = [...new Set(roles as string[])]
  let unknown = knownRoles(
    names.some((name) => !builtIn(name))
      ? await appRoleRows(ctx.env, space, app)
      : [],
    names,
  )
  if (unknown.length) {
    throw refuse(
      'arguments',
      `Unknown roles on ${app.slug}: ${unknown.join(', ')}`,
    )
  }
  return names
}

let roleHolders = async (ctx: Ctx, space: Space, app: App) => {
  let { held, persons } = await ctx.dir.people([space.eid])
  return held.filter((row) => row.held == 'grant' && row.on == app.eid).map((
    row,
  ) => ({
    person: row.person,
    email: persons.get(row.person)?.email,
    role: row.role,
  }))
}

let roleWrite = (ctx: Ctx, space: Space, app: App, who: Who, rows: Bundle[]) =>
  appStore(ctx.env.STORE, space, app, ctx.env).consume(
    '/apply',
    async (response) => {
      if (!response.ok) throw refuse('arguments', await response.text())
      await response.body?.cancel()
    },
    { method: 'POST', body: JSON.stringify(rows) },
    vouched(who),
  )

let roleTools = appRoleTools({
  spaceInput: SPACE,
  text,
  address,
  target: async (ctx: Ctx, args) => {
    let { space, app, who } = await appRoleTarget(ctx, args)
    let store = appStore(ctx.env.STORE, space, app, ctx.env)
    return {
      space,
      app: app.eid,
      slug: app.slug,
      definitions: () => appRoleRows(ctx.env, space, app),
      holders: () => roleHolders(ctx, space, app),
      vocab: async () =>
        appVocab((await declarationOf(ctx.env, space, app)).vocab),
      write: (rows) => roleWrite(ctx, space, app, who, rows),
      reach: (person, roles) =>
        store.consume(
          '/role-reach',
          async (response) => {
            if (!response.ok) throw new Error(await response.text())
            return await response.json()
          },
          undefined,
          {
            'x-yak-kernel': '1',
            'x-yak-person': person,
            [APP_ROLES]: roles.join(','),
          },
        ),
      personAt: (email) => ctx.dir.personAt(email),
      select: (names) => selectedRoles(ctx, space, app, names),
      grants: (person) => ctx.dir.appGrants(app, person),
      assign: async (person, rows) => {
        let pending = await ctx.dir.appInvites(app.eid, person)
        let entities = [
          ...rows,
          ...pending.map(({ eid }) => ({ entity: { eid }, tombstone: {} })),
        ]
        if (entities.length) await ctx.dir.stamp({ entities }, vouched(who))
      },
    }
  },
})

let OURS: Row[] = [
  {
    name: 'space_new',
    destructive: false,
    input: {
      type: 'object',
      properties: {
        slug: str('the hostname label'),
        title: str('its name'),
        operator: str("its Operator's name, one short word"),
      },
      required: ['slug', 'title'],
    },
    // A space it made would be a space outside the one a narrowed grant
    // reaches (grants.ts `narrowed`).
    account: true,
    run: async (ctx, args) => {
      let s = freshSpace(args.slug, 'slug')
      let taken = await ctx.dir.space(s)
      if (taken) {
        // Shared space addresses remain held while in trash.
        let mine = taken.trashed &&
          await ctx.dir.role(taken, ctx.person) == 'owner'
        throw refuse(
          'conflict',
          mine
            ? `${s} is in the trash — space_restore(space: '${s}') brings it back whole`
            : `space ${s} is taken`,
        )
      }
      // An address another space has left is free (D-131924): it redirected
      // there until now, and from this write on it is this space's alone
      // (directory.ts `claimed`).
      let was = await ctx.dir.formerly(s)
      await roomFor(ctx)
      // The space with its handle, its owner, and the owner's person row in
      // one batch (directory.ts `mint`). Once identity writes that row at
      // sign-in (T-32327) it changes nothing and apply drops it.
      let eid = await ctx.dir.mint(
        ctx.person,
        s,
        titled(args.title),
        vouched(asCaller(ctx, 'owner')),
        args.operator == null
          ? {}
          : { operator: text(args.operator, 'operator') },
      )
      // The mint is committed; use its identity, not a slug that can be
      // renamed/reused while acquiring this new scope.
      renew(ctx)
      let space = await ctx.dir.at(eid)
      if (!space) throw refuse('missing', 'the new space no longer exists')
      if (ctx.reopen) {
        space = (await reacquire(ctx, space, undefined, true)).space
      }
      let at = `https://${spaceHost(ctx.env, s)}/`
      return {
        text: `space ${s} (${space.eid}): ${at}, its Operator is ` +
          space.operator +
          (was
            ? ' — another space lived here before and moved away, so links ' +
              'and letters still aimed at it arrive here now'
            : ''),
        space,
        value: { eid: space.eid, url: at, operator: space.operator },
      }
    },
  },
  {
    name: 'space_set',
    role: 'owner',
    destructive: true,
    idempotent: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        slug: str('the new hostname label, to move the space'),
        title: str('the new name'),
        forget: FORGET,
        visitors: {
          type: 'integer',
          minimum: 0,
          maximum: 100,
          description:
            "the percent of the space's monthly model and voice budget its " +
            `apps' visitors may spend together, ${VISITORS} where never set`,
        },
        visitor_calls: {
          type: 'integer',
          minimum: 0,
          description:
            'the model calls one visitor may ask its apps for in a day (UTC), ' +
            `${VISITOR_CALLS} where never set`,
        },
        logo: str(
          "the space's logo: an attachment id from the conversation (64 hex " +
            'characters) or an https address naming a PNG, JPEG, WebP or ' +
            'GIF, or ' +
            `"${UNLOGO}" to take the logo off`,
        ),
        logo_base64: str(
          "the logo's bytes, base64-encoded, in place of an attachment: a " +
            'picture read from a file',
        ),
        byline: {
          type: 'boolean',
          description:
            'on a paid plan, true to show "Website by yaks.app" at the foot ' +
            "of every page of the space's apps, linking to yaks.app's page " +
            'for organizations. False to take it off. Off unless turned on',
        },
        badge: {
          type: 'boolean',
          description:
            'on a paid plan, whether apps at yaks.app addresses show the ' +
            '"Made with yaks.app" badge. On by default',
        },
      },
    },
    run: async (ctx, args) => {
      let { space, who } = await inSpace(ctx, args, true)
      let logo = await logoSent(ctx, space, args, who)
      let to = args.slug == null ? null : freshSpace(args.slug, 'slug')
      let title = args.title == null ? null : titled(args.title)
      let drop = args.forget == null ? null : slug(args.forget, 'forget')
      let share = args.visitors == null ? null : Number(args.visitors)
      let calls = args.visitor_calls == null ? null : Number(args.visitor_calls)
      let welcoming = share != null || calls != null
      let byline = args.byline == null ? null : !!args.byline
      let badge = args.badge == null ? null : !!args.badge
      if (
        to == null && title == null && drop == null && !welcoming &&
        logo === undefined && byline == null && badge == null
      ) {
        throw refuse(
          'arguments',
          'nothing to change: pass slug, title, forget, visitors, ' +
            'visitor_calls, logo, byline, or badge',
        )
      }
      let moving = to != null && to != space.slug
      if (drop != null) forgotten(space.slug, space.slugs, drop)
      if (moving) {
        let taken = await ctx.dir.space(to!)
        if (taken) throw refuse('conflict', `space ${to} is taken`)
      }
      // The write the Settings page's Logo card makes (logo.ts `logoed`),
      // first, so a picture that cannot be a logo changes nothing else.
      if (logo !== undefined) {
        let no = await logoed(ctx.env, ctx.dir, space, logo, vouched(who))
        if (no) throw refuse('arguments', no)
        space = (await ctx.dir.at(space.eid)) ?? space
      }
      // One directory write and nothing else (directory.ts `rename`): every
      // key the space keeps in the bucket roots at its handle, which a move
      // leaves alone (D-131924), as it leaves its apps' handles, a custom
      // domain (which names an eid), memberships, grants and analytics. The
      // address it leaves keeps answering, as a permanent redirect with the
      // path kept (apps.ts `served`), letters to `<was>.<app>@yaks.app` still
      // arrive (inbox.ts `opened`), and hooks and clones aimed there are
      // served — until another space takes the name, which is anyone's to
      // take, or the owner forgets it.
      let now = to == null && title == null && drop == null
        ? space
        : await ctx.dir.rename(
          space,
          { slug: to, title, forget: drop },
          vouched(who),
        )
      if (byline != null && byline != !!now.byline) {
        now = await ctx.dir.byline(now, byline, vouched(who))
      }
      if (badge != null && paying(now.tier) && !badge != !!now.badgeHidden) {
        now = await ctx.dir.hideBadge(now, !badge, vouched(who))
      }
      if (welcoming) {
        now = await ctx.dir.welcome(
          now,
          { percent: share, calls },
          vouched(who),
        )
      }
      return {
        text: `space ${now.slug}${title == null ? '' : ` "${title}"`}: ` +
          `https://${spaceHost(ctx.env, now.slug)}/` +
          (moving
            ? ` — moved from ${spaceHost(ctx.env, space.slug)}, which ` +
              'redirects here, with letters to ' +
              `${mailFrom(space.slug, '<app>', ctx.env)}` +
              (subdomainMail(ctx.env, space)
                ? ` and at ${subdomainMail(ctx.env, space)}`
                : '') +
              ' still arriving, ' +
              `until another space takes the name ${space.slug}: it is free ` +
              'for anyone now. Give people the new address; every app moved ' +
              'with the space' +
              (subdomainMail(ctx.env, space)
                ? `, and mail at ${spaceHost(ctx.env, now.slug)} is set up ` +
                  'with its next email'
                : '')
            : '') +
          (drop == null ? '' : ` — ${lost(`${spaceHost(ctx.env, drop)}`)}`) +
          (logo === undefined
            ? ''
            : logo
            ? ' — it wears the logo now, beside its name and as the icon of ' +
              'each of its apps with none of its own'
            : ' — its logo is off, and its first letter stands in its place') +
          (byline == null
            ? ''
            : !byline
            ? ` — its apps' pages no longer say "Website by yaks.app"`
            : paying(now.tier)
            ? ` — its apps' pages say "Website by yaks.app" at their foot`
            : ` — its apps' pages will say "Website by yaks.app" at their ` +
              'foot once it is on a paid plan') +
          (badge == null
            ? ''
            : !paying(now.tier)
            ? ' — the badge switch is available on paid plans'
            : badge
            ? ' — the badge is on for apps at yaks.app addresses'
            : ' — the badge is off') +
          (welcoming
            ? ` — its apps' visitors may spend ` +
              `${now.visitors ?? VISITORS}% of its model and voice budget ` +
              `each month, and one visitor ` +
              `${now.visitorCalls ?? VISITOR_CALLS} model calls a day`
            : ''),
        space: now,
      }
    },
  },
  {
    name: 'space_delete',
    destructive: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        forever: {
          type: 'boolean',
          description:
            'true to email a link that permanently purges an already trashed ' +
            'space: its apps, everything they saved, their files ' +
            'and its address, all gone, with no restore. Only when the ' +
            'person asked for exactly that',
        },
      },
      required: ['space'],
    },
    run: async (ctx, args) => {
      // Naming the space is required here and optional everywhere else: a
      // tool that guesses which space to destroy from context is a tool that
      // one day guesses wrong (`ownSpace`), and it costs the agent one word
      // it already knows.
      let { space, who } = await spaceBin(
        ctx,
        { ...args, space: slug(args.space, 'space') },
      )
      let no = await refused(space, ctx.env)
      if (no) throw refuse('access', no)
      let forever = args.forever != null && flag(args.forever, 'forever')
      // Deleting what is already deleted is done: the answer says so, and
      // how to undo it, so a retry stops here (T-5749).
      if (space.trashed && !forever) {
        return {
          text: `${space.slug} is already in the trash. ` +
            `space_restore(space: '${space.slug}') brings it back whole; ` +
            'only a separate confirmation can erase it from the trash.',
          space,
        }
      }
      let d = await doomed(ctx.dir, space)
      forever &&= !!space.trashed
      // Nobody's space has no letter to write, so it goes straight to the
      // trash, `forever` or not: only a person's separate confirmation purges.
      if (await nobodys(ctx.dir, d)) {
        await trashSpace(ctx.env, ctx.dir, space, who)
        // The answer's unseen rider must see the committed trash mark rather
        // than ask a store that the notification just made dormant.
        return {
          text: inTrash(d, ctx.env),
          space: (await ctx.dir.space(space.slug))!,
        }
      }
      if (!ctx.env.SESSION_SECRET) {
        throw new Error('the platform cannot sign a confirmation link here')
      }
      // Where the letter goes: the address this caller signs in with, which
      // is an owner's — never one the agent named, so nothing an agent says
      // can point this letter at somebody else.
      let to = await ctx.dir.emailAt(ctx.person)
      if (!to) throw refuse('missing', 'we have no address to write to you at')
      // What the link would do, in the words of the act it carries: `forever`
      // names what is destroyed, the trash names what stops (erase.ts).
      let bullets = (lines: string[]) => lines.map((l) => `  - ${l}`).join('\n')
      let said = bullets(forever ? naming(d, ctx.env) : keeping(d, ctx.env))
      let link = door(
        space.slug,
        await ticket(space, ctx.person, ctx.env.SESSION_SECRET, forever),
        ctx.env,
      )
      // A letter that will not be written is not a link to hand over (member_add
      // does that for an invitation, which is not an irreversible act): the
      // web door is said instead, and it still wants their cookie, their
      // ownership and the name typed back. That door trashes whatever was
      // asked for here — the erase rides in the ticket, and the ticket was in
      // the letter that did not arrive — so what it would do is said in the
      // trash's words however this call was made.
      try {
        await mail(ctx.env)({ to, ...letter(d, link, forever, ctx.env) })
      } catch (e) {
        throw new Error(
          'the confirmation letter could not be sent. They can still put the ' +
            `space in the trash themselves, signed in, at ${
              door(space.slug, undefined, ctx.env)
            } — which asks them to type ${space.slug} back. That would stop:\n` +
            bullets(keeping(d, ctx.env)),
          { cause: e },
        )
      }
      return {
        text: `nothing is deleted. ${space.slug} is still there, and an ` +
          'assistant cannot delete a space: a letter is on its way to the ' +
          'address they sign in with, carrying a link that does it. It ' +
          'lasts an hour, and opening it asks them once more. Tell them to ' +
          `check their email. What it would ${
            forever ? 'destroy' : 'stop, until they restore it'
          }:\n${said}`,
        space,
      }
    },
  },
  {
    name: 'space_restore',
    destructive: false,
    idempotent: true,
    input: {
      type: 'object',
      properties: { space: SPACE },
      required: ['space'],
    },
    run: async (ctx, args) => {
      let { space, who } = await spaceBin(
        ctx,
        { ...args, space: slug(args.space, 'space') },
      )
      if (!space.trashed) {
        throw refuse(
          'conflict',
          `${space.slug} is not in the trash — it is serving at ` +
            `https://${spaceHost(ctx.env, space.slug)}/`,
        )
      }
      if (free(space)) await roomFor(ctx)
      await untrashSpace(ctx.env, ctx.dir, space, who)
      return {
        text:
          `${space.slug} is back: https://${
            spaceHost(ctx.env, space.slug)
          }/ serves ` +
          'again and its apps are yours again. Everything they saved is ' +
          'where it was.',
        space: (await ctx.dir.space(space.slug))!,
      }
    },
  },
  {
    name: 'space_sell',
    role: 'owner',
    destructive: false,
    // Asked again, it converges on the same connected account (sell.ts).
    idempotent: true,
    openWorld: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        disconnect: {
          type: 'boolean',
          description:
            'true to stop selling through this space: the account at the ' +
            'payment provider is left untouched, and no app here can charge ' +
            'on it any more. Connecting again is one call',
        },
      },
    },
    run: async (ctx, args) => {
      let { space } = await inSpace(ctx, args, true)
      let { name, shops } = await payments(ctx.env)
      if (args.disconnect != null && flag(args.disconnect, 'disconnect')) {
        if (!space.seller?.account) {
          throw refuse(
            'conflict',
            `${space.slug} is not selling through ${name}`,
          )
        }
        await disconnect(ctx.env, space)
        return {
          text: `${space.slug} has stopped selling. Their ${name} account is ` +
            'untouched — their money, their records, their dashboard, all ' +
            'exactly where they were — and nothing here can charge on it now.',
          space,
        }
      }
      if (!shops.on()) {
        throw refuse('unavailable', 'selling is not switched on here')
      }
      let no = refusedSell(space, ctx.env)
      if (no) throw refuse('limit', no)
      if (selling(space) == 'ready') {
        return {
          text: `${space.slug} is already selling: ${name} has them ready to ` +
            `take payments, and every app here can charge through POST ` +
            `/api/pay/checkout. We take ${
              rate(space.seller?.house ? 0 : await platformFee(ctx.env, space))
            } of ` +
            `each sale.`,
          space,
        }
      }
      // The address the platform already has for them, so the provider's form
      // opens with it filled in. Never one the agent named — the account is
      // minted against the person who is signed in, and an address an agent
      // chose would be an account onboarded to somebody else.
      let email = await ctx.dir.emailAt(ctx.person) ?? ''
      let made = await connect(ctx.env, space, email)
      return {
        text:
          `Send them this link to finish setting up with ${name} — it is theirs ` +
          `alone, it is good once, and it expires:\n\n${made.url}\n\nNothing ` +
          `can be sold in ${space.slug} until they have been through it. They ` +
          `are the merchant: their charge, their money, their name on the ` +
          `statement, and refunds and disputes are theirs. We take ` +
          `${perUnit(rate(await platformFee(ctx.env, space)), 'sale')}. ` +
          `Call space_sell again for a fresh link — it opens the ` +
          `same ${name} account, never a second one.` +
          (await linkable(ctx.env, space)
            ? ` If they already have a ${name} account they would rather ` +
              `use, they connect it on ${sellingAt(space, ctx.env)} instead.`
            : ''),
        space,
      }
    },
  },
  {
    name: 'space_donation_account',
    role: 'owner',
    destructive: true,
    idempotent: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        borrower: str('the borrowing space slug or eid; omit to list grants'),
        designation: str(
          'the fund designation; defaults to the borrowing space name',
        ),
        withdraw: {
          type: 'boolean',
          description: 'true to withdraw the grant for this borrower',
        },
      },
    },
    run: async (ctx, args) => {
      let { space, who } = await owns(ctx, args)
      let withdraw = args.withdraw == null
        ? false
        : flag(args.withdraw, 'withdraw')
      if (args.borrower != null || withdraw || args.designation != null) {
        await shareDonationAccount(ctx.env, ctx.dir, space, ctx.person, {
          borrower: text(args.borrower, 'borrower'),
          withdraw,
          designation: args.designation == null
            ? undefined
            : text(args.designation, 'designation'),
        }, vouched(who))
      }
      let { lent, borrowed } = await donationsOf(
        ctx.dir,
        space,
        paymentProvider,
      )
      return {
        text: [
          borrowed?.active
            ? `Donations go to ${borrowed.lender}’s account, designated ${borrowed.designation}.`
            : borrowed
            ? `The grant from ${borrowed.lender} for ${borrowed.designation} is currently unused.`
            : '',
          lent.length
            ? lent.map((loan) =>
              `- ${loan.slug} — designated ${loan.designation}`
            ).join('\n')
            : 'No spaces have a grant to use this account.',
        ].filter(Boolean).join('\n\n'),
      }
    },
  },
  {
    name: 'app_new',
    destructive: false,
    input: {
      type: 'object',
      properties: {
        space: str(
          'the space slug to make the app in, as in <space>.yaks.app: one ' +
            'you own or write in. app_list with no arguments names your ' +
            'spaces. Omit it for your own space, or an Operator’s own',
        ),
        slug: str('the app slug: the short URL path segment, e.g. recipes'),
        title: str('its name'),
        access: ACCESS,
        blank: {
          type: 'boolean',
          default: false,
          description:
            'Make the app with no files, for a site already built elsewhere that you upload next. Without it the first draft holds the UI kit starter. A blank app has the UI kit and every @yaks package once its package.json names them (guide, pages: kits and toolkit).',
        },
      },
      required: ['slug', 'title'],
    },
    run: async (ctx, args) => {
      let { space, who } = await inSpace(ctx, args, true)
      paused(ctx, space)
      let s = fresh(args.slug, 'slug')
      let previews = previewing(space)
      let chosen = args.access == null ? 'private' : access(args.access)
      if (chosen == 'friends' && who.role != 'owner') {
        throw refuse('access', `not an owner of ${space.slug}`)
      }
      let row = born(space, s, {
        title: titled(args.title),
        access: chosen,
        previews,
      })
      // The plan's app ceiling (T-32758), at the one door that adds one.
      // An app costs money to keep, so this is a refusal and not a warning —
      // the warning came at 80%, on the unseen channel (unseen.ts `ceiling`).
      let free = ceilings(space.tier, space)
      // What the space has: an app in the trash is one the person has already
      // said they are done with, so it stands against nothing (erase.ts).
      // Being first claims nothing (T-33040). Until somebody says which app
      // is the front page, the space's bare hostname lists the apps its
      // visitor may open; which app opens there is a choice, and arrival
      // order is not a choice anyone made. Said in the answer, because
      // nothing else tells a person the front page is theirs to set. The
      // active roster already carries the front page.
      // Who made it (M-31958): an agent's row is written beside the reads.
      let maker = acting(who)
      let [had] = await Promise.all([
        ctx.dir.apps(space),
        maker.rows.length && ctx.dir.stamp({ entities: maker.rows }),
      ])
      let apps = had.filter((a) => !a.trashed)
      let front = apps.find((app) => app.home)
      let existing = apps.find((a) => a.slug == s)
      if (existing) throw await occupiedAt(ctx, space, existing, s)
      // The app in the trash this address last served, said in the answer:
      // taking its slug is never silent.
      let gone = had.find((a) => a.trashed && a.slugs.includes(s))
      if (free?.apps != null && apps.length >= free.apps) {
        throw refuse('limit', atCeiling(space, 'apps', ctx.env))
      }
      warmed(ctx.env, row)
      let claims = await taking(ctx, space, s, who, undefined, had)
      // Its worker and its preview mark are the platform's to write
      // (directory-vocab.ts), so they are stamped once the row stands.
      let { worker, ...opened } = row.app as Comp
      let entities: Bundle[] = [...claims, { ...row, app: opened }]
      let applied = await ctx.dir.apply({ entities }, vouched(maker.who))
      let eid = applied.find((row) => row.app)?.entity.eid
      if (!eid) throw new Error('app creation returned no identity')
      await ctx.dir.stamp({
        entities: [{
          entity: { eid },
          app: { worker },
          ...previews ? { preview: previews } : {},
        }],
      })
      renew(ctx)
      let app: App
      if (ctx.reopen) {
        let current = await reacquire(ctx, space, { eid }, true)
        space = current.space
        who = current.who
        app = current.app!
      } else {
        let pair = await ctx.dir.appAt(eid)
        if (!pair || pair.space.eid != space.eid) {
          throw refuse('missing', 'the new app no longer exists here')
        }
        app = pair.app
        ctx.activityApp?.(app)
      }
      // Its schema is laid now, behind the answer (T-143070), in the object
      // started beside the directory's write: the person's first write or
      // deploy waited most of a second on both.
      background(
        appStore(ctx.env.STORE, space, app, ctx.env)('/graph').then(
          (r) => r.body?.cancel(),
          (e) => caught(e, { tool: 'app_new', space: space.slug, app: s }),
        ),
      )
      if (!apps.length) {
        step(ctx.env, 'first_app', undefined, await stepper(ctx))
      }
      // `starter: false` is what older callers sent for a blank app.
      let blank = args.blank === true || args.starter === false
      let starter = blank ? null : await wroteAt(
        ctx.env,
        space,
        app,
        who,
        Object.entries(appStarter(app.title)).map(([path, content]) => ({
          path,
          bytes: new TextEncoder().encode(content),
        })),
        ctx.clock,
        toolDraft(
          (draft) =>
            `app_files ${
              JSON.stringify({ space: space.slug, app: s, op: 'list', draft })
            }`,
          null,
          ctx.env.CLOCK,
        ),
      )
      // No link to hand on yet (T-135905): its address serves nothing until
      // a version is released, so the text says not to give it, and
      // app_deploy's answer carries it once the page answers. The data keeps
      // `url` beside `deployed: false`, as the published listing promises
      // (T-136005).
      return {
        text: `app ${space.slug}/${s} (${app.eid}) is made but not deployed: ` +
          'its address serves nothing yet, so do not tell the person it ' +
          'exists or give them a link. app_files writes it, and app_deploy ' +
          `releases it and answers its link. ${told(app.access)}. ${
            previews ? HELD(previews.site) + ' ' : ''
          }https://${spaceHost(ctx.env, space.slug)}/ ${
            front ? `opens ${front.slug}` : "lists the space's apps"
          } — app_set(app, home: true) makes this one the front page there${
            gone
              ? `. ${s} last served ${gone.title} (${gone.eid}), which is in ` +
                `the trash; app_restore(app: '${gone.eid}') brings it back ` +
                'at another address'
              : ''
          }${
            starter
              ? "\nThe UI kit starter is staged. Keep its index.html and draw the app's views in main.tsx from @yaks/ui. Its page module asks for the kit's controls (wearStock from @yaks/ui/stock). A look of its own is its theme: open style-guide in the draft, then set the tokens in theme.css (guide with page kits)." +
                landedIn(app, who, starter.draft, starter.drafts)
              : `\nThe app is blank, for a site built elsewhere. ${
                withoutKit(TOOLKIT)
              }`
          }`,
        space,
        value: {
          eid: app.eid,
          url: url(space, app, ctx.env),
          deployed: false,
          ...(starter && { draft: starter.draft }),
        },
      }
    },
  },
  shaped({
    name: 'app_files',
    destructive: true,
    looksUp: (args) => !writesFiles(opOf(args)),
    openWorld: true,
    input: FILES_INPUT,
    slots: { notesLimit: String(NOTES_LIMIT) },
    run: fileReadAdvice(async (ctx, args) => {
      let batch = files(args.files)
      let fan = entries(args.drafts)
      let op = opOf(args)
      if (!OPS.includes(op)) throw refuse('arguments', opless(args))
      let allowMissing = args.allow_missing === true
      if (allowMissing && op != 'list') {
        throw refuse('arguments', 'allow_missing requires a file list')
      }
      if (fan.length && op != 'write') {
        throw refuse('arguments', `drafts: for a write, not op: ${op}`)
      }
      if (
        args.encoding != null &&
        (op != 'read' || args.path == null || args.paths != null)
      ) {
        throw refuse('arguments', 'encoding requires op: read with one path')
      }
      if (
        args.offset != null &&
        (args.encoding != 'base64' || typeof args.offset != 'number' ||
          !Number.isSafeInteger(args.offset) || args.offset < 0)
      ) {
        throw refuse(
          'arguments',
          'offset takes a nonnegative integer for a base64 read.',
        )
      }
      let c = ctx.clock ?? clock()
      // Reading is the platform admin's in every space, the way the graph
      // tier is: a gallery code review reads a stranger's files (gallery.ts).
      let write = writesFiles(op)
      let { space, app, who } = await c.time(
        'inApp',
        () => inAppFiles(ctx, args, write, allowMissing),
      )
      if (!app) {
        return {
          text: `No app at ${space.slug}/${args.app}.`,
          space,
          value: { missing: true },
        }
      }
      let blobs = r2RawObjects(ctx.env.BLOBS)
      // `draft: 'new'` opens the draft named for this call, so the call run
      // again after it was cut off lands in it (written.ts `anew`).
      let id = draftArg(args)
      let retry = (draft: string) =>
        `app_files ${
          JSON.stringify({
            space: space.slug,
            app: app.slug,
            op: write ? 'list' : op,
            ...op == 'read' || op == 'history' ? { path: args.path } : {},
            ...op == 'read'
              ? {
                paths: args.paths,
                encoding: args.encoding,
                offset: args.offset,
              }
              : {},
            draft,
          })
        }`
      let choose = (id?: string | null) =>
        toolDraft(
          retry,
          id,
          ctx.env.CLOCK,
          write
            ? `Inspect a draft with app_files op: "list" below. To apply your change, retry your original app_files call with op: "${op}" and add the chosen draft id as "draft", keeping its other arguments. To start separate work from live, use "draft": "new".`
            : undefined,
          ownBy(who),
          !write
            ? {
              onAmbiguity: op == 'list',
              latestOwn: op == 'read' || op == 'history',
              retry: retry(NEW),
            }
            : undefined,
        )
      let asked = id == NEW
        ? anew(NEW, ctx.fileDraftCall ?? ctx.call)
        : choose(id)
      let heldBy = (d: AppDraft | null) => d ? choose(d.eid) : asked
      // A path as the app names it: written.ts keys the draft by app-relative
      // paths, and a leading slash names the same file.
      let named = (path: string) => path.replace(/^\/+/, '')
      // Reuse the draft read for operations that also display open drafts.
      let reading: Promise<AppDraft[]> | undefined
      let drafts = () => reading ??= draftsOf(ctx.dir, app)
      let mine = async () => selecting(ctx.dir, app, await drafts(), who, asked)
      let writing: Promise<Written[]> | undefined
      let writes = () => writing ??= ctx.dir.written(app)
      // Whether a read answers words from outside the space, so the turn
      // hears them (operator.ts `OWN_WORDS`, T-3462): bytes an installed
      // copy's publisher in another space released, or a file no member
      // wrote (`strangers`); a copy's release words, or a given app's from
      // before it came; any file the admin reads in a space they hold no
      // seat in. Its members' files are its own. What it reads of the
      // directory waits on no file, so a read starts it (`around`) beside its
      // own reads, and answering costs no round trip of its own; a read
      // that ends before answering leaves its failure unheard.
      let of = app.installed?.of
      let facts = () =>
        Promise.all([
          ctx.dir.members(space),
          writes(),
          ctx.dir.given(app),
          of ? ctx.dir.appAt(of) : null,
          of ? ctx.dir.deploys({ eid: of }) : [],
        ])
      let facing: ReturnType<typeof facts> | undefined
      let around = () => facing ??= facts()
      let outside = async (files: Files, said: Version[] = []) => {
        let [members, rows, given, source, theirs] = await around()
        let ours = new Set([...members, ctx.person])
        let from = source?.space.eid != space.eid ? theirs : []
        let copied = from.length > 0 || !!given
        return (!!who.administrative && !members.includes(ctx.person)) ||
          strangers(
            files,
            rows,
            (by) => ours.has(by),
            copied,
            from.map((v) => v.files),
          ) ||
          said.some((v) => from.length > 0 || !!given && v.at <= given)
      }
      // The draft names every file it holds by sha (written.ts), so listing,
      // comparing and finding a file read no bytes; only a file asked for
      // whole is read, from its content address.
      let draft = () =>
        c.time(
          'draft',
          () => drafting(blobs, ctx.dir, app, mine()),
        )
      let at = (d: Draft, path: string) => `${d.root}/${path}`
      let selectedDraft = (d: Draft) => d.of?.eid ?? (id == NEW ? id : null)
      let missing = (
        d: Draft,
        path: string,
        where?: string,
        create?: Record<string, unknown>,
      ) => {
        let tree = d.of
          ? `draft ${d.of.eid}`
          : app.version
          ? `live v${app.version}`
          : `unreleased ${app.slug}`
        let draft = selectedDraft(d)
        return noFile(
          path,
          own(Object.keys(d.files)),
          tree,
          { space: space.slug, app: app.slug, draft: draft ?? NEW },
          where,
          create,
        )
      }
      if (op == 'discard') {
        // A released draft's preview rows its release left on the branch go
        // with their branch (draft-merge.ts `keptDiscarded`).
        let named = draftArg(args)
        let kept = named && named != NEW
          ? await ctx.dir.draftRows(app, named)
          : null
        if (kept) {
          let { keptDiscarded } = await import('./draft-merge.ts')
          await keptDiscarded(ctx.env, ctx.dir, space, app, kept, who)
          return {
            text: `discarded the ${plural(kept.rows, 'row')} released draft ` +
              `${named}'s preview left on its branch of ` +
              `${space.slug}/${app.slug}; the live app never had ` +
              them(kept.rows),
            space,
            value: { discarded: named, rows: kept.rows },
          }
        }
        let all = await drafts()
        let of = await mine()
        if (!of) {
          throw refuse(
            'missing',
            `no open draft of ${space.slug}/${app.slug} ` +
              `to discard${all.length ? `; ${whichDraft(all)}` : ''}`,
          )
        }
        return await discardOpen(ctx, space, app, who, of)
      }
      if (op == 'list') {
        around().catch(() => {})
        let [d, notes, head, rows] = await Promise.all([
          draft(),
          ctx.dir.deployNotes(app),
          ctx.dir.deployHead(app),
          writes(),
        ])
        let live = head.live
        let files: Files = Object.fromEntries(
          Object.entries(d.files).filter(([path]) => own([path]).length),
        )
        let paths = Object.keys(files).sort()
        // Against the release that serves, not the version's row: a remake
        // writes its own lock into the release it makes (esbuild.ts), which
        // the version it remade keeps naming the lock it replaced.
        let unreleased = !live || d.unreleased
        let version = app.version ?? 0
        let { config } = await configured((p) =>
          p in files ? d.view.read(at(d, p)) : Promise.resolve(null)
        )
        let { dir, source } = sourceOnly(config, paths)
        let said = noted(notes)
        // Each open draft as who holds it, which paths it changed and since
        // when: the presence of everyone else editing the app (D-414), which
        // nobody locks.
        let changed = (eid: string) =>
          draftPaths(rows.filter((w) => w.draft == eid))
        let of = d.of
        let others = (await drafts()).filter((o) => o.eid != of?.eid)
        let names = new Map(
          await Promise.all(
            [...new Set(others.flatMap((o) => o.by ? [o.by] : []))].map(
              async (by) =>
                [by, (await ctx.dir.nameAt(by)) ?? 'someone'] as const,
            ),
          ),
        )
        let held = (o: AppDraft) =>
          o.by ? `${names.get(o.by)}${o.via ? "'s agent" : ''}` : 'no author'
        let ours = of ? changed(of.eid) : []
        let base = of?.base ?? version
        // A release since the draft opened that touched a path it changed
        // too: what the draft would put back over, said before it does.
        let crossed = of && ours.length && app.version &&
            (of.base ?? 0) < app.version
          ? crossedPaths(
            ours,
            of.base,
            app.version,
            (await Promise.all([
              of.base ? ctx.dir.deployAt(app, of.base) : null,
              ctx.dir.deployAt(app, app.version),
            ])).filter((v) => v != null),
          )
          : []
        // Every fact in the value said in the words too: claude.ai's model
        // reads only the words, and app_deploy's base is the draft's.
        return {
          text: [
            ...paths.length
              ? paths.map((path) => `${path} — sha256 ${files[path]}`)
              : ['(no files)'],
            ...dir
              ? [
                `The app serves ${dir}/; these are source only, not on the ` +
                `web: ${source.join(', ') || '(none)'}`,
              ]
              : [],
            !of
              ? id == NEW
                ? live
                  ? `These are live v${version}.`
                  : 'Nothing is released yet.'
                : live
                ? `These are live v${version}.` +
                  (others.length
                    ? ' Pass a draft ID below to open its files.'
                    : ' A write opens a draft.')
                : 'Nothing is released yet, and this conversation has no ' +
                  'draft of the app; its first write opens one.'
              : !live
              ? `Nothing is released yet. Draft ${of.eid} holds these: ` +
                `app_deploy(draft: '${of.eid}') releases it.`
              : unreleased
              ? `Draft ${of.eid} differs from live v${version} in ${
                ours.join(', ') || 'nothing it wrote'
              }; app_deploy(draft: '${of.eid}', base: ${base}) releases it.`
              : `Draft ${of.eid} is live v${version}, with nothing unreleased.`,
            ...crossed.length
              ? [
                `A release since this draft's base v${base} changed ${
                  crossed.join(', ')
                }, which this draft changed too: read them before releasing.`,
              ]
              : [],
            ...others.length
              ? [
                'Other open drafts:',
                ...others.map((o) =>
                  `- ${o.eid} · ${held(o)} · ${
                    changed(o.eid).join(', ') || 'nothing written'
                  }${o.at ? ` · since ${o.at}` : ''}${
                    o.behind ? ` · left behind by live v${version}` : ''
                  }`
                ),
              ]
              : [],
            ...said.length ? ['', recent(said)] : [],
          ].join('\n'),
          space,
          value: {
            files: paths.map((path) => ({ path, sha: files[path] })),
            unreleased,
            version,
            draft: of?.eid ?? null,
            ...of ? { base } : {},
            drafts: [...of ? [of] : [], ...others].map((o) => ({
              draft: o.eid,
              by: o.by,
              via: o.via,
              at: o.at,
              ...o.behind ? { behind: true } : {},
              paths: changed(o.eid),
              ...o == of ? { yours: true } : {},
            })),
            ...dir && { serves: dir, sourceOnly: source },
            releases: releases(said),
          },
          ...await outside(files, said) ? { heard: true as const } : {},
        }
      }
      // One path is that file whole, as what it is (files_read.ts `glance`):
      // text as its text, a picture as one. Several, or none, is the
      // app read back in one call (files_read.ts): what an assistant coming
      // back to an app needs before it changes anything (T-124200). The text
      // rides in the value too, for a program: the words can carry more than
      // the file (the unseen block), and `yak admin push` merges copy.json.
      if (op == 'read' && args.path != null && args.paths == null) {
        around().catch(() => {})
        let d = await draft()
        let path = named(filePath(args.path))
        let binary = args.encoding == 'base64'
        let opened = binary ? await d.view.open(at(d, path)) : null
        let bytes = binary ? null : await d.view.read(at(d, path))
        if (!bytes && !opened) {
          let draft = selectedDraft(d)
          let paths = own(Object.keys(d.files))
          let pages = path == 'index.html' && paths.length
            ? entryPages(
              (await configured((p) => d.view.read(at(d, p)))).config,
              paths,
            )
            : []
          let guide = styleGuideRead('GET', `/${path}`)
          let next = guide
            ? 'This call opens the app’s style guide, which can be generated from its styles.\napp_preview ' +
              JSON.stringify({
                space: space.slug,
                app: app.slug,
                path: 'style-guide/',
                draft: d.of?.eid ?? null,
                screenshot: false,
              }) + '\n'
            : pages.length
            ? `Read ${pages.slice(0, 5).join(', ')} for an existing page.\n`
            : draft == NEW && !paths.length
            ? 'A write opens the new draft and saves its first file.\n'
            : ''
          let create = {
            space: space.slug,
            app: app.slug,
            draft: draft ?? NEW,
            op: 'write',
            path,
            content: '<file text>',
          }
          throw new CallError(
            'missing',
            missing(d, path, undefined, create),
            next.trimEnd() || undefined,
          )
        }
        if (opened) {
          let offset = args.offset as number | undefined
          let retry = (offset: number) =>
            'app_files ' + JSON.stringify({
              space: space.slug,
              app: app.slug,
              draft: selectedDraft(d) ?? NEW,
              op: 'read',
              path,
              encoding: 'base64',
              offset,
            })
          let tooLarge = () =>
            new CallError(
              'limit',
              'A base64 read can hold at most 1 MiB.',
              `${path} is ${opened.size} bytes. Read its first byte range with ${
                retry(0)
              }. ` +
                'Continue with each returned next_offset and join the decoded bytes.',
            )
          if (offset == null && opened.size > FILE_BYTES) throw tooLarge()
          if (offset != null && offset >= opened.size) {
            throw refuse(
              'arguments',
              `Offset ${offset} is outside ${path} (${opened.size} bytes). Start with ${
                retry(0)
              }.`,
            )
          }
          let end = Math.min(opened.size, (offset ?? 0) + FILE_BYTES)
          let data = await heldUpTo({
            size: end - (offset ?? 0),
            stream: await opened.read(
              offset == null ? undefined : { from: offset, to: end - 1 },
            ),
          }, FILE_BYTES)
          if (!(data instanceof Uint8Array)) {
            await data.stream.cancel()
            throw tooLarge()
          }
          return {
            text: `Read ${path} as base64 (${size(data.byteLength)}).` +
              (offset != null && end < opened.size
                ? ` Continue with ${retry(end)}.`
                : ''),
            space,
            value: {
              base64: base64(data),
              size: data.byteLength,
              ...offset == null ? {} : {
                offset,
                sha: d.files[path],
                total_size: opened.size,
                next_offset: end < opened.size ? end : null,
              },
              version: app.version ?? 0,
            },
            ...await outside({ [path]: d.files[path] })
              ? { heard: true as const }
              : {},
          }
        }
        let { text: said, value, images } = await glance(path, bytes!)
        return {
          text: said,
          space,
          value: { version: app.version ?? 0, ...value },
          ...images ? { images } : {},
          ...await outside({ [path]: d.files[path] })
            ? { heard: true as const }
            : {},
        }
      }
      // The releases' own words come with it: what the agents before this one
      // changed and why, so it builds on them rather than over them.
      if (op == 'read') {
        around().catch(() => {})
        let [d, all] = await Promise.all([draft(), ctx.dir.deployNotes(app)])
        let asked = [...list(args.path, 'path'), ...list(args.paths, 'paths')]
          .map(named)
        let paths = asked.length ? asked : own(Object.keys(d.files)).sort()
        let read = await peruse(paths, (path) => d.view.open(at(d, path)))
        let version = app.version ?? 0
        let said = noted(all)
        return {
          text: [perusal(read, version), recent(said)].filter(Boolean)
            .join('\n\n'),
          space,
          value: {
            files: read.files.map(({ path, sha, size }) => ({
              path,
              sha,
              size,
            })),
            unread: read.unread,
            version,
            releases: releases(said),
          },
          ...await outside(
              Object.fromEntries(read.files.map((f) => [f.path, f.sha])),
              said,
            )
            ? { heard: true as const }
            : {},
        }
      }
      if (op == 'delete') {
        let path = named(filePath(args.path))
        // A delete takes bytes away like a write does, so it keeps them the
        // same way: the file's last write stays in its history the moment it
        // stops being a file, and op restore brings it back (T-34508). One
        // sent again after it landed finds the draft's own delete and says so.
        let { value: gone, draft: into, drafts: open } = await modifying(
          blobs,
          ctx.dir,
          space,
          app,
          who,
          (d, _app, attempt) => Promise.resolve(deleting(d, path, attempt)),
          watching(ctx.env, space, app, ctx.person),
          asked,
        )
        if (!who.administrative) scheduleUse(ctx.env, app.eid)
        return {
          text: `${gone ? 'deleted' : 'already deleted'} ${path} — ` +
            `app_files(app: '${app.slug}', op: 'restore', path: '${path}') ` +
            'brings it back; staged for app_deploy' +
            landedIn(app, who, into, open),
          space,
          value: { draft: into },
        }
      }
      // What this file has been (T-34508): what each write to it the app
      // keeps took away, newest first, each a sha whose bytes are still
      // stored. `now` is at the top because "what is there this second" is
      // half of what somebody reading a history is trying to work out.
      if (op == 'history') {
        let path = named(filePath(args.path))
        let [d, all] = await Promise.all([
          draft(),
          history(ctx.dir, app, path),
        ])
        let now = d.files[path] ?? null
        let gone = replaced(all)
        let sized = sizes(blobs, all)
        let name = async (by: string | null) =>
          (by && await ctx.dir.nameAt(by)) || by || 'someone'
        return {
          text: [
            `${path} in ${space.slug}/${app.slug}:`,
            now
              ? `now — ${await sized(now, true)}sha256 ${now}`
              : 'now — no file there',
            ...await Promise.all(
              gone.map(async (w) =>
                `- until ${w.at} — ${await sized(
                  w.sha,
                )}sha256 ${w.sha}, by ${await name(w.by)}`
              ),
            ),
            gone.length
              ? `app_files(app: '${app.slug}', op: 'restore', path: ` +
                `'${path}') puts back the newest of those; sha or at names ` +
                'another'
              : 'Nothing has replaced it, so there is nothing to put back.',
          ].join('\n'),
          space,
          value: { now, replaced: gone },
        }
      }
      // And putting one back, as a new write naming the sha it held, so what
      // it replaces is kept in turn and a restore can be undone by another.
      // No bytes move: they are already at their address.
      // Going back, with no path named: every file the app's newest standing
      // write changed returns to what it replaced, as one write.
      if (
        op == 'restore' && args.path == null && args.sha == null &&
        args.at == null
      ) {
        // Going back walks the writes released and this draft's own, never
        // another open draft's.
        let [rows, of] = await Promise.all([ctx.dir.written(app), mine()])
        let others = new Set(
          (await drafts()).filter((o) => o.eid != of?.eid).map((o) => o.eid),
        )
        let back = goingBack(
          rows.filter((w) => !w.draft || !others.has(w.draft)),
        )
        if (!back) {
          throw refuse(
            'missing',
            `nothing to go back to in ${space.slug}/${app.slug} — no write ` +
              'it keeps still stands',
          )
        }
        for (let change of back.changes) {
          if (change.sha) {
            change.sha = await keptFile(ctx.env, rows, change.path, change.sha)
          }
        }
        let gone = (await Promise.all(
          back.changes.map(async (c) =>
            c.sha && !await blobs.has(addressed(c.sha)) ? [c.path] : []
          ),
        )).flat()
        if (gone.length) {
          throw refuse(
            'missing',
            `the bytes ${gone.join(', ')} held before ${back.at} are no ` +
              'longer kept — the history goes back 30 days',
          )
        }
        let { config, draft: into, drafts: open } = await drafted(
          ctx.env,
          space,
          app,
          who,
          back.changes,
          heldBy(of),
        )
        let where = placing(ctx, space, app, config)
        return {
          text: `went back past the write of ${back.at}: ` +
            back.changes.map((c) =>
              c.sha
                ? `${c.path} → ${where(c.path)}, sha256 ${c.sha}`
                : `${c.path} removed`
            ).join('; ') +
            '. This is itself a write; op restore with no path again goes ' +
            'back one more. Staged for app_deploy.' +
            landedIn(app, who, into, open),
          space,
          value: { draft: into },
        }
      }
      if (op == 'restore') {
        let path = named(filePath(args.path))
        let [d, all] = await Promise.all([
          draft(),
          history(ctx.dir, app, path),
        ])
        let now = d.files[path] ?? null
        let gone = replaced(all)
        if (!all.length) {
          throw refuse(
            'missing',
            `no history for ${path} in ${space.slug}/${app.slug} — nothing ` +
              'has replaced it, so what is there is what there has been',
          )
        }
        let { then, want } = restoring(all, now, {
          ...args.at != null ? { at: when(text(args.at, 'at')).getTime() } : {},
          ...args.sha != null ? { sha: text(args.sha, 'sha') } : {},
        })
        if (!want) {
          throw refuse(
            'missing',
            args.sha != null
              ? `no ${args.sha} in ${path}'s history — op history lists what ` +
                'it keeps'
              : args.at != null && then === undefined
              ? `${path} has not been written since ${args.at}, so what is ` +
                'there is already what it was then'
              : args.at != null
              ? `there was no file at ${path} at ${args.at} — op delete ` +
                'removes it'
              : `nothing has replaced ${path} in ${space.slug}/` +
                `${app.slug}, so what is there is what there has been`,
          )
        }
        want = await keptFile(ctx.env, all, path, want)
        if (!await blobs.has(addressed(want))) {
          throw refuse(
            'missing',
            `${path}'s bytes ${want} are no longer kept — the history goes ` +
              'back 30 days',
          )
        }
        let until = gone.find((w) => w.sha == want)?.at
        let { config, draft: into, drafts: open } = await drafted(
          ctx.env,
          space,
          app,
          who,
          [{
            path,
            sha: want,
            size: all.find((w) => w.sha == want)?.size ?? null,
          }],
          heldBy(d.of),
        )
        let where = placing(ctx, space, app, config)
        return {
          text:
            `put ${path} back to ${
              until ? `what it was until ${until}` : `sha256 ${want}`
            } → ${
              where(path)
            }, sha256 ${want}. This is itself a write, so op ` +
            'history now has the bytes it replaced. Staged for app_deploy.' +
            landedIn(app, who, into, open),
          space,
          value: { draft: into },
        }
      }
      // A read-modify-write of one file, in one call: the loop an agent that
      // miscounted a bracket in a 46 KB file had no cheap way to run.
      if (op == 'patch') {
        let list = edits(args)
        let d = await draft()
        // The draft its edits were read from is the one they land in.
        let held = heldBy(d.of)
        let paths = [...new Set(list.map((e) => e.path))]
        let texts: Record<string, string> = Object.create(null)
        await Promise.all(paths.map(async (p) => {
          let was = await d.view.read(at(d, p))
          if (was) texts[p] = decoded(was)
        }))
        let done = patching(texts, list, {
          batch: args.edits != null,
          missing: (path, where) => missing(d, path, where),
        })
        let sent = paths.map((path) => ({
          path,
          bytes: new TextEncoder().encode(done.texts[path]),
        }))
        // Every file the edits touched, in one write to the draft.
        let { paths: wrote, config, draft: into, drafts: open } = await wroteAt(
          ctx.env,
          space,
          app,
          who,
          sent,
          c,
          held,
        )
        let where0 = landedIn(app, who, into, open)
        let where = placing(ctx, space, app, config)
        let each = await Promise.all(
          sent.map(async (f, i) =>
            `${wrote[i]} → ${where(wrote[i])} — ${
              stored(wrote[i], f.bytes, await digest(new Uint8Array(f.bytes)))
            }`
          ),
        )
        if (list.length == 1) {
          let { hits } = done.results[0]
          return {
            text: `patched ${each[0]}${
              hits > 1 ? ` (${hits} matches)` : ''
            }; staged for app_deploy${where0}`,
            space,
            value: { draft: into },
          }
        }
        return {
          text: `patched ${
            done.results.reduce((n, r) => n + r.hits, 0)
          } places in ${sent.length} ` +
            `file${sent.length == 1 ? '' : 's'}:\n` +
            done.results.map(({ path, line, hits }, i) =>
              `edits[${i}] ${path}: ${
                hits > 1 ? `${hits} matches, first at ` : ''
              }line ${line}`
            )
              .join('\n') +
            '\n' + each.join('\n') + '\nStaged for app_deploy.' + where0,
          space,
          value: {
            edits: done.results.map(({ path, line }) => ({ path, line })),
            draft: into,
          },
        }
      }
      // A library vendored, rather than a minified file transcribed by hand.
      if (op == 'fetch') {
        let path = filePath(args.path)
        let got = await c.time('fetch', () => fetched(text(args.url, 'url')))
        let bytes = await heldUpTo(got.body, PIECE)
        let pinned = bytes instanceof Uint8Array ? null : await c.time(
          'pin',
          () => streamedTo(prefixed(r2RawObjects(ctx.env.BLOBS), SHA), bytes),
        )
        let { paths: [p], config, draft: into, drafts: open } = pinned
          ? await wrotePinned(
            ctx.env,
            space,
            app,
            who,
            [{
              path: path.replace(/^\/+/, ''),
              sha: pinned.sha,
              size: pinned.size,
            }],
            c,
            asked,
          )
          : await wroteAt(
            ctx.env,
            space,
            app,
            who,
            [{ path, bytes: bytes as Uint8Array }],
            c,
            asked,
          )
        let sha = pinned?.sha ?? await digest(bytes as Uint8Array<ArrayBuffer>)
        let where = placing(ctx, space, app, config)
        return {
          // The integrity hash so a page that goes on loading this from a
          // CDN can be pinned to the very bytes we got; the mime is what the
          // response claimed, and mimeOf(path) is what the app will serve.
          text:
            `fetched ${args.url} → ${where(p)} — ${
              stored(p, pinned?.size ?? bytes as Uint8Array, sha)
            }${got.mime ? `, ${got.mime}` : ''}, integrity sha256-${sri(sha)}` +
            (mimeOf(p) == 'application/octet-stream'
              ? ' — the app serves it as application/octet-stream; give the ' +
                'path a known extension to serve it as anything else'
              : '') +
            '; staged for app_deploy' + landedIn(app, who, into, open),
          space,
          value: { draft: into },
        }
      }
      let single = () => ({
        path: filePath(args.path),
        bytes: bytesOf(args),
      })
      let shared = batch.length || args.path == null ? batch : [single()]
      if (fan.length > 1) {
        return await fannedOut(
          ctx,
          space,
          app,
          who,
          shared,
          fan,
          c,
          id == NEW ? NEW : asked,
        )
      }
      let sent = fan.length
        ? [
          ...new Map([...shared, ...fan[0]].map((f) => [named(f.path), f]))
            .values(),
        ]
        : shared.length
        ? shared
        : [single()]
      let { paths, config, already, draft: into, drafts: open } = await wroteAt(
        ctx.env,
        space,
        app,
        who,
        sent,
        c,
        asked,
      )
      // What landed, per file: the measurement the caller checks its own
      // transcription against. A file the draft already held as sent was not
      // sent again, so a write cut off and sent again says what had landed.
      let there = new Set(already)
      let each = await Promise.all(
        sent.map(async (f, i) =>
          stored(paths[i], f.bytes, await digest(new Uint8Array(f.bytes))) +
          (there.has(paths[i]) ? ', already there' : '')
        ),
      )
      let where = placing(ctx, space, app, config)
      return {
        text: (paths.length == 1
          ? `${there.size ? 'already had' : 'wrote'} ${paths[0]} → ${
            where(paths[0])
          } — ${each[0]}; staged for app_deploy`
          : `wrote ${
            there.size ? `${paths.length - there.size} of ` : ''
          }${paths.length} files → ${url(space, app, ctx.env)}` +
            (there.size
              ? ` (the draft already held ${there.size} of them as sent)`
              : '') +
            ':\n' +
            paths.map((p, i) =>
              `${p}${where.dir ? ` → ${where(p)}` : ''} — ${each[i]}`
            ).join('\n') +
            '\nStaged for app_deploy.') + landedIn(app, who, into, open),
        space,
        value: {
          wrote: paths.filter((p) =>
            !there.has(p)
          ),
          already,
          draft: into,
        },
      }
    }),
  }),
  // The workbench (sandbox.ts, T-34264): the machine tools, and shipping
  // what they built. They are here rather than in a tier of their own because
  // they are the platform's verbs like the rest: an owner or editor of the
  // space calls them, the Operator calls them, and a person's own agent calls
  // them over the connector.
  ...SANDBOX,
  {
    name: 'attachment_read',
    readOnly: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        attachment: ATTACHMENT,
        encoding: {
          type: 'string',
          enum: ['utf8', 'base64'],
          description: 'Read text as UTF-8, or original file bytes as base64.',
        },
      },
      required: ['attachment'],
    },
    run: async (ctx, args) => {
      let { space, who } = await inSpace(ctx, args, true)
      let bytes = await attachmentBytes(
        ctx.env,
        space,
        text(args.attachment, 'attachment'),
        who,
      )
      return {
        text: `Read ${bytes.byteLength} bytes${
          args.encoding == 'base64' ? '' : ' of UTF-8 text'
        }.`,
        space,
        value: args.encoding == 'base64'
          ? { base64: base64(bytes) }
          : { text: attachmentText(bytes) },
      }
    },
  },
  {
    name: 'sandbox_ship',
    destructive: true,
    openWorld: true,
    outlasts: sandboxJob,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        app: APP,
        draft: str(
          'the draft id from app_files, or new to open one. Omit for this ' +
            "conversation's latest draft, then the newest draft you opened",
        ),
        paths: {
          type: 'array',
          items: str(
            'a file, folder or glob in the sandbox, e.g. dist or ' +
              'pkg/*.wasm',
          ),
          description: 'what to copy into the app: a folder copies the ' +
            'files inside it, and a file or glob match lands under its own ' +
            'name, keeping the folders below the one its matches share',
        },
        into: str(
          'a folder of the app to copy into, e.g. dist; left out, the ' +
            'files land at the app root',
        ),
        replace: {
          type: 'boolean',
          description: 'with into: the folder then holds exactly what this ' +
            'ships, and each file in it the build no longer makes is ' +
            "deleted (kept in its history), so an earlier build's hashed " +
            'files do not pile up',
        },
      },
      required: ['app', 'paths'],
    },
    run: async (ctx, args) => {
      let destination = await inApp(ctx, args, true)
      let { space, app, who } = destination
      let asked = list(args.paths, 'paths').map(sandboxPath)
      if (!asked.length) {
        throw refuse('arguments', 'paths: at least one file to copy in')
      }
      let into = args.into == null ? '' : appFolder(text(args.into, 'into'))
      let replace = args.replace === true
      if (replace && !into) {
        throw refuse(
          'arguments',
          'replace: needs into, the folder of the app the build replaces',
        )
      }
      let c = ctx.clock ?? clock()
      let named = anew(draftArg(args), ctx.call)
      let target = await shipping(
        ctx.dir,
        app,
        await draftsOf(ctx.dir, app),
        who,
        named,
      )
      let { files, blobs } = await bench(
        ctx,
        space,
        async ({ provider, ref }) => {
          ctx.doing?.('the sandbox is exporting files')
          // One listing expands every glob and walks every folder at once, so
          // a whole build costs one command rather than one per path.
          let found = await provider.exec(ref, listing(asked))
          let landings = landed(asked, found.stdout, into)
          if (!landings.length) {
            throw refuse(
              'missing',
              `nothing in the sandbox matches ${asked.join(', ')} — ` +
                'sandbox_shell `ls` to see what the commands left',
            )
          }
          let pins = pinning(r2RawObjects(ctx.env.BLOBS), PIECE, true)
          let files: Change[] = []
          let blobs = []
          let upload: ReturnType<typeof shipBlob> | undefined
          // A file two paths both named is read once and lands at each.
          for (let [from, to] of groupBy(landings, (l) => l.from)) {
            let bytes = await provider.open(ref, from)
            let path = to[0].to
            try {
              if (bytes.size > SHIP_DRAFT_LIMIT) {
                let put = await (upload ??= shipBlob(ctx, destination))
                let blob = await put(bytes, path)
                blobs.push(...to.map(({ to: path }) => ({ path, ...blob })))
              } else {
                let held = await heldUpTo(bytes, SHIP_DRAFT_LIMIT)
                if (!(held instanceof Uint8Array)) {
                  await held.stream.cancel()
                  throw new Error(`sandbox file grew during export: ${from}`)
                }
                if (held.byteLength != bytes.size) {
                  throw new Error(
                    `sandbox file changed length during export: ${from}`,
                  )
                }
                let pinned = await pins.pin({ path, bytes: held })
                files.push(...to.map(({ to: path }) => ({ ...pinned, path })))
              }
            } finally {
              if (!bytes.stream.locked) {
                await bytes.stream.cancel().catch(
                  () => {},
                )
              }
            }
          }
          await pins.pinned()
          return { files, blobs }
        },
      )
      let kept = blobs.map(({ path, bytes, url }) =>
        `${path} (${size(bytes)}) → ${url}`
      )
      let stored = kept.length
        ? `Stored in the app's blob storage (over 32 MiB): ${kept.join(', ')}.`
        : ''
      if (!files.length && !replace) {
        return {
          text: stored,
          value: { draft: target?.eid ?? null, blobs },
          space,
        }
      }
      ctx.doing?.('the files are being staged in the app draft')
      let { paths, already, draft, drafts, gone } = await wrotePinned(
        ctx.env,
        space,
        app,
        who,
        files,
        c,
        target?.eid ?? named,
        replace ? into : undefined,
      )
      // A ship cut off and sent again puts up only what had not landed, and
      // says so.
      return {
        text:
          `shipped ${paths.length} ${paths.length == 1 ? 'file' : 'files'} → ${
            url(space, app, ctx.env)
          }: ${paths.join(', ')}${
            already.length
              ? `; ${already.length} of them the draft already held as built, ` +
                `so they did not go up again: ${already.join(', ')}`
              : ''
          }${
            gone.length
              ? `; deleted ${gone.length} the build no longer makes: ${
                gone.join(', ')
              }`
              : ''
          }; staged for app_deploy` + landedIn(app, who, draft, drafts) +
          (stored ? `\n${stored}` : ''),
        value: { draft, ...blobs.length ? { blobs } : {} },
        space,
      }
    },
  },
  {
    name: 'app_deploy',
    resumablePreparation: true,
    // A compile in a cold container, or again under a compiler rollout, can
    // take longer than a client waits (outlast.ts, T-141686). A call joins
    // only a release asked with the same arguments: one naming another draft,
    // base or confirm is a release of its own, which waits its turn
    // (versions.ts `TURN`) and answers for itself.
    outlasts: (args, ctx) => ({ key: runOf(args, ctx) }),
    // The two examples the code owns, said in its words (tools.yml
    // `app_deploy`): a vocab.json's component and its tool, so the sentence
    // follows the example rather than keeping a copy of it.
    slots: { vocab: EXAMPLE, tools: TOOLS_EXAMPLE },
    destructive: true,
    openWorld: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        app: APP,
        reload: { type: 'string', enum: ['optional', 'required'] },
        repair_vocab: str(
          'platform admin only: the missing vocab.json, applied to live files with base',
        ),
        clean_page_links: {
          type: 'string',
          enum: ['report', 'release'],
          description:
            'Platform admin only. Report obsolete internal page links or release their replacements over the named live base.',
        },
        base: {
          ...SAFE_NONNEGATIVE,
          description:
            'the live version these files were made on, from app_files; 0 before the first deploy',
        },
        confirm: {
          type: 'boolean',
          description:
            'release from a stale base after reviewing what it would remove or replace',
        },
        message: {
          type: 'string',
          pattern: '\\S',
          description:
            'Optional full Git commit message. Describe what changed and why in ' +
            'the person’s terms. If omitted, the release summarizes the file changes.',
        },
        draft: str(
          'the id of the draft to release, from app_files. Left out, this ' +
            "conversation's own draft, else your one open draft; the app's " +
            'other drafts stay open',
        ),
        rows: {
          type: 'string',
          enum: ['none', 'all'],
          description:
            "which rows the draft's preview wrote merge into the live app: " +
            'none (the default) releases only its files and keeps them on ' +
            "the draft's branch; all merges them. With rows: all, draft may " +
            'name a draft already released, to merge the rows it left',
        },
      },
      required: ['app'],
      if: { required: ['repair_vocab'] },
      then: { properties: { base: SAFE_POSITIVE }, required: ['base'] },
    },
    run: async (ctx, args) => {
      // Keep the call for recovery without allowing a resend to pick a new
      // draft or do any of the release's writes a second time.
      await ctx.beforeEffect?.()
      if (args.repair_vocab != null) return await repairVocab(ctx, args)
      if (args.clean_page_links != null) return await cleanLinks(ctx, args)
      let c = ctx.clock ?? clock()
      let { space, app, who, store } = await c.time(
        'inApp',
        () => inApp(ctx, args, true, false, 'first-deploy'),
      )
      let reload = args.reload as Reload | undefined
      if (reload != null && reload != 'optional' && reload != 'required') {
        throw refuse('invalid', 'reload must be optional or required')
      }
      let base = args.base
      if (base != null && !integerIn(base, SAFE_NONNEGATIVE)) {
        throw refuse('invalid', 'base must be a nonnegative integer version')
      }
      if (args.confirm != null && typeof args.confirm != 'boolean') {
        throw refuse('invalid', 'confirm must be a boolean')
      }
      let rows = (args.rows ?? 'none') as Rows
      if (rows != 'none' && rows != 'all') {
        throw refuse('invalid', 'rows must be none or all')
      }
      // A released draft whose preview rows its release left on the branch
      // is named to merge them, and nothing is released.
      let named = draftArg(args)
      let kept = named && named != NEW
        ? await ctx.dir.draftRows(app, named)
        : null
      if (kept) {
        if (rows != 'all') {
          throw refuse(
            'arguments',
            `draft ${named} was released as v${kept.version}; the ` +
              `${plural(kept.rows, 'row')} its preview wrote ` +
              `${kept.rows == 1 ? 'stays' : 'stay'} on its branch: rows: ` +
              `'all' merges ${them(kept.rows)} into the live app`,
          )
        }
        let { keptMerged } = await import('./draft-merge.ts')
        let m = await keptMerged(ctx.env, ctx.dir, space, app, kept, who)
        return {
          text: `no version of ${space.slug}/${app.slug} was released; ` +
            `of the rows released draft ${named}'s preview left on its ` +
            'branch:' +
            (mergedSaid(m) || '\nnothing was left to merge'),
          space,
          value: {
            deployed: false,
            draft: named,
            merged: m.merged,
            conflicts: m.conflicts.length,
          },
        }
      }
      let message = args.message === undefined
        ? undefined
        : releaseMessage(args.message, 'message')
      paused(ctx, space)
      let retry = deployDraftCall(space, app, {
        base,
        confirm: args.confirm,
        reload,
        message: args.message,
        rows: args.rows,
      })
      // Which draft it releases is read while the release reacquires its
      // caller (`released`), since neither waits on the other.
      let draft = draftsOf(ctx.dir, app).then(async (drafts) => {
        if (
          named && named != NEW && !drafts.some((draft) => draft.eid == named)
        ) {
          throw await closedDeployDraft(
            ctx.dir,
            app,
            named,
            retry,
            drafts,
          )
        }
        return releasing(app, drafts, who, retry, named, ctx.env.CLOCK)
      })
      draft.catch(() => {})
      let { version, said, serves, review } = await released(
        ctx,
        space,
        app,
        who,
        store,
        {
          reload,
          base: base as number | undefined,
          confirm: args.confirm as boolean | undefined,
          message,
          draft,
          rows,
          releaseEid: ctx.beforeEffect && ctx.call
            ? deployReceipt(ctx.call)
            : undefined,
          holder: ctx.call && deployHolder(ctx.call),
          // It outlasts its caller (outlast.ts), so it can wait its turn.
          patience: TURN,
        },
      )
      if (review) {
        return {
          text:
            `${space.slug}/${app.slug} is live at v${version}; base v${review.base} is behind. ` +
            'The draft was kept; no version was deployed.' +
            `\nWould remove: ${review.removed.join(', ') || '(none)'}` +
            `\nWould replace: ${review.replaced.join(', ') || '(none)'}` +
            '\nReview these files, then repeat app_deploy with the same base and confirm: true to release them.',
          space,
          value: { deployed: false, ...review },
        }
      }
      if (version == 1) {
        step(ctx.env, 'first_deploy', undefined, await stepper(ctx))
      }
      return deployedAnswer(
        ctx,
        space,
        app,
        version,
        (await draft)?.eid,
        said,
        serves,
      )
    },
    recover: async (ctx, args) => {
      let call = ctx.call
      if (!call || args.repair_vocab != null || args.clean_page_links != null) {
        return
      }
      ctx.buildApp = true
      let { space, app, who } = await inApp(ctx, args, true)
      let release = await ctx.dir.deployReceipt(app, deployReceipt(call))
      // No release committed: the run died, and a fence it held would keep
      // the next release waiting until it is abandoned.
      if (!release) {
        await unheld(ctx.dir, space, app, deployHolder(call), who)
        return
      }
      return deployedAnswer(
        ctx,
        space,
        app,
        release.version,
        release.draft,
        '\nRecovered from the release history after a restart.' +
          (args.rows == 'all'
            ? ' The release committed, but this does not confirm the draft rows were merged.'
            : ''),
      )
    },
  },
  // Bulk data that is not seed data (T-34392). The seed is the app's first
  // furniture and runs once; this is the same reading of the same files, asked
  // for on purpose, whenever a dataset needs to go in.
  {
    name: 'store_load',
    // It overwrites rows already there in place; store_restore is the way
    // back, and a way back does not make an overwrite safe to call unasked.
    destructive: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        app: APP,
        path: str(
          'the file to load (data/cities.json, data/cities.csv) or a ' +
            'folder, which loads every *.json and *.csv under it',
        ),
        as: str(
          'for a CSV: the component one row becomes, "city", or a platform ' +
            'component such as "task". Its properties are the headers',
        ),
        map: {
          type: 'object',
          additionalProperties: { type: 'string' },
          description:
            'headers that do not match a property, renamed: {"Serves how ' +
            'many": "serves"}. A header that already matches needs no entry',
        },
        part: {
          ...SAFE_POSITIVE,
          description:
            'where a load written in parts goes on, counting from 1: the ' +
            'part an earlier answer named. Leave it out to start at the ' +
            'beginning',
        },
        draft: str(
          'the id of the draft the file is read from; left out, this ' +
            "conversation's own draft over the live files",
        ),
      },
      required: ['app', 'path'],
    },
    run: async (ctx, args) => {
      let { space, app, who, store } = await inApp(ctx, args, true)
      let path = text(args.path, 'path')
      let from = args.part == null ? 1 : Number(args.part)
      if (!integerIn(from, SAFE_POSITIVE)) {
        throw refuse('arguments', `part: ${args.part} — a whole number from 1`)
      }
      let draft = await drafting(
        r2RawObjects(ctx.env.BLOBS),
        ctx.dir,
        app,
        await guessed(
          ctx.dir,
          app,
          await draftsOf(ctx.dir, app),
          who,
          draftArg(args),
        ),
      )
      let files = await texts(
        draft.view,
        `${draft.root}/`,
        own(Object.keys(draft.files)).filter((p) => asked(path, p)),
      )
      if (!files.length) {
        throw refuse(
          'missing',
          noFile(path, own(Object.keys(draft.files)), app.slug),
        )
      }
      let cut = parts(loaded(
        files,
        args.as == null ? undefined : await sheetOf(
          store,
          text(args.as, 'as'),
          mapping(args.map),
          ctx.env,
        ),
      ))
      if (from > Math.max(cut.length, 1)) {
        throw refuse(
          'arguments',
          `part: ${from} — ${path} is ${cut.length} part${
            cut.length == 1 ? '' : 's'
          }`,
        )
      }
      // One batch is one transaction, and a store answers nothing else while
      // it writes one, so a load bigger than a part is written a part at a
      // time (seed.ts `parts`, `loadParts`), and the answer says so.
      let { wrote: all, last } = await loadParts(
        cut,
        from,
        applying(store, await byCaller(ctx, who)),
      )
      let names = [...new Set(all.map((s) => s.file))]
      let of = cut.length < 2
        ? ''
        : last < cut.length
        ? ` — ${span(from, last)} of ${cut.length}; part: ${last + 1} goes on`
        : from == 1
        ? `, in ${cut.length} parts`
        : ` — ${span(from, last)} of ${cut.length}, the rest of it`
      return {
        text: `loaded ${all.length} ${
          all.length == 1 ? 'entity' : 'entities'
        } into ${space.slug}/${app.slug} from ${
          names.length > 6 ? `${names.length} files under ${path}` : (
            names.join(', ') || path
          )
        }${of}`,
        space,
      }
    },
  },
  {
    name: 'app_versions',
    readOnly: true,
    input: {
      type: 'object',
      properties: { space: SPACE, app: APP },
      required: ['app'],
    },
    run: async (ctx, args) => {
      let { space, app } = await inApp(
        ctx,
        args,
        false,
        appAdminStanding('app_versions', args),
      )
      let [all, moves] = await Promise.all([
        ctx.dir.deployIndex(app),
        ctx.dir.switches(app),
      ])
      if (!all.length) {
        return {
          text: `${space.slug}/${app.slug} has not been deployed`,
          space,
        }
      }
      let page = all.slice(0, KEEP)
      let bases = page.map((v, i) => deployedOver(all, moves, v) ?? all[i + 1])
      let shown = [...new Set([...page, ...bases])]
        .filter((v): v is typeof all[number] => !!v)
      let numbers = new Map(all.map((v) => [v.eid, v.version]))
      // Who moved it, as the person reads it: "you", or the name they go by
      // here, or an agent's for its person (stamps.ts `writers`). An eid is
      // nobody's name.
      let [whole, writers] = await Promise.all([
        ctx.dir.deploysAt(shown),
        ctx.dir.writers(
          moves.flatMap((m) => m.switched?.by ? [String(m.switched.by)] : []),
        ),
      ])
      let clauses = await versionChanges(
        ctx,
        page.map((at, i) => [
          bases[i] ? whole.get(bases[i].eid)! : null,
          whole.get(at.eid)!,
        ]),
      )
      let movers = new Map(writers)
      if (ctx.person && movers.has(ctx.person)) movers.set(ctx.person, 'you')
      // The newest KEEP, and the count says how many there are: an app keeps
      // every version it ever deployed (versions.ts), so the list is a page
      // and the older ones are still there to roll back to by number.
      return {
        text: [
          `${space.slug}/${app.slug}: ${all.length} ${
            all.length == 1 ? 'version' : 'versions'
          }${all.length > KEEP ? `, newest ${KEEP}` : ''}`,
          // Each says what it changed over the version it went out over,
          // which a deploy after a rollback makes older than the number below.
          ...page.map((at, i) => {
            let v = whole.get(at.eid)!
            let over = deployedOver(all, moves, at)
            return `- v${v.version}${
              v.version == app.version ? ' (live)' : ''
            }${v.version == app.published?.version ? ' (offered)' : ''}${
              v.at ? ` ${v.at}` : ''
            } — ${clauses[i]}${
              over && over != all[i + 1] ? ` (over v${over.version})` : ''
            }${v.commit ? ` [${v.commit}]` : ''}${
              v.message ? `\n${indented(v.message)}` : ''
            }`
          }),
          ...moves.sort((a, b) =>
            String(b.switched?.at).localeCompare(String(a.switched?.at))
          ).slice(0, KEEP).map((row) => {
            let move = row.switched!
            let to = `v${numbers.get(String(move.to))}`
            // A release made again where it stands (a recompile, a recovery)
            // moved nothing; "moved v22 → v22" reads as a puzzle.
            return (move.from == move.to
              ? `- ${to} released again`
              : `- moved ${
                move.from ? `v${numbers.get(String(move.from))}` : 'undeployed'
              } → ${to}`) +
              ` ${move.at}${
                move.by ? ` by ${movers.get(move.by) ?? 'someone'}` : ''
              }`
          }),
        ].join('\n'),
        space,
      }
    },
  },
  {
    name: 'app_rollback',
    destructive: true,
    openWorld: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        app: APP,
        version: {
          type: 'number',
          description:
            'the version to go back to, from app_versions; left out, the ' +
            'one the live version replaced when it went out',
        },
      },
      required: ['app'],
    },
    run: async (ctx, args) => {
      let { space, app, who, store } = await inApp(ctx, args, true, true)
      if (ctx.rollbackApp && ctx.rollbackApp != app.eid) {
        throw refuse(
          'access',
          'this recovery can only roll back the app that broke',
        )
      }
      let asked = args.version == null ? undefined : Number(args.version)
      // The versions by number, as app_versions counts them, and the two this
      // reads whole: an app keeps every deploy, and reading them all to put
      // one back grew with the app (T-5626). "Put it back" reads the
      // pointer's history beside them, which a named version needs none of.
      let [all, moves] = await Promise.all([
        ctx.dir.deployIndex(app),
        asked == null && app.version ? ctx.dir.switches(app) : [],
      ])
      let picked = backTo(all, moves, app.version ?? 0, asked)
      let wanted = [all.find((v) => v.version == app.version), picked]
      let whole = await ctx.dir.deploysAt(
        wanted.flatMap((v) => v ? [v] : []),
      )
      let [live, want] = wanted.map((v) => v && whole.get(v.eid))
      if (!want && asked == null) {
        throw refuse(
          'missing',
          `${space.slug}/${app.slug} has ${
            all.length ? 'only one deploy' : 'no deploys'
          } — there is nothing earlier to go back to`,
        )
      }
      if (!want) {
        throw refuse(
          'missing',
          `no v${args.version} of ${space.slug}/${app.slug} — it keeps ${
            all.slice(0, KEEP).map((v) => `v${v.version}`).join(', ') ||
            'none'
          }${all.length > KEEP ? ` and ${all.length - KEEP} older` : ''}`,
        )
      }
      // What serves now is the live version's files, and only an app whose
      // live version is not on record reads its release's index. Both sides
      // of what changed are read beside the release, which needs neither.
      let sides = Promise.all([
        live
          ? versionSource(ctx, live)
          : served(r2RawObjects(ctx.env.BLOBS), app, ctx.env),
        versionSource(ctx, want),
      ])
      sides.catch(() => {})
      let { version, said } = await released(
        ctx,
        space,
        app,
        who,
        store,
        { target: want, expectedVersion: app.version ?? undefined },
      )
      // What was left is kept, and the way to it is said, so the next agent
      // need not read app_versions to undo this one.
      let left = live && live.version != version
        ? `\nv${live.version} is kept: app_rollback(app: '${app.slug}', ` +
          `version: ${live.version}) brings it back. Saved data is ` +
          'untouched; store_restore is its way back.'
        : ''
      let [now, then] = await sides
      return {
        text: `put ${space.slug}/${app.slug} back to v${version}, live ` +
          `now: ${url(space, app, ctx.env)} — ${whatChanged(now, then)}` +
          left + said,
        space,
      }
    },
  },
  // The store's own way back (recover.ts, T-34507). It sits beside
  // app_rollback because the two are the same word said about the two halves an
  // app is made of: a rollback puts the files back, this puts the data back.
  {
    name: 'store_restore',
    // A restore overwrites the store's rows with an earlier moment. It
    // records where the store stood first, so restoring again undoes it, and
    // the same moment asked twice lands the same store.
    destructive: true,
    idempotent: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        app: APP,
        operator: {
          type: 'boolean',
          description:
            "true to put back the space's Operator instead of an app's " +
            'store: its tasks, comments, conversations and their lines, ' +
            'wake-ups, and whatever operator_remove removed. Only the ' +
            "space's owner may",
        },
        at: str(
          'the moment to put the store back to, within the last 30 days, ' +
            'e.g. 2026-09-06T14:20:00Z. Left out, this reports the window ' +
            'and the restores already made instead of restoring anything',
        ),
      },
    },
    run: async (ctx, args) => {
      let operator = args.operator != null && flag(args.operator, 'operator')
      let { space, of, name, store, again } = await restorable(
        ctx,
        args,
        operator,
      )
      let past = await ctx.dir.restores(of, operator)
      // What has been done to this store already, newest first — read before
      // and said after, so the answer to "what happened here" is the same
      // whether or not this call is the thing that happens.
      let story = past.length
        ? '\n\nPut back before:\n' +
          past.map((r) => `- ${r.at}: to ${r.to}`).join('\n')
        : ''
      if (args.at == null) {
        // Where it stands is asked even though the answer does not say the
        // bookmark: it is the one question that proves the back end offers
        // recovery at all, and a person told "any moment in 30 days" by a
        // store that cannot do it has been told a comfortable lie.
        await mark(store)
        return {
          text: `${name} can be put back to a moment after its first write ` +
            `since ${oldest().toISOString()} — the last 30 days. ` +
            'A moment before its first write has no history. ' +
            `${again}, at: '<moment>') does it, and nothing moves until you name one.` +
            story,
          space,
        }
      }
      let at = moment(text(args.at, 'at'))
      let done = await putBack(
        store,
        async (r) => {
          await stamp(ctx.env, {
            entities: recorded(
              operator ? { space: of.eid } : { app: of.eid },
              r,
            ),
          })
        },
        at,
        ctx.person,
        new Date(),
        !operator,
      )
      // Uploads made after `at` are named by no row now, though nothing
      // deleted them.
      if (!operator) await withdrew(ctx.env, of.eid)
      let when = at.toISOString()
      return {
        text:
          (operator
            ? `${name} is being put back to ${when}. It restarts to pick it up.`
            : `${name} was put back to ${when}. Kept ${done.orders} ` +
              `order${
                done.orders == 1 ? '' : 's'
              } along with payment records and buyer access.`) +
          ` To undo this restore, ${again}, at: '${done.at}').` + story,
        space,
      }
    },
  },
  {
    name: 'store_trace',
    readOnly: false,
    destructive: false,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        app: APP,
        next: TRACE_NEXT,
        rate: TRACE_RATE,
      },
      required: ['app', 'next'],
    },
    run: async (ctx, args) => {
      if (!await admin(ctx)) {
        throw refuse(
          'access',
          'platform admin required. Connect with a platform-admin account and retry store_trace.',
        )
      }
      let { space, store } = await inApp(ctx, args, true, true)
      let next = Number(args.next),
        rate = args.rate == null ? undefined : Number(args.rate)
      if (
        !integerIn(next, TRACE_NEXT) ||
        (rate != null && (!Number.isFinite(rate) ||
          rate < TRACE_RATE.minimum || rate > TRACE_RATE.maximum))
      ) {
        throw refuse(
          'arguments',
          `next must be ${TRACE_NEXT.minimum}..${TRACE_NEXT.maximum} and rate must be ${TRACE_RATE.minimum}..${TRACE_RATE.maximum}`,
        )
      }
      let value = await store.consume('/trace', async (response) => {
        let value = await response.json() as Record<string, unknown>
        if (!response.ok) {
          throw rejected(response.status, String(value.message ?? ''))
        }
        return value
      }, {
        method: 'POST',
        body: JSON.stringify({ next, rate }),
      }, KERNEL)
      return { text: '', value, space }
    },
  },
  storeInspection(false),
  storeInspection(true),
  {
    name: 'store_writes',
    readOnly: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        app: STORED_APP,
        seq: SAFE_POSITIVE,
        recent: { type: 'boolean' },
      },
      required: ['app'],
    },
    run: async (ctx, args) => {
      let { space, app, store } = await inspectsApp(ctx, args)
      let seq = args.seq == null ? undefined : Number(args.seq)
      if (seq != null && !integerIn(seq, SAFE_POSITIVE)) {
        throw refuse('arguments', 'seq must be a positive integer')
      }
      let rows = await inspectWrites(store, seq, args.recent === true)
      return {
        text: rows.length
          ? writesSaid(rows, seq != null)
          : `no kept writes in ${space.slug}/${app.slug}`,
        value: { writes: rows },
        space,
      }
    },
  },
  {
    name: 'store_retry',
    destructive: false,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        app: APP,
        seq: SAFE_POSITIVE,
      },
      required: ['app', 'seq'],
    },
    run: async (ctx, args) => {
      let { space, app, store } = await ownsApp(ctx, args)
      let seq = Number(args.seq)
      if (!integerIn(seq, SAFE_POSITIVE)) {
        throw refuse('arguments', 'seq must be a positive integer')
      }
      let rows = await retryWrite(store, seq)
      return {
        text: rows.length
          ? `in ${space.slug}/${app.slug}, write ${writesSaid(rows, true)}`
          : `write ${seq} applied in ${space.slug}/${app.slug}`,
        value: { writes: rows },
        space,
      }
    },
  },
  {
    name: 'store_effect_retry',
    destructive: false,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        app: APP,
        of: {
          type: 'string',
          minLength: 1,
          description: "a handler name (all its failed runs) or one run's id",
        },
      },
      required: ['app', 'of'],
    },
    run: async (ctx, args) => {
      let { space, app, store } = await ownsApp(ctx, args)
      let of = String(args.of)
      let retried = await retryEffects(store, of)
      return {
        text:
          `retried ${retried} failed run(s) of ${of} in ${space.slug}/${app.slug}`,
        value: { retried },
        space,
      }
    },
  },
  {
    name: 'app_set',
    destructive: true,
    idempotent: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        app: APP,
        slug: str('the new app slug (URL path segment), to move the app'),
        title: str('the new name'),
        access: ACCESS,
        home: {
          type: 'boolean',
          description:
            'true to make this app what <space>.yaks.app/ opens: it is ' +
            'served at that address, and its own /<app>/ redirects there; ' +
            'false to unset this app if it is currently the front page, leaving ' +
            'the space address to list apps a visitor may open. Does not ' +
            'unset another app that is the front page',
        },
        first: {
          type: 'array',
          items: { type: 'string' },
          description:
            'the path globs the front page handles before the apps that own ' +
            'them, e.g. ["/recipes/*", "/*/print"]; [] to route nothing ' +
            'first. Only the front page routes, so pass home: true with it ' +
            'unless this app is already the front page. The platform ' +
            "reserves /login, /connect, /mcp and every app's /api/ " +
            'endpoints, so a glob naming one is refused',
        },
        gallery: {
          type: 'boolean',
          description: 'true to submit this published app for ' +
            'https://yaks.app/gallery; it appears there once yaks.app ' +
            'approves it. false to remove it, or withdraw the submission, ' +
            'at once',
        },
        ...SKIP,
        screenshot: str(
          "an image among this app's uploads, for its gallery card and the " +
            `homepage examples: ${shotFrom()}. Only an owner may set it; ` +
            "'' clears it",
        ),
        theme_color: str(
          "the browser or status-bar colour around the app's installed " +
            'window, as CSS; a hex colour like #4c773e is safest. Unset, ' +
            "the platform's own colour is used",
        ),
        background_color: str(
          "the phone's splash-screen colour while the app opens, as CSS. " +
            "Unset, the platform's own colour is used",
        ),
        join: JOIN,
        sandboxed: {
          type: 'boolean',
          description: "for an app installed from someone else's release: " +
            'true runs it in a browser origin of its own, reaching only its ' +
            "own data; false lets it out to run like the space's own apps, " +
            'including a copy installed sandboxed because nobody reviewed ' +
            'its release. Only an owner can set it',
        },
        forget: FORGET,
      },
      required: ['app'],
    },
    run: async (ctx, args) => {
      let skip = await skipping(ctx, args)
      let { space, app, who } = await inApp(ctx, args, true, !!skip)
      let title = args.title == null ? null : titled(args.title)
      let to = args.slug == null ? null : fresh(args.slug, 'slug')
      let open = args.access == null ? null : access(args.access)
      if (
        (open == 'friends' || app.access == 'friends' && open) &&
        who.role != 'owner'
      ) {
        throw refuse('access', `not an owner of ${space.slug}`)
      }
      if (open && open != 'private' && app.preview) {
        throw refuse('access', HELD(app.preview.site))
      }
      let home = args.home == null ? null : flag(args.home, 'home')
      let drop = args.forget == null ? null : slug(args.forget, 'forget')
      // The globs are checked before anything is written or any file moves:
      // a refusal here has to leave the app exactly as it was (router.ts).
      let first = args.first == null ? null : globs(args.first, [META.app])
      let show = args.gallery == null ? null : flag(args.gallery, 'gallery')
      let image = args.screenshot == null
        ? null
        : args.screenshot == ''
        ? ''
        : text(args.screenshot, 'screenshot')
      let themeColor = args.theme_color == null
        ? null
        : color(args.theme_color, 'theme_color')
      let background = args.background_color == null
        ? null
        : color(args.background_color, 'background_color')
      let wall = args.sandboxed == null
        ? null
        : flag(args.sandboxed, 'sandboxed')
      if (
        title == null && to == null && open == null && home == null &&
        first == null && show == null && image == null && drop == null &&
        themeColor == null && background == null && wall == null &&
        args.join == null
      ) {
        throw refuse(
          'arguments',
          'nothing to change: pass title, slug, access, home, first, ' +
            'gallery, screenshot, theme_color, background_color, ' +
            'join, sandboxed, forget, or all',
        )
      }
      // Who may join is the space owner's, the way membership is: a join is
      // a seat in the app, which member_add gives.
      if (args.join != null && who.role != 'owner') {
        throw refuse('access', `not an owner of ${space.slug}`)
      }
      let join = args.join == null
        ? undefined
        : await joining(ctx, space, app, args.join)
      // Whether a copy is walled off from its space is the space owner's: what
      // letting it out costs is everything in the space
      // (@yaks/platform/installs).
      if (wall != null) {
        if (who.role != 'owner') {
          throw refuse('access', `not an owner of ${space.slug}`)
        }
        if (!app.installed) {
          throw refuse(
            'conflict',
            `${space.slug}/${app.slug} was not installed from anywhere — ` +
              "the space's own apps are never sandboxed",
          )
        }
      }
      // Letting an address go is the space owner's, the way the front page is:
      // what it costs is every link anybody was ever given to it, and an
      // editor writes the app rather than deciding what its addresses are.
      if (drop != null) {
        if (who.role != 'owner') {
          throw refuse('access', `not an owner of ${space.slug}`)
        }
        forgotten(app.slug, app.slugs, drop)
      }
      // Being shown is the space owner's, the way publishing is: an editor
      // writes the app, and putting it on our own front page is not that.
      if (show != null && who.role != 'owner') {
        throw refuse('access', `not an owner of ${space.slug}`)
      }
      if (image != null) {
        if (who.role != 'owner') {
          throw refuse('access', `not an owner of ${space.slug}`)
        }
        if (image == '' && onGallery(app) == 'listed' && show != false) {
          throw refuse(
            'conflict',
            'withdraw the gallery listing before clearing its screenshot',
          )
        }
        if (image) {
          let sha = shaOf(image)
          if (!sha) throw refuse('arguments', unshot(image, space, app))
          image = sha
          let bytes = await r2Objects(ctx.env.BLOBS).read(
            blobPrefix(space, app) + image,
          )
          if (!bytes || !mediaTypeOf(bytes)) {
            throw refuse('missing', unshot(image, space, app))
          }
        }
      }
      // Which app the bare hostname opens is the SPACE's, not this app's:
      // everyone who is given the space lands there, so it is the owner's
      // to move, the way publishing and membership are (`ownsApp` above).
      if (home != null && who.role != 'owner') {
        throw refuse('access', `not an owner of ${space.slug}`)
      }
      let moving = to != null && to != app.slug
      let claims = moving ? await taking(ctx, space, to!, who, app.eid) : []
      // The address it leaves keeps answering, as a permanent redirect to the
      // new one: a page already open on a phone writes to the old address for
      // as long as it stays open, and a link someone was given is forever
      // (C-32574 item 4, where a rename broke every open tab in silence).
      let had = kept(app.slug, app.slugs, moving, drop)
      // The address changes; its files and store keep their identities.
      let entities: Bundle[] = [...claims]
      if (
        title != null || moving || open || had || themeColor != null ||
        background != null || wall != null || image != null ||
        join !== undefined
      ) {
        entities.push({
          entity: { eid: app.eid },
          ...(wall == null ? {} : { installed: sandboxing(wall) }),
          ...(title == null ? {} : { doc: { title } }),
          ...(moving || open
            ? {
              app: {
                ...(moving
                  ? { slug: to!, files: ownedPrefix(space, app) }
                  : {}),
                ...(open ? { access: open } : {}),
              },
            }
            : {}),
          ...(had ? { former: addresses(had) } : {}),
          ...(image == null
            ? {}
            : { screenshot: image ? { blob: image } : null }),
          ...(join === undefined ? {} : { join: { policy: join } }),
          ...(themeColor != null || background != null
            ? {
              theme: {
                ...(themeColor != null ? { theme_color: themeColor } : {}),
                ...(background != null ? { background_color: background } : {}),
              },
            }
            : {}),
        })
      }
      // The globs are properties of the word that says which app is home
      // (vocab.ts), so an app that is not the front page has nowhere to put
      // them — and routing another app's paths from a page nobody is served
      // is a rule that would never fire. Said rather than silently kept.
      if (first?.length && home == false) {
        throw refuse(
          'arguments',
          'a front page routes first; home: false routes nothing',
        )
      }
      if (first != null && home == null && !app.home) {
        throw refuse(
          'conflict',
          `${space.slug}/${app.slug} is not the front page — ` +
            'app_set(app, home: true) makes it one, and it routes from there',
        )
      }
      // Moving the front page is one batch that takes the word off the app
      // that had it and puts it on this one, which is what keeps a space to
      // one (directory.ts `homing`). The write empties the directory's cache,
      // so the hostname answers the new front page on the next request rather
      // than a TTL later. `home: false` is about this app: a space whose front
      // page is some other app keeps the one it has.
      if (home == false) {
        if (app.home) entities.push(...homing(app, null))
      } else if (home || first != null) {
        entities.push(
          ...homing(await ctx.dir.home(space), app, first),
        )
      }
      let write = join === undefined ? ctx.dir.apply : ctx.dir.stamp
      await write({ entities }, vouched(who))
      let now: App
      if (ctx.reopen) {
        let current = await reacquire(ctx, space, app, true, !!skip)
        space = current.space
        who = current.who
        now = current.app!
      } else now = (await ctx.dir.app(space, to ?? app.slug))!
      // The gallery, after the rest: what the letter names is the app as it
      // stands when the ask goes, title and address included, so a rename in
      // the same call is already in it.
      let shown: string | null = null
      if (show) {
        shown = await toGallery(ctx, space, now, skip)
      } else if (show == false && onGallery(now) != 'no') {
        await unGallery(ctx.env, now)
        shown = saying('no', ctx.env)
      }
      return {
        text: `app ${space.slug}/${now.slug}${
          title == null ? '' : ` "${title}"`
        }: ${url(space, now, ctx.env)}${
          moving ? ` (moved from /${app.slug}/, which now redirects here)` : ''
        }${open ? ` — ${told(open)}` : ''}${
          // What the app is now, off the row just read back: `home: false` on
          // an app that was never the front page changes nothing, and saying
          // it did would be a sentence the address disagrees with.
          home == null || now.home == app.home
            ? ''
            : now.home
            ? ` — it is the front page now: https://${
              spaceHost(ctx.env, space.slug)
            }/ ` +
              'opens it'
            : ` — no longer the front page: https://${
              spaceHost(ctx.env, space.slug)
            }/ ` +
              "lists the space's apps again until another one is set home"}${
          // Read off the row that was just written, never off what arrived:
          // the sentence says what the app is now (directory.ts `appOf`).
          first == null
            ? ''
            : now.first.length
            ? ` — it answers ${
              now.first.join(', ')
            } before the apps that own them`
            : ' — it answers no path before the app that owns it'}${
          shown ? ` — ${shown}` : ''
        }${
          image == null
            ? ''
            : image
            ? ` — screenshot: ${url(space, now, ctx.env)}api/blob/${image}`
            : ' — screenshot cleared'
        }${
          wall == null
            ? ''
            : wall
            ? ' — sandboxed: it runs in its own origin and reaches only its ' +
              'own data; its next release (app_deploy) plants every word it ' +
              'declares in its own store'
            : " — it runs like the space's own apps, and can read and " +
              'change everything in this space; app_set(sandboxed: true) ' +
              'walls it off again'
        }${
          themeColor == null && background == null ? '' : ` — colours set: ${
            [
              themeColor == null ? '' : `theme ${themeColor}`,
              background == null ? '' : `background ${background}`,
            ].filter(Boolean).join(', ')
          }`
        }${
          join === undefined
            ? ''
            : join
            ? ` — eligible people may join as ${join.role ?? 'viewer'}`
            : app.installed
            ? ' — nobody joins it without an invitation now'
            : " — join: it answers its own vocab.json's word again, if it says one"
        }${
          drop == null
            ? ''
            : ` — ${lost(`${spaceHost(ctx.env, space.slug)}/${drop}/`)}`
        }`,
        space,
      }
    },
  },
  {
    name: 'app_delete',
    destructive: true,
    idempotent: true,
    // Every delete is the trash; this door erases nothing. A client that
    // still sends the retired `forever` is answered like any other call
    // (M-37853): the argument is simply not read.
    input: {
      type: 'object',
      properties: { space: SPACE, app: APP },
      required: ['app'],
    },
    run: async (ctx, args) => {
      let { space, app, who } = await inBin(ctx, args, true)
      // The directory lives in the meta space's own app: deleting it would
      // take every space, app and membership with it, so it is not an app to
      // throw away, whoever owns `yak`.
      if (app.store == META_STORE) {
        throw refuse(
          'access',
          'The platform directory cannot be deleted.',
        )
      }
      let restore = `app_restore(app: '${app.eid}') brings it back whole ` +
        'until an owner confirms permanent erasure.'
      // Deleting what is already deleted is done: the answer says so, and
      // how to undo it, so a retry stops here (T-5745).
      if (app.trashed) {
        return {
          text: `${space.slug}/${app.slug} is already in the trash. ${restore}`,
          space,
        }
      }
      // The mark, and the tool and view lists of everyone in the space
      // moving with it (erase.ts `trash`, T-33004). Nothing else: the
      // whole point is that a restore is exact.
      await trash(ctx.env, ctx.dir, space, app, who)
      return {
        text: `${space.slug}/${app.slug} is in the trash. ` +
          `${
            url(space, app, ctx.env)
          } stops answering and its commands have gone ` +
          'with it; ' +
          `its slug is free immediately. Nothing it saved was touched. ${restore}`,
        space,
      }
    },
  },
  {
    name: 'app_restore',
    destructive: false,
    idempotent: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        app: APP,
        slug: str(
          'address to restore at; defaults to its old slug, or a numbered free slug',
        ),
      },
      required: ['app'],
    },
    run: async (ctx, args) => {
      let { space, app, who } = await inBin(ctx, args, true)
      if (!app.trashed) {
        throw refuse(
          'conflict',
          `${space.slug}/${app.slug} is not in the trash — it is serving at ${
            url(space, app, ctx.env)
          }`,
        )
      }
      let previous = app.slug
      app = await untrash(
        ctx.env,
        ctx.dir,
        space,
        app,
        who,
        args.slug == null ? undefined : fresh(args.slug, 'slug'),
      )
      return {
        text: `${space.slug}/${app.slug} is back` +
          (app.version
            ? `: ${
              url(space, app, ctx.env)
            } serves again and its tools are yours again. `
            : '. It has no live version yet. app_files lists its files and drafts. ') +
          'Everything it saved is ' +
          'where it was.' + restoredAddress(previous, app.slug) +
          restoredWords(
            app.slug,
            await sharedWords(ctx.env, ctx.dir, space, app),
          ),
        space,
      }
    },
  },
  {
    // The separate permanent purge of an app already in the trash.
    // An agent's part in it is only to ask: the space's owner is
    // mailed a link, and the erase is their press on that page (confirm.ts,
    // erase.ts `trashedApp`).
    name: 'app_erase',
    destructive: false,
    input: {
      type: 'object',
      properties: { space: SPACE, app: APP },
      required: ['app'],
    },
    run: async (ctx, args) => {
      let { space, app } = owner(await inBin(ctx, args))
      if (!app.trashed) {
        throw refuse(
          'conflict',
          `${space.slug}/${app.slug} is not in the trash — an app is erased ` +
            'only from the trash: app_delete puts it there first',
        )
      }
      return {
        text: `${space.slug}/${app.slug}: ` +
          await requested(
            ctx.env,
            ctx.dir,
            space,
            ctx.person,
            trashedApp,
            app.eid,
            app,
          ) +
          `\napp_restore(app: '${app.eid}') still brings it back until they ` +
          'press it.',
        space,
      }
    },
  },
  {
    name: 'app_errors',
    destructive: false,
    idempotent: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        app: APP,
        fixed: {
          type: 'array',
          items: { type: 'string' },
          description:
            'ids of errors that are fixed; each is archived and stops ' +
            'being listed. Use an id from this listing, or a unique entity id (eid).',
        },
        seen: {
          type: 'array',
          items: { type: 'string' },
          description:
            'errors you are done with, whether or not you fixed them: the ' +
            'same archiving `fixed` does, without listing ids. `all`, ' +
            '`v3` for everything up to and including that deploy, or a date ' +
            '(2026-08-14) or a timestamp for everything at or before it. ' +
            'Ids work here too, so one call can mix them.',
        },
      },
      required: ['app'],
    },
    run: async (ctx, args) => {
      // Two words for one act, because the two sentences differ: `fixed` is
      // "I have fixed these" and `seen` is
      // "these are behind me", which is how a page's six breaks from before
      // its file existed are answered without typing six ids (T-34338). Both
      // archive, so both go through one door.
      let done = errorsToArchive(args)
      // Archiving is a write, so it wants a writer; reading the list does
      // not, and a viewer of the space still gets to see what is broken.
      let write = !!done.length
      let { space, app, who } = await inApp(
        ctx,
        args,
        write,
        appAdminStanding('app_errors', args),
      )
      let gone = done.length ? await archive(ctx.env, space, app, who, done) : 0
      let [seen, words, icon] = await Promise.all([
        serve(ctx.env, space, who, app, true),
        vocabAt(ctx.env, space, app),
        installWarning(ctx.env, space, app),
      ])
      let said = [
        ...(gone ? [`archived ${gone}`] : []),
        ...folds(seen).map(line),
      ]
      // Beside what broke, what the app's vocabulary leaves unsaid: an
      // agent sees it here every time it looks, until it is written.
      let warned = [...unwritten(words), ...icon ? [icon] : []]
        .map((one) => `warning: ${one}`)
      return {
        text: [said.join('\n') || 'no open errors', ...warned].join('\n'),
        space,
      }
    },
  },
  {
    name: 'app_list',
    readOnly: true,
    input: {
      type: 'object',
      properties: {
        space: str(
          'one of the space slugs returned by app_list() with no arguments. ' +
            'Omit to list all your spaces, or with app, the space holding it.',
        ),
        app: str(
          "one app to list in full, named by its slug ('notes') or " +
            "<space>/<app> ('ada/notes'); its title or a former slug finds it " +
            "too. Lists its email, version, bindings, month's usage and " +
            'everyone who can open it. A space slug no app answers to lists ' +
            'that space, as space does',
        ),
        people: {
          type: 'boolean',
          description:
            'true to name everyone in each space the caller owns, its ' +
            "members and each app's guests, where the listing counts them",
        },
      },
    },
    // The listing is one question, so it is asked as one: the caller's
    // seats, every app across them, everything bound to those apps, who is
    // in the spaces they own and what to call them come from one directory
    // snapshot (directory.ts `listing`), and what each space's tracker holds
    // is asked beside it of the spaces the last listing tracked
    // (`trackAhead`), and after it of any other.
    // Asked space by space and app by app it was eleven reads before the
    // first app and three more per app, in turn (T-35431), and asked kind by
    // kind it was five to eight in turn (T-148244).
    run: async (ctx, args) => {
      // One app asked about is listed alone, in full and with its people
      // named; naming the app names its space, as every other tool reads it.
      apart(args)
      let named = args.app == null ? null : text(args.app, 'app')
      let namedSpace = args.space == null ? null : text(args.space, 'space')
      let reading = ctx.dir.listing(ctx.person)
      trackAhead(ctx, namedSpace, named)
      let listing = await reading
      // An account with no space gains its own. A narrowed credential's
      // `own` names its scope instead, so standing still comes from a seat.
      // Naming an app finds its space as every tool does (tool.ts
      // `ownSpace`), which gains it the same way.
      if (!listing.seats.length && namedSpace == null && named == null) {
        await ctx.dir.own(ctx.person)
        listing = await ctx.dir.listing(ctx.person)
      }
      tracking(ctx, listing)
      // A space's slug given as the app, where no app of theirs answers to
      // it, is the space they meant: listing it is what they asked for.
      if (
        named != null && namedSpace == null &&
        listing.seats.some((s) => s.space.slug == named) &&
        !listing.apps.some((a) => a.slug == named) &&
        !fileAppMatches(listing.apps, named).length
      ) [namedSpace, named] = [named, null]
      let seats = namedSpace != null
        ? await seatIn(ctx, namedSpace, listing.seats)
        : named != null
        ? await seatIn(
          ctx,
          (await ownSpace(ctx, named, holdingIn(listing, named))).slug,
          listing.seats,
        )
        : listing.seats
      let held = new Set(seats.map((s) => s.space.eid))
      let whole = listing.apps.filter((a) => held.has(a.space))
      let exact = named == null ? whole : whole.filter((a) => a.slug == named)
      let every = exact.length || named == null
        ? exact
        : fileAppMatches(whole, named)
      if (!exact.length && every.length > 1) {
        throw refuse(
          'arguments',
          'Several apps match. Retry app_list with one of these app slugs: ' +
            every.map((a) => a.slug).sort().join(', '),
        )
      }
      if (named != null && !every.length) {
        throw await noApp(ctx, seats[0]!.space, named, listing.apps)
      }
      let naming = named != null ||
        (args.people != null && flag(args.people, 'people'))
      // Two lists, because they are two different things to say: what the
      // person has, and what they threw away and can still have back
      // (erase.ts, T-34430).
      let living = every.filter((a) => !a.trashed)
      let alive = new Set(living.map((a) => a.eid))
      // Who is in each space the caller owns and in each of its apps, and who
      // has yet to accept (people.ts): the owner's to read, as on their
      // dashboard's People page.
      let gathered = peopleOwned(listing, seats, living)
      let bound = boundOf(listing.bound).filter((b) => alive.has(b.app))
      // What is broken in each app, as each space's tracker holds it: one read
      // a space, all at once, and no app's store woken to list it (T-123502),
      // each begun already where the last listing tracked it (`trackAhead`).
      // A space with no app to list has nothing broken to say.
      let tracked = seats.filter(({ space }) =>
        living.some((a) => a.space == space.eid)
      )
      let broken = new Map(
        (await Promise.all(tracked.map(async ({ space, role }) => [
          ...await countedIn(ctx.env, space, asCaller(ctx, role)),
        ]))).flat(),
      )
      let now = new Date()
      // What the Billing and Selling pages show beside the month: whom the
      // provider bills, asked only of the one space its owner names, as the
      // Billing page asks it; and the platform's cut of a sale.
      let [payer, cut] = await Promise.all([
        namedSpace != null && seats.length == 1 &&
          seats[0]!.role == 'owner' && seats[0]!.space.plan?.customer
          ? plans(ctx.env).then((lent) => billedTo(lent, seats[0]!.space))
            .catch((e) => {
              caught(e, { request: 'app_list payer', space: namedSpace })
              return null
            })
          : null,
        seats.some((s) => s.role == 'owner')
          ? listing.fee ?? platformFee(ctx.env)
          : 0,
      ])
      let draftList = (app: App) => {
        let ids = listing.drafts.get(app.eid)
        return ids?.length ? { drafts: ids } : {}
      }
      // Two readers, two forms (M-37853), and each carries every fact: Claude
      // on the web documents the words as what its model reads, Claude Code
      // hands its model the value in their place, and ChatGPT both (sources
      // on T-123946). The words are what an assistant passes on to a person
      // as they are: a space's month in a line, an app a line, and what
      // somebody has to act on besides; the app asked about in full.
      let lines: string[] = []
      let spaces: Listed[] = []
      for (let { space, role } of seats) {
        let mine = every.filter((a) => a.space == space.eid)
        let them = gathered.get(space.eid)
        let apps = mine.filter((a) => !a.trashed)
        // Everything in the space counts against it, whichever app was asked
        // about: every app it has against the app ceiling, and what they all
        // hold, those in the trash too, against the stored ones (held.ts).
        let theirs = whole.filter((a) => a.space == space.eid)
        let alive = theirs.filter((a) => !a.trashed).length
        let hold = holding(space, theirs)
        let at = `https://${spaceHost(ctx.env, space.slug)}/`
        let listed = apps.map((app) => {
          let here = them?.apps.find((a) => a.app.eid == app.eid)
          // What this app spent this month, as the hourly sweep last read it
          // (usage.ts); null before its first reading.
          let its = app.meter?.month == monthOf(now) ? app.meter : null
          return {
            slug: app.slug,
            title: app.title,
            url: url(space, app, ctx.env),
            // Where its letters leave from and where a reader writes back
            // (directory.ts `mailbox`).
            mailbox: [
              mailbox(space, app, ctx.env),
              subdomainBox(ctx.env, space, app),
            ]
              .filter(Boolean).join(', '),
            version: app.version ?? 0,
            ...draftList(app),
            access: mode(app.access),
            errors: broken.get(app.eid) ?? 0,
            // The one the space's bare address opens (T-32947).
            home: app.home,
            usage: its
              ? { requests: requestUnits(its), bytes: its.bytes }
              : null,
            held: hold.apps.get(app.eid)!,
            bindings: bound.filter((b) => b.app == app.eid).map((b) => ({
              name: b.name,
              type: b.type,
              resource: b.resource,
              pending: !b.id,
            })),
            ...here
              ? {
                guests: here.guests.map(shown),
                invited: here.invited.map(shown),
              }
              : {},
          }
        })
        // What was thrown away and can still be had back (erase.ts, T-34430).
        let trash = mine.filter((a) => a.trashed).map((a) => ({
          eid: a.eid,
          slug: a.slug,
          title: a.title,
          days: daysLeft(a.trashed!),
          held: hold.apps.get(a.eid)!,
          ...draftList(a),
        }))
        spaces.push({
          slug: space.slug,
          title: space.title,
          url: at,
          // What the caller is here — the directory's `member` row, which this
          // listing already read to answer at all. A client that asked an
          // app's `/who` for it instead would wake a Durable Object per space
          // to learn what this one answer already knows (T-35384).
          role,
          // The space itself may be in the trash (erase.ts, T-34431), and then
          // nothing under it answers, however true the rest still is.
          trashed: space.trashed ? { days: daysLeft(space.trashed) } : null,
          apps: listed,
          trash,
          ...them
            ? {
              members: them.members.map(shown),
              invited: them.invited.map(shown),
            }
            : {},
          standing: standingOf(space, alive, now, ctx.env, hold),
        })
        let home = apps.find((a) => a.home)
        lines.push(
          `${space.slug} — ${at}${home ? ` opens ${home.title}` : ''} — you ` +
            `are ${an(role)} ${role}${
              space.trashed
                ? ` — in the trash: ${
                  spaceRestoreHint(space.slug, role == 'owner')
                }`
                : ''
            }`,
          // Its plan and whom it bills, and whether it takes payments, as
          // its Billing and Selling pages say them.
          billing(space, now, payer) +
            (role == 'owner' ? ` ${sells(space, rate(space.fee ?? cut))}` : ''),
          // Where the space stands this month (T-32758), so the agent knows
          // before it makes the sixth app, not when the door says no.
          ...alive
            ? [
              gauged(
                { ...space, freeMonthly: listing.freeMonthly },
                alive,
                now,
                ctx.env,
                hold,
              ),
            ]
            : [],
          ...listed.flatMap((a, i) => [
            `- ${a.title}: ${a.url} — ${
              [
                a.access,
                // Its address serves nothing yet (T-135905).
                a.version ? '' : 'not deployed: no link to give yet',
                a.drafts ? `open drafts ${a.drafts.join(', ')}` : '',
                a.errors
                  ? `${a.errors} open ${a.errors == 1 ? 'error' : 'errors'}`
                  : '',
                heldAloud(a.held),
                sharing(apps[i]!),
              ].filter(Boolean).join(', ')
            }`,
            ...named == null ? [] : [
              `  email ${a.mailbox} · version ${a.version} · this month ${
                a.usage
                  ? `${count(a.usage.requests)} request units`
                  : 'not read yet'
              }`,
              ...bindingLines(bound.filter((b) => b.app == apps[i]!.eid))
                .map((line) => `  ${line}`),
            ],
          ]),
          ...listed.length ? [] : ['- no apps yet'],
          ...trash.length
            ? [
              `In the trash: ${
                trash.map((a) =>
                  [
                    `${a.title} (${a.slug})`,
                    'kept until restored or purged',
                    a.drafts ? `open drafts ${a.drafts.join(', ')}` : '',
                    heldAloud(a.held),
                  ].filter(Boolean).join(', ')
                ).join('; ')
              } — app_restore brings one back`,
            ]
            : [],
          // Who else is here (people.ts): an invitation somebody may be
          // waiting on, and everyone else as a count and where to see them,
          // or by name when asked.
          ...them ? aloud(them, ctx.person, ctx.env, naming) : [],
        )
      }
      return {
        text: lines.join('\n'),
        value: { spaces },
        // Only one space in hand has an unseen channel to append to.
        space: seats.length == 1 ? seats[0]!.space : undefined,
      }
    },
  },
  // The apps' own verbs, in two fixed tools (T-34541). What an app declares is
  // a command, not a tool: `commands` says which there are and what each takes,
  // `command` runs one. The roster never moves for them — which is the whole
  // point, since a directory snapshots this list at submission and serves that
  // snapshot forever (declared.ts).
  {
    name: 'commands',
    readOnly: true,
    idempotent: true,
    input: {
      type: 'object',
      properties: {
        app: str(
          'one app to ask about: its slug, or <space>/<app> when two of ' +
            'their spaces have an app with that slug; service:<app eid>, ' +
            'mcp:<server eid> or connection:<connection eid> for what you ' +
            'connected, or mcp: or connection: for every one of a kind. ' +
            'Omit for all commands.',
        ),
      },
    },
    run: async (ctx, args) => {
      let said = args.app == null ? '' : text(args.app, 'app')
      let { commands: all, named, heard } = await commandListing(ctx, said)
      // Each command whole, for a program: the words below are the same list
      // said for a model, grouped and shortened.
      let value = { commands: all }
      let outside = heard ? { heard: true as const } : {}
      if (named) {
        let { space, app } = named
        return { value, text: await appEntry(ctx, space, app, all), ...outside }
      }
      if (!all.length) {
        if (sourceAt(said)) {
          return {
            value,
            text:
              `No commands available at ${said}. Check your access or connection.`,
          }
        }
        return {
          value,
          text: said
            ? `${said} declares no commands — app_deploy plants the two every ` +
              'word in its vocab.json is worth, and a $defs entry marked ' +
              '"tool": true declares another'
            : 'no app you can reach declares a command yet. A vocab.json is ' +
              'worth two of them per word it declares (add_<word>, ' +
              'find_<word>), and a $defs entry marked "tool": true declares ' +
              'any other.',
        }
      }
      // Grouped by app, because that is how a person thinks about them: the
      // app, then its verbs, each with the arguments written the way `command`
      // takes them. The whole listing is the answer — an agent that reads it
      // needs no second call to know what to send.
      let lines: string[] = []
      let seen = new Set<string>()
      for (let one of all) {
        if (!seen.has(one.at)) {
          seen.add(one.at)
          lines.push(`${lines.length ? '\n' : ''}## ${one.at}`)
        }
        lines.push(commandLine(one))
      }
      return {
        value,
        ...outside,
        text: `${lines.join('\n')}\n\nRun one with command(name, args) — and ` +
          'app too where two apps spell the same command.',
      }
    },
  },
  {
    name: 'command',
    // Which command it is deciding what it does, and this side cannot know
    // which: half of them read and half write, and a template carrying nulls
    // can drop a component. So it says the safe thing for all of them rather
    // than a promise that would be wrong for the other half. An app's command
    // runs in the app's own worker, which may reach anywhere.
    destructive: true,
    openWorld: true,
    input: {
      type: 'object',
      properties: {
        name: str('the command name, as commands lists it, e.g. add_recipe'),
        app: str(
          'the app whose command it is: its slug, or <space>/<app> when ' +
            'two spaces have that slug. For a connected service, pass the ' +
            'service:<app eid> or mcp:<server eid> address from commands.',
        ),
        // Open on purpose: the arguments are the app's own, and a schema that
        // declared them would be this tool's shape moving every time somebody
        // deployed — which is the thing a snapshotted tool list cannot have.
        args: {
          type: 'object',
          description: "the command's own arguments, as commands lists them",
          additionalProperties: true,
        },
      },
      required: ['name'],
    },
    run: (ctx, args) =>
      runCommand(
        ctx,
        args.app == null ? '' : text(args.app, 'app'),
        text(args.name, 'name'),
        (args.args ?? {}) as Args,
      ),
  },
  {
    name: 'domain_attach',
    destructive: false,
    idempotent: true,
    openWorld: true,
    input: {
      type: 'object',
      properties: { space: SPACE, app: APP, hostname: HOSTNAME, to: TO },
      required: ['hostname'],
    },
    run: async (ctx, args) => {
      let host = hostname(args.hostname)
      let to = args.to == null || args.to === '' ? null : hostname(args.to)
      // The app is the whole difference between the two forms, so it is the
      // one argument that says which: named, the domain is that app's; left
      // out, it is the space's (T-34596).
      let { space, app, who } = args.app == null
        ? { ...await owns(ctx, args), app: null }
        : await ownsApp(ctx, args)
      // A hostname on our own zone is not a domain anybody brought: every
      // space already answers at one, and @yaks/platform/routes decides which without
      // reading anything.
      if (!foreign(host, ctx.env)) {
        throw refuse(
          'arguments',
          `${host} is on ${
            platformHost(ctx.env)
          }, which is ours — a custom domain is one ` +
            `the person owns somewhere else. ${space.slug} already answers ` +
            `at https://${spaceHost(ctx.env, space.slug)}/`,
        )
      }
      if (!paying(space.tier) && ceilings(space.tier, space)) {
        const settings = planSettings(space.slug, ctx.env)
        return {
          text:
            `Custom domains require ${
              planName('plus')
            }. Open your space's plan settings ` +
            `to compare paid plans: ${settings}. Sign in if asked; you will ` +
            `return to settings. No domain or DNS changes have been made.`,
          space,
        }
      }
      // Where it sends its visitors is a domain already serving this same
      // place, and one that serves it rather than sending on: so no chain of
      // moves can close into a loop.
      let rows = await ctx.dir.hosts(space)
      let aim = (app ?? space).eid
      if (to) {
        let sibling = rows.find((h) => h.name == to)
        if (to == host) {
          throw refuse('arguments', `${host} cannot send visitors to itself`)
        }
        if (!sibling || sibling.trashed || sibling.serves != aim) {
          throw refuse(
            'arguments',
            `${to} is not a domain of ${place(space, app)} — domain_attach ` +
              'it there first, then this one with to',
          )
        }
        if (sibling.to) {
          throw refuse(
            'arguments',
            `${to} sends its own visitors to ${sibling.to} — name that one`,
          )
        }
      }
      // One hostname is one place. Whose it is stays out of the refusal
      // unless it is this space's: another space's app names are not this
      // caller's to learn. Attached here already, to this place, attaching it
      // again updates its destination and repairs a missing provider attachment.
      let taken = await ctx.dir.hostname(host)
      let mine = rows.find((h) =>
        h.name == host && (!h.serves || h.serves == aim || h.trashed)
      )
      // A domain attached before it took mail is given mail now, and one
      // whose mail could not be set up then is set up now.
      if (mine) {
        let custom = (mine.stage == 'error' || mine.trashed) &&
            !await customOf(ctx.env, host)
          ? await provision(ctx.env, host)
          : null
        let verification = custom?.ownership_verification ?? {}
        // Not serving yet, its records are a step for the space's owners.
        let stepped = !!custom || mine.stage != 'active'
        let mail = mine.mail ?? await placed(ctx.env, host)
        await ctx.dir.apply({
          entities: [{
            entity: { eid: mine.eid },
            hostname: {
              to,
              serves: aim,
              ...custom
                ? {
                  verification,
                  stage: 'pending',
                  at: new Date().toISOString(),
                }
                : {},
            },
            ...mine.trashed ? { trashed: null } : {},
            ...mine.mail ? {} : { mail_domain: mail },
          }, ...stepped ? [domainNeed(space.eid, mine.eid)] : []],
        }, vouched(who))
        let m = await setUp(ctx.env, mail)
        let recs = [
          ...custom ? domainRecords(host, ctx.env, verification) : [],
          ...m.records,
        ]
        return {
          text:
            `${host} is attached to ${place(space, app)}. ${
              serving(host, app, to)
            }\n\n${mailAt(host, mail.name, mail.via)} ${
              mailboxes(
                mail.name,
                space,
                app,
                await ctx.dir.apps(space),
              )
            }\n\n` +
            (recs.length
              ? `Its records, where ${host}'s DNS is managed:\n\n` +
                recs.map(recordLine).join('\n') +
                (m.records.length ? `\n\n${dmarc(mail.name)}` : '')
              : unready(host, mail.name, m)) +
            (stepped ? `\n\n${STEPPED(host)}` : ''),
          space,
        }
      }
      if (taken) {
        throw refuse(
          'conflict',
          rows.some((h) => h.name == host)
            ? `${host} already serves another address in this space — move it from Domains`
            : `${host} is attached to another space on this platform. If it ` +
              "is the person's domain, whoever attached it has to " +
              'release it through domain_detach with purge: true and an owner’s confirmation page first',
        )
      }
      reachable(ctx.env)
      let mail = await placed(ctx.env, host)
      // The row first, then Cloudflare. The unique index on the name is what
      // decides who gets a hostname, so it decides before we spend a billable
      // custom hostname on it; an attach that Cloudflare then refuses takes
      // its own row back out.
      let eid = crypto.randomUUID()
      let at = new Date().toISOString()
      await ctx.dir.apply({
        entities: [{
          entity: { eid },
          hostname: {
            name: host,
            serves: aim,
            stage: 'pending',
            verification: {},
            at,
            to,
          },
          mail_domain: mail,
        }, domainNeed(space.eid, eid)],
      }, vouched(who))
      let custom
      try {
        custom = await provision(ctx.env, host)
      } catch (e) {
        await ctx.dir.apply({
          entities: [{ entity: { eid }, tombstone: {} }],
        }, vouched(who)).catch((why) =>
          caught(why, { tool: 'domain_attach', space: space.slug })
        )
        throw e
      }
      let row = (await ctx.dir.hosts(space)).find((h) => h.eid == eid)
      if (!row) {
        throw refuse('conflict', `${host} was detached while attaching`)
      }
      let { how, records: recs } = await refresh(ctx.env, row, custom)
      if (!how) {
        throw refuse('conflict', `${host} was detached while attaching`)
      }
      // Mail in the same list as the web, so the person adds them at once.
      let m = await setUp(ctx.env, mail)
      return {
        text:
          `${host} is attached to ${place(space, app)}. ${
            serving(host, app, to)
          }\n\n` +
          `Add these records where ${host}'s DNS is managed:\n\n` +
          [...recs, ...m.records].map(recordLine).join('\n') +
          '\n\n' + (apex(host) ? apexHelp(ctx.env) : '') +
          `${reading(how)}\n\n${mailAt(host, mail.name, mail.via)} ${
            m.records.length
              ? `The records from ${m.records[0].name} on are its own. `
              : unready(host, mail.name, m) + ' '
          }${mailboxes(mail.name, space, app, await ctx.dir.apps(space))}\n\n${
            m.records.length ? dmarc(mail.name) + '\n\n' : ''
          }DNS usually takes minutes and can take a day; ` +
          'the certificate is issued within minutes of the record ' +
          `resolving. domain_status(hostname: '${host}') says where it is.` +
          `\n\n${STEPPED(host)}`,
        space,
      }
    },
  },
  {
    name: 'domain_status',
    readOnly: true,
    openWorld: true,
    input: {
      type: 'object',
      properties: { space: SPACE, hostname: HOSTNAME },
    },
    run: async (ctx, args) => {
      let { space } = await inSpace(ctx, args)
      let want = args.hostname == null ? null : hostname(args.hostname)
      let rows = (await ctx.dir.hosts(space))
        .filter((h) => !want || h.name == want)
      if (want && !rows.length) {
        throw refuse(
          'missing',
          `${space.slug} has no domain ${want} — domain_attach it, or ` +
            'domain_status with no hostname for the ones it has',
        )
      }
      if (!rows.length) {
        return {
          text: `${space.slug} has no custom domain. It answers at ` +
            `https://${
              spaceHost(ctx.env, space.slug)
            }/; domain_attach puts the space, ` +
            'or one of its apps, on a domain the person owns.',
          space,
        }
      }
      reachable(ctx.env)
      let apps = await ctx.dir.apps(space)
      // Each record's arrival read from the provider, as the web's is read
      // from Cloudflare, and the addresses the place has there.
      let mailStatus = async (
        host: string,
        mail: MailDomain | null,
        app: App | null,
      ) => {
        if (!mail) {
          return `… mail: none yet — domain_attach(hostname: '${host}') ` +
            'again gives it mail'
        }
        let m = await readMail(ctx.env, mail)
        let them = mailboxes(mail.name, space, app, apps)
        if (!m.records.length) {
          return `${m.failed ? '✗' : '…'} mail: ${unready(host, mail.name, m)}`
        }
        if (ready(m)) {
          return `✓ mail: every record at ${mail.name} has arrived. ` +
            `${them}\n${dmarc(mail.name)}`
        }
        let arrived = m.records.filter((r) => r.arrived).length
        return `… mail: ${arrived} of ${m.records.length} records at ` +
          `${mail.name} have arrived. ${them}\n` +
          m.records.map(arrival).join('\n') + `\n${dmarc(mail.name)}`
      }
      let lines = []
      for (let row of rows) {
        if (row.trashed) {
          lines.push(
            `${row.name} — in the trash. Its hostname and mail domain stay held. ` +
              'domain_attach with the same hostname restores it; domain_detach with purge: true asks an owner to release it for good.',
          )
          continue
        }
        if (
          !row.serves || (row.space && row.serves != space.eid &&
            !apps.some((a) => a.eid == row.serves))
        ) {
          lines.push(
            `${row.name} — unattached. Assign it to an app in Domains at ${
              manageAt(space.slug, 'domains', ctx.env)
            }.`,
          )
          continue
        }
        // What this domain points at. `hosts` answered only the rows aimed
        // into this space, so no app here is the space's own form and never a
        // row we cannot read.
        let app = apps.find((a) => a.eid == row.serves) ?? null
        let where = place(space, app)
        let custom = await customOf(ctx.env, row.name)
        // A row whose hostname Cloudflare no longer has is the one state
        // nothing else can explain, and it is not something a person can
        // wait out: say the verb that fixes it.
        let { how, stage, records: recs } = await refresh(ctx.env, row, custom)
        lines.push(
          `${row.name} → ${where}` +
            (stage == 'active' ? ' — live.' : '.') +
            ` ${serving(row.name, app, row.to)}` +
            '\n' +
            (how
              ? reading(how)
              : '✗ Cloudflare no longer has this hostname — domain_attach ' +
                'with this hostname repairs its attachment') +
            (stage == 'active' ? '' : '\n' + recs.map(recordLine).join('\n')) +
            '\n' + await mailStatus(row.name, row.mail, app),
        )
      }
      return { text: lines.join('\n\n'), space }
    },
  },
  {
    name: 'domain_detach',
    role: 'owner',
    destructive: true,
    idempotent: true,
    openWorld: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        hostname: HOSTNAME,
        purge: {
          type: 'boolean',
          description:
            'ask an owner to permanently release a domain already in the trash',
        },
      },
      required: ['hostname'],
    },
    run: async (ctx, args) => {
      let host = hostname(args.hostname)
      let { space, who } = await inSpace(ctx, args, true)
      let row = (await ctx.dir.hosts(space)).find((h) => h.name == host)
      if (!row) {
        throw refuse(
          'missing',
          `${space.slug} has no domain ${host} — domain_status says which ` +
            'domains it has',
        )
      }
      if (args.purge === true) {
        if (!row.trashed) {
          throw refuse('arguments', 'Move the domain to the trash first.')
        }
        return {
          text: await requested(
            ctx.env,
            ctx.dir,
            space,
            ctx.person,
            trashedDomain,
            row.eid,
            row,
          ),
          space,
        }
      }
      return { text: await binnedDomain(ctx.dir, row, who), space }
    },
  },
  {
    name: 'domain_search',
    readOnly: true,
    openWorld: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        query: str(
          'a name to look for, with or without its ending: herbusiness, or ' +
            'herbusiness.com',
        ),
      },
      required: ['query'],
    },
    run: async (ctx, args) => {
      let query = text(args.query, 'query').trim()
      let { space } = await owns(ctx, args)
      let offers = await findDomains(registryOf(ctx.env), query)
      let settings = manageAt(space.slug, 'domains', ctx.env)
      return {
        text:
          (offers.length
            ? offers.map(offerLine).join('\n')
            : `No names found for ${query}.`) +
          '\n\n' +
          `Search and manage domains at ${settings}. ` +
          'Domains come with the Plus plan. You pay the registrar’s price ' +
          'for the first year, with no markup. ' + DOMAIN_RENEWAL +
          ' The space owns the domain and can attach it to an app at any time.',
        space,
      }
    },
  },
  {
    name: 'app_publish',
    destructive: false,
    idempotent: true,
    openWorld: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        app: APP,
        name: str(
          'the name others install it by, unique across the whole ' +
            "platform: the app's own slug the first time, and after that " +
            'the name it is already published under, unless you pass ' +
            'another',
        ),
        about: str('one line saying what the app is, for someone browsing'),
        gallery: {
          type: 'boolean',
          description:
            'true to submit it for https://yaks.app/gallery, the public ' +
            'page of yaks apps. It appears there once yaks.app approves it; ' +
            'app_set(app, gallery: false) withdraws it at any time',
        },
        demo: {
          type: 'boolean',
          description:
            'false to keep no sample of a private app for people who are ' +
            'not its members. By default a private published app keeps ' +
            "one, made from the published version's seed and never from " +
            "the app's own data",
        },
        price: {
          type: 'number',
          description:
            'what a copy costs, in dollars to the cent (40, or 4.99), from ' +
            'a space on the Plus plan whose payment account is ready ' +
            '(space_sell). Kept when publishing again without one',
        },
        interval: {
          type: 'string',
          enum: ['once', ...INTERVALS],
          description: 'how often the price is paid: once by default',
        },
        free: {
          type: 'boolean',
          description: 'true to take its price off, so it installs free',
        },
        skill: shared.SKILL_ARG,
        ...SKIP,
      },
      if: { not: { required: ['skill'] } },
      then: { properties: { price: PRICE } },
    },
    run: async (ctx, args) => {
      if (args.skill != null) return await shared.published(ctx, args)
      let skip = await skipping(ctx, args)
      let { space, app, who } = await ownsApp(ctx, args, !!skip)
      // A name is claimed once. Publishing again with none said keeps the
      // name the offer already has: a republish that quietly renamed
      // `chore-chart` to the app's slug left everyone who had been told to
      // install `chore-chart` finding nothing (C-32905 item 4). Only a first
      // publish falls back to the app's own slug, and only an explicit name
      // moves one.
      let was = app.published?.name ?? null
      let name = args.name == null ? was ?? app.slug : slug(args.name, 'name')
      // A published name means one app on the whole platform, so a second
      // claim on it is refused rather than moved: the person who installed
      // `recipes` last week and the one installing it today get one app.
      let taken = await ctx.dir.offered(name)
      if (taken && taken.app.eid != app.eid) {
        throw refuse(
          'conflict',
          `${name} is published by ${taken.space.slug}/${taken.app.slug} — ` +
            'a published name is one app on the whole platform, so offer ' +
            'this one under another (app_publish name: …)',
        )
      }
      // What is on offer is what is serving, and an app that never deployed
      // serves nothing an installer could copy.
      let version = app.version ?? 0
      if (!version) {
        throw refuse(
          'conflict',
          `${space.slug}/${app.slug} has never been deployed — app_deploy ` +
            'it, then publish what is serving',
        )
      }
      let about = args.about == null
        ? (app.published?.about ?? '')
        : text(args.about, 'about')
      let show = args.gallery == null ? null : flag(args.gallery, 'gallery')
      let sample = args.demo == null || flag(args.demo, 'demo')
      // A price stays until one call changes it, and stands only where the
      // space can take the money: a priced offer nobody can pay for is a page
      // that can only refuse its buyers.
      let had = app.published?.price ?? null
      let price = pricing(args, had)
      if (price) {
        let no = refusedPrice(space, (await payments(ctx.env)).name, ctx.env)
        if (no) throw no
      }
      let published = {
        name,
        version,
        at: new Date().toISOString(),
        about,
        price_cents: price?.cents ?? null,
        interval: price?.interval ?? null,
      }
      // The sample a stranger reads, made from what is being published. It is
      // staged after the answer, as held work (defects.ts `background`): its
      // first write is usually a brand-new store's cold start, which alone
      // took 1943 ms of a 2599 ms publish (bug ff114abd), and nothing the
      // answer says depends on it. The offer stands either way: a sample that
      // could not be made reports to the tracker and is ours to fix, and
      // strangers find the sign-in page until it is. A sample staged for an
      // offer whose write then failed is harmless: a stranger is shown a
      // sample only on a published app (visits.ts `opens`), and the next
      // publish keeps or replaces it.
      let offered: App = {
        ...app,
        published: { name, version, at: published.at, about, price },
      }
      let by = sample ? await byCaller(ctx, who) : undefined
      background(
        (sample
          ? sampled(ctx.env, ctx.dir, space, offered, by!).then(() => {})
          : unsampled(ctx.env, ctx.dir, offered))
          .catch((e) =>
            caught(e, {
              tool: 'app_publish',
              space: space.slug,
              app: app.slug,
            })
          ),
      )
      await ctx.dir.apply({
        entities: [{ entity: { eid: app.eid }, published }],
      }, vouched(who))
      // What the answer has to carry is whether the name moved, because that
      // is the half nobody can see: a rename strands every link and every
      // instruction holding the old one.
      let said = was == null
        ? `\nanyone can app_install(name: '${name}') and get their own copy ` +
          'at their own address, with their own data'
        : was == name
        ? `\nstill offered as ${name} — the name it was published under, ` +
          'so everyone already told to install it still finds it'
        : `\nit was offered as ${was}, and that name no longer resolves: ` +
          `anyone holding it finds nothing, so tell them ${name}`
      let moved = had?.cents != price?.cents || had?.interval != price?.interval
      let costs = price
        ? `\na copy costs ${priceTag(price)}` +
          (had && moved ? ', for new buyers; who bought keeps their price' : '')
        : had
        ? '\nit is free again'
        : ''
      // The gallery: true puts the offer forward, false takes it back, and
      // an existing listing refreshes its demo on republish. Read back first — the
      // letter names the offer as it now stands, and on a first publish the
      // app in hand has no offer on it at all.
      let shown: string | null = null
      if (show || (show == null && onGallery(app) == 'listed')) {
        let now: App
        if (ctx.reopen) {
          let current = await reacquire(ctx, space, app, true, !!skip)
          space = current.space
          who = current.who
          now = current.app!
        } else now = (await ctx.dir.app(space, app.slug))!
        shown = await toGallery(ctx, space, now, skip)
      } else if (show == false && onGallery(app) != 'no') {
        await unGallery(ctx.env, app)
        shown = saying('no', ctx.env)
      }
      return {
        text: `published ${name} v${version} from ${space.slug}/${app.slug}` +
          (about ? ` — ${about}` : '') + said + costs +
          `\nits page, to open it or make a copy: ${pageAt(name, ctx.env)}` +
          (shown ? `\n${shown}` : ''),
        space,
      }
    },
  },
  {
    name: 'app_unpublish',
    destructive: true,
    idempotent: true,
    openWorld: true,
    input: {
      type: 'object',
      properties: { space: SPACE, app: APP, skill: shared.SKILL_ARG },
    },
    run: async (ctx, args) => {
      if (args.skill != null) return await shared.unpublished(ctx, args)
      let { space, app, who } = await ownsApp(ctx, args)
      if (!app.published) {
        throw refuse('conflict', `${space.slug}/${app.slug} is not published`)
      }
      // A component off an entity, which is a null beside its name — the app
      // itself is untouched, and so is everyone who installed it.
      await ctx.dir.apply(
        { entities: [{ entity: { eid: app.eid }, published: null }] },
        vouched(who),
      )
      // And its sample: an app nobody can install shows strangers nothing.
      await unsampled(ctx.env, ctx.dir, app)
      // And the gallery with it (gallery.ts): the page shows what a person can
      // install, so an app nobody can install is not on it. The word comes
      // off rather than being remembered — being shown is a thing we agreed
      // to, and a later publish asks again.
      let was = onGallery(app)
      if (was != 'no') await unGallery(ctx.env, app)
      return {
        text: `${app.published.name} is no longer offered — whoever ` +
          'installed it keeps their copy, data and all' +
          (was == 'listed'
            ? ', and it is off the gallery. Putting it back is app_publish ' +
              'again with gallery: true, which asks yaks.app once more'
            : was == 'asked'
            ? ', and the gallery ask is withdrawn'
            : ''),
        space,
      }
    },
  },
  {
    name: 'app_published',
    readOnly: true,
    // The gallery is the one list here that is nobody's own: an offer is made
    // to the whole platform, so a stranger browses it (anon.ts).
    security: EITHER,
    input: {
      type: 'object',
      properties: {
        words: str(
          'words that must all occur in the listing text: name, title, description, ' +
            'origin or version details. Omit to list all published apps ' +
            'and skills',
        ),
        name: str(
          "one published skill's name, to read it in full: its description " +
            'and instructions',
        ),
      },
    },
    run: async (ctx, args) => {
      if (args.name != null) {
        let name = text(args.name, 'name')
        let one = await shared.reading(ctx, name)
        if (!one) {
          let names = await shared.closest(ctx, name)
          let detail = names.length
            ? 'Closest skills: ' + names.map((name) =>
              `app_published ${JSON.stringify({ name })}`
            ).join(', ') + '.'
            : 'List published offers with app_published {}.'
          throw new CallError(
            'missing',
            'No skill has that published name.',
            `${JSON.stringify(name)}. ${detail}`,
          )
        }
        // A published skill's instructions are its maker's words (T-1883).
        return { text: one, heard: true }
      }
      // One offer per app: an owner's own re-offered copy stands for the
      // offer it came from (shelf.ts).
      let offers = await listable(
        await ctx.dir.offers(),
        (s) => ctx.dir.owners(s),
      )
      // What yaks.app says of each, as its page and the gallery say it.
      let uptakes = await ctx.dir.uptakes(
        offers.map(({ space, app }) => ({ of: app.eid, maker: space.eid })),
      )
      let line = ({ space, app }: (typeof offers)[number]) =>
        `- ${app.published!.name} v${app.published!.version} — ` +
        `${app.title}${
          app.published!.about ? `: ${app.published!.about}` : ''
        } (from ${space.slug}/${app.slug}, installs as ${app.slug}, ` +
        `published ${app.published!.at.slice(0, 10)}; ${
          app.published!.price ? `${priceTag(app.published!.price)}; ` : ''
        }${
          reputed(
            reputation(app, uptakes.get(app.eid) ?? NO_UPTAKE, space),
          ).join('; ')
        })`
      // Every word said, anywhere in the line the reader is about to see:
      // the gallery is a list of a few dozen sentences, so the search is the
      // sentences themselves rather than an index to keep in step with them.
      let words = typeof args.words == 'string'
        ? args.words.toLowerCase().split(/\s+/).filter(Boolean)
        : []
      let found = offers.map((o) => ({ o, said: line(o).toLowerCase() }))
        .filter(({ said }) => words.every((w) => said.includes(w)))
        .map(({ o }) => line(o))
        .concat(await shared.listing(ctx, words))
      return {
        text: found.length
          ? found.join('\n')
          : words.length
          ? `nothing published says ${words.join(' ')} — ` +
            'app_published with no words lists every offer'
          : 'nothing is published yet',
        // Each listing's name, title and about are its maker's words, from
        // any space (T-1883).
        ...found.length ? { heard: true } : {},
      }
    },
  },
  {
    name: 'app_install',
    destructive: false,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        name: str('the published name, from app_published'),
        message: str(
          'the release message for this copy. Defaults to the publisher’s commit message or a summary of the file changes',
        ),
        as: str(
          "the new app slug; defaults to the source app's slug if free, " +
            'otherwise its published name, adding -2, -3, etc. if taken. ' +
            'app_published lists both. For a skill, the title it is kept ' +
            'under; its own by default',
        ),
        visit: {
          type: 'boolean',
          description:
            'true to keep what this browser made at the published app ' +
            'before signing up: the copy takes over that store, rows and ' +
            'uploads, instead of starting from the seed',
        },
        version: {
          type: 'number',
          description:
            'for an app of yaks.app’s demo space, whose every release is a ' +
            'step of a demo on the home page: an earlier release to copy, ' +
            'from the steps of its demo; left out, the published one',
        },
      },
      required: ['name'],
    },
    run: async (ctx, args) => {
      let name = slug(args.name, 'name')
      let visiting = args.visit != null && flag(args.visit, 'visit')
      // `offered` may still name a trashed app by its published handle;
      // it is not on offer until restored. Its owner-scoped slug is free.
      let offer = await ctx.dir.offered(name)
      let skill = offer ? null : await ctx.dir.skillOffered({ name })
      if (skill) return await shared.installed(ctx, args, skill.skill)
      if (
        !offer?.app.published || offer.app.trashed || offer.space.trashed
      ) {
        throw refuse(
          'missing',
          `nothing is published as ${name} — app_published lists what is on ` +
            'offer',
        )
      }
      // The store this browser was given at the published app
      // (@yaks/platform/visits), which the copy takes over rather than starting
      // from the seed. Only the browser that holds it may, and only once.
      let via = visiting ? ctx.who?.instrument : undefined
      let kept = via
        ? await visitOf(ledgerOf(ctx.env), via, offer.app.eid)
        : null
      if (visiting && !kept) {
        throw refuse(
          'missing',
          `this browser made nothing at ${name} to keep — app_install ` +
            'without visit gets a copy of its own',
        )
      }
      if (kept?.adopted) {
        let had = await ctx.dir.appAt(kept.adopted)
        if (had && !had.app.trashed && !had.space.trashed) {
          return {
            text: `what this browser made at ${name} is already ` +
              `${had.space.slug}/${had.app.slug}: ${
                url(had.space, had.app, ctx.env)
              }`,
            value: {
              app: had.app.slug,
              url: url(had.space, had.app, ctx.env),
              version: had.app.installed?.version ?? had.app.version,
            },
            space: had.space,
          }
        }
        throw refuse(
          'conflict',
          `what this browser made at ${name} became an app that is now in ` +
            'the trash — app_restore brings it back',
        )
      }
      let { space, who } = await inSpace(ctx, args, true)
      paused(ctx, space)
      // An installed app costs what any other does, so it is counted like any
      // other (T-32758) — the same refusal app_new gives. A visit's store
      // waits for an install that fits.
      let free = ceilings(space.tier, space)
      let apps = (await ctx.dir.apps(space)).filter((a) => !a.trashed)
      if (free?.apps != null && apps.length >= free.apps) {
        throw refuse('limit', atCeiling(space, 'apps', ctx.env))
      }
      // The address the copy takes: the source app's own slug, not the
      // published name. An app is written at its own address — a page that
      // names `/chores/api/client.js`, an app that reaches a sibling by name
      // — so a copy landing at `chore-chart` is renamed out from under its
      // own files (C-32905 items 1 and 3). The kernel's `<base>` (apps.ts)
      // is what makes a page written relatively survive either way; this is
      // so the address reads like the app, and so an app written the old
      // absolute way still works. The published name is the fallback when
      // that address is spoken for here, numbered if both are taken, and
      // `as` is still the last word. A new app supersedes an old redirect.
      let vacant = async (at: string) => {
        let held = await ctx.dir.app(space, at)
        return !RESERVED.has(at) && (!held || !!held.trashed)
      }
      let s = await landing(
        offer.app.slug,
        name,
        vacant,
        args.as == null ? null : fresh(args.as, 'as'),
      )
      let claims = await taking(ctx, space, s, who)
      let version = installing(offer, args.version)
      let theirs = await ctx.dir.deploys(offer.app)
      let release = releaseAt(theirs, version)
      let message = await copyMessage(
        ctx,
        offer.app,
        theirs,
        version - 1,
        version,
        args.message,
      )
      // A copy of a release the space has no reason to trust is born in the
      // sandbox (T-1857), borrowing nothing, until its owner lets it out.
      let [source, ok] = await Promise.all([
        offered(ctx, release),
        vetting(ctx, space, offer, theirs),
      ])
      let definitions = await appRoleRows(ctx.env, offer.space, offer.app)
      let walled = !ok(release)
      // The words the copy will declare, read off the app it is copied from,
      // before anything is written. A release refuses a manifest it cannot
      // read (vocab.ts `appDoc`) — and that refusal used to arrive after the
      // app row was minted and its files copied, leaving a v0 app nobody asked
      // for in the space, counted against its ceiling (T-37809). Nothing has
      // happened yet here, so a refusal costs the installer nothing.
      let said = await offeredWords(r2RawObjects(ctx.env.BLOBS), source)
      let accepted = Object.keys(
        appDoc(said.source ?? {}, said.file).$defs ?? {},
      )
      if (said.source != null && !walled) {
        let { homes } = await homesIn(ctx, space, s)
        homed(appDoc(said.source, said.file), homes)
      }
      // The app row, born the way app_new writes one — its own eid, so its own
      // handle and its own store — plus the pin that says where the code came
      // from and which version it took. Its access is the published app's: an
      // app written to be voted on has to stay votable, and the person can
      // app_set it after.
      let previews = previewing(space)
      let row: Bundle = {
        ...born(space, s, {
          title: clamped(offer.app.title),
          access: offer.app.access,
          kept,
          previews,
        }),
        // A visit's store was seeded from the sample, and holds what they
        // made of it since.
        ...pinned(
          offer.app.eid,
          version,
          walled,
          kept ? { seeded: offer.app.demo?.version ?? null } : null,
        ),
      }
      warmed(ctx.env, row)
      // What the copy asks this space for: a needed connection for each one
      // the app uses, read before anything is written and written with the
      // row, so no copy is ever without them.
      let asked = await carried(
        ctx.env,
        space,
        { eid: row.entity.eid, slug: s },
        offer.app.eid,
      )
      let maker = acting(who)
      // The install is credited to the space that shared it, in the same
      // write as the copy, so a copy is never left uncounted.
      let took = space.eid == offer.space.eid
        ? []
        : [installOf(offer.app.eid, space.eid)]
      let entities = [...maker.rows, row, ...claims, ...asked.asks, ...took]
      // The visit is taken before the row is written, so two installs never
      // share one store, and given back if the row could not be.
      if (kept) {
        await adopt(ledgerOf(ctx.env), via!, offer.app.eid, row.entity.eid)
          .catch(
            (error) => {
              if (!(error instanceof Stale)) throw error
              throw refuse(
                'conflict',
                `what this browser made at ${name} is being installed already`,
              )
            },
          )
      }
      let applied = await ctx.dir.stamp({ entities }, vouched(maker.who)).catch(
        async (error) => {
          if (kept) {
            await unadopt(
              ledgerOf(ctx.env),
              via!,
              offer.app.eid,
              row.entity.eid,
            )
          }
          throw error
        },
      )
      let eid = applied.find((row) => row.app)?.entity.eid
      if (!eid) throw new Error('app creation returned no identity')
      // The preview mark is the platform's to write (directory-vocab.ts).
      if (previews) {
        await ctx.dir.stamp({
          entities: [{ entity: { eid }, preview: previews }],
        })
      }
      renew(ctx)
      let pair = await ctx.dir.appAt(eid)
      if (!pair || pair.space.eid != space.eid) {
        throw refuse('missing', 'the new app no longer exists here')
      }
      let app = pair.app
      if (ctx.reopen) {
        let current = await reacquire(ctx, space, app, true)
        space = current.space
        who = current.who
        app = current.app!
      }
      let onto = { space, app }
      let { wrote, draft } = await copied(ctx, source, onto, who, said.change)
      if (ctx.reopen) {
        let current = await reacquire(ctx, space, app)
        space = current.space
        app = current.app!
        who = current.who
      }
      // A release of the copy, in the installer's own space: the components
      // its vocab.json declares planted in its store, its tools listed under
      // its slug, its worker.js uploaded as its own script.
      let out = await released(
        ctx,
        space,
        app,
        who,
        appStore(ctx.env.STORE, space, app, ctx.env),
        {
          preserve: true,
          accepted,
          message,
          draft,
        },
      )
      if (definitions.length) {
        let rows = definitions.map((
          { entity, app_role, app_ability, doc },
        ) => ({
          entity: { eid: entity.eid },
          ...(app_role ? { app_role } : {}),
          ...(app_ability ? { app_ability } : {}),
          ...(doc ? { doc } : {}),
        }))
        await appStore(ctx.env.STORE, space, app, ctx.env).consume(
          '/apply',
          async (response) => {
            if (!response.ok) {
              throw new Error(`Copying app roles: ${await response.text()}`)
            }
            await response.body?.cancel()
          },
          {
            method: 'POST',
            body: JSON.stringify(rows),
          },
          { 'x-yak-kernel': '1' },
        )
      }
      return {
        text:
          `installed ${name} v${version} as ${space.slug}/${s}: ${
            url(space, app, ctx.env)
          } — ${wrote.length} ${wrote.length == 1 ? 'file' : 'files'}, ${
            kept
              ? 'with everything this browser made there'
              : 'its own store and its own data'
          }, pinned to that version (app_update moves ` +
          'it)' +
          (walled
            ? `. It runs sandboxed, in a browser origin of its own and ` +
              `reaching only its own data: ${UNVETTED(space)}. The space ` +
              "owner's app_set(sandboxed: false) lets it out to run like " +
              "the space's own apps"
            : '') +
          asked.said + out.said +
          (previews ? '. ' + HELD(previews.site) : '') +
          `. What yaks.app says of ${name}: ${
            reputed(
              reputation(
                offer.app,
                await ctx.dir.uptake(offer.app.eid, offer.space.eid),
                offer.space,
              ),
            ).join('; ')
          }`,
        value: { app: app.slug, url: url(space, app, ctx.env), version },
        space,
      }
    },
  },
  {
    name: 'app_update',
    // The copy's files are replaced by the publisher's current ones, so
    // whatever was written into the copy is overwritten; app_rollback takes
    // it back. Their data is untouched.
    destructive: true,
    idempotent: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        app: APP,
        skill: shared.SKILL_ARG,
        message: str(
          'the release message for this update. Defaults to the publisher’s commit messages or a summary of the file changes',
        ),
      },
    },
    run: async (ctx, args) => {
      if (args.skill != null) return await shared.updated(ctx, args)
      let { space, app, who, store } = await inApp(ctx, args, true)
      if (!app.installed) {
        throw refuse(
          'conflict',
          `${space.slug}/${app.slug} was not installed from anywhere — it is ` +
            'their own app, and app_deploy releases what you write in it',
        )
      }
      let from = app.installed.of ? await ctx.dir.appAt(app.installed.of) : null
      // What the copy moves to is what its publisher offers. An owner of the
      // app it came from holds its code anyway, so for them a copy of one no
      // longer published follows the version it serves: how the gallery's
      // copy in a space of ours keeps taking a private app's releases (T-76).
      let to = from?.app.published?.version ??
        (from && from.app.version &&
            (await ctx.dir.owners(from.space)).includes(ctx.person)
          ? from.app.version
          : null)
      if (!from || !to) {
        throw refuse(
          'missing',
          `the app ${space.slug}/${app.slug} came from is no longer ` +
            'published — this copy keeps working, data and all, and there is ' +
            'nothing to update it to',
        )
      }
      let named = from.app.published?.name ??
        `${from.space.slug}/${from.app.slug}`
      let was = app.installed.version
      if (to == was && app.version) {
        return {
          text:
            `${space.slug}/${app.slug} is already at v${to} of ${named} — nothing to update`,
          space,
        }
      }
      // The publisher's words against this store's own, before a byte of code
      // moves: a vocabulary that only grew lands through the store's own
      // additive graft, and one that conflicts is refused here with the
      // sentence a deploy gives (T-32728), leaving the copy as it was.
      // A copy out of the sandbox takes only a release its space vets
      // (T-1857): an unvetted newer one waits, and the answer says so.
      let theirs = await ctx.dir.deploys(from.app)
      let walled = sandboxed(app)
      let ok = walled ? () => true : await vetting(ctx, space, from, theirs)
      let take = next(theirs, was, to, walled, ok)
      let waits = take == to ? '' : `v${to} of ${named} waits: ` +
        `${UNVETTED(space)}, and ${space.slug}/${app.slug} runs out of the ` +
        'sandbox. It moves once a review passes, or once the space ' +
        "owner's app_set(sandboxed: true) walls it off"
      if (waits) await heldBack(ctx, space, app, named, to, take ?? was)
      if (take == null) {
        return { text: `${waits}; it stays at v${was}`, space }
      }
      to = take
      let message = await copyMessage(
        ctx,
        from.app,
        theirs,
        app.version ? was : to - 1,
        to,
        args.message,
      )
      let source = await offered(ctx, releaseAt(theirs, to))
      let said = await offeredWords(r2RawObjects(ctx.env.BLOBS), source)
      let accepted = Object.keys(
        appDoc(said.source ?? {}, said.file).$defs ?? {},
      )
      if (said.source != null) {
        await fits(ctx, space, app, store, said.source, said.file, accepted)
      }
      let reload = reloads(theirs, was, to)
      let { wrote, gone, draft } = await copied(
        ctx,
        source,
        { space, app },
        who,
        said.change,
      )
      // The asks for what the new version uses that the copy did not, before
      // the release, which binds what the copy is connected to.
      let asked = await carried(ctx.env, space, app, from.app.eid)
      if (asked.asks.length) {
        await ctx.dir.stamp({ entities: asked.asks }, vouched(who))
      }
      let out = await released(
        ctx,
        space,
        app,
        who,
        store,
        // What the copy gained is what the publisher's releases it crossed
        // said they changed.
        {
          reload,
          preserve: true,
          accepted,
          message,
          draft,
        },
      )
      await ctx.dir.apply({
        entities: [{ entity: { eid: app.eid }, installed: { version: to } }],
      }, vouched(who))
      return {
        text:
          `updated ${space.slug}/${app.slug} from v${was} to v${to} of ${named}: ${wrote.length} ${
            wrote.length == 1 ? 'file' : 'files'
          }${
            gone.length ? `, ${gone.length} removed` : ''
          } — everything it had saved is still there` + asked.said + out.said +
          (waits ? `. ${waits}` : ''),
        space,
      }
    },
  },
  {
    name: 'member_add',
    role: 'owner',
    // The seat is additive and member_remove takes it back; the letter is
    // what leaves, and asking twice mails twice — so not idempotent either.
    destructive: false,
    openWorld: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        friend: FRIEND,
        email: str('their email address, when they are not a friend'),
        app: str(
          'the app slug they are being invited to, and the only app they get: ' +
            'they have access to this app and nothing else in the space. ' +
            'Leave it out to add them to the space, which reaches every app ' +
            'in it',
        ),
        name: str(
          'what to call them: the name their apps show beside what they ' +
            'write. Leave it out and they go by the front of their address ' +
            'until they change it in their own settings',
        ),
        note: str(
          "the person's own message to them, placed at the top of the " +
            'invitation email as written and quoted as theirs; a line or ' +
            'two, at most 500 characters. Leave it out and the email is the ' +
            'invitation alone',
        ),
        roles: {
          type: 'array',
          description: 'Role names for one app. Use app_roles to list them.',
          items: { type: 'string' },
        },
        role: {
          type: 'string',
          enum: [...ROLES],
          description:
            'editor (the default) reads and writes, viewer only reads, and ' +
            'owner manages the space when no app is named',
        },
      },
    },
    run: async (ctx, args) => {
      // Each wait a named stage on the call's `Server-Timing` (timing.ts).
      let c = ctx.clock ?? clock()
      // Who the address names is read beside the owner check, since neither
      // waits on the other (T-124082); a refusal of the caller still comes
      // first. It is the platform's row for that address, minted with the
      // invitation below if it has never seen one: the invitation is what
      // makes the person, and their sign-in later finds this same row by the
      // same address (signin.ts `addressee`). What to call them, if the
      // invitation said, names them in the letter and stands as their name
      // until they choose one themselves; left out, they go by the front of
      // their address (T-34236).
      let [owned, named] = await c.time('owns', () =>
        Promise.allSettled([
          owns(ctx, args),
          (async () => {
            let email = address(await recipientOf(ctx.dir, ctx.person, args))
            let name = args.name == null
              ? undefined
              : nameOf(text(args.name, 'name'), email)
            return {
              email,
              name,
              them: await addressee(meta(ctx.env), email, name),
            }
          })(),
        ]))
      if (owned.status == 'rejected') throw owned.reason
      let { space, who } = owned.value
      if (named.status == 'rejected') throw named.reason
      let { email, name, them } = named.value
      let person = them.eid
      let want = args.role == null ? 'editor' : role(args.role)
      // Read before anything is written: a note too long is a refusal, and a
      // refused invitation mails nothing at all (T-32963).
      let note = args.note == null ? '' : noteOf(args.note)
      // What they were invited to: the app, if one was named, else the
      // space. Accepting lands them on the app (invite.ts `linkOf`): the
      // space's own address is its front page or a list of what they may open
      // (T-33040), and neither is the thing they were invited to look at
      // (C-32624 item 4).
      let app = args.app == null
        ? null
        : await ctx.dir.app(space, text(args.app, 'app'))
      if (args.app != null && !app) throw await noApp(ctx, space, args.app)
      if (!app && args.roles != null) {
        throw refuse('arguments', 'Name an app to assign app roles')
      }
      let names = app
        ? await selectedRoles(ctx, space, app, args.roles ?? [want])
        : [want]
      if (!names.length) throw refuse('arguments', 'Choose at least one role')
      let to = app ? app.eid : space.eid
      // Where they stand here, and whether one more letter may go, asked
      // together. Somebody the platform has never seen stands nowhere, so
      // nothing is asked about them. The letter's count is only read here
      // and written below with the invitation, so a refusal still writes and
      // mails nothing.
      let [here, counting] = await c.time('read', () =>
        Promise.allSettled([
          them.fresh ? [] : Promise.all([
            ctx.dir.member(space, person),
            app ? ctx.dir.appGrants(app, person) : [],
            ctx.dir.appInvites(to, person),
          ]),
          room(ctx.dir, ctx.person),
        ]))
      if (here.status == 'rejected') throw here.reason
      let [had, held = [], pending = []] = here.value
      let standing = pending[0]
      if (app && (held.length || had)) {
        let entities = [
          ...roleGrants(app.eid, person, held, names),
          ...pending.map(({ eid }) => ({ entity: { eid }, tombstone: {} })),
        ]
        await Promise.all([
          entities.length && ctx.dir.stamp({ entities }, vouched(who)),
          them.write.length && stamp(ctx.env, { entities: them.write }),
        ])
        return {
          text: `${email} holds ${
            names.join(', ')
          } on ${space.slug}/${app.slug}`,
          space,
          value: { invited: false },
        }
      }
      if (!app && had) {
        await Promise.all([
          ctx.dir.changeMember(had, want, vouched(who)),
          them.write.length && stamp(ctx.env, { entities: them.write }),
        ])
        let unreached = !reaches(want, had.role)
          ? await leftWith(ctx.dir, space, person, want, vouched(who))
          : []
        return {
          text:
            `${email} is now ${
              an(want)
            } ${want} of ${space.slug} (was ${had.role})` +
            operatorsOut(unreached),
          space,
          value: { invited: false, unreached: unreached.map((s) => s.slug) },
        }
      }
      // Anyone else is invited, and nothing is theirs until they accept
      // (invite.ts, T-37880). The letter is counted on the inviter's hour,
      // written in the one batch with the invitation and the person it names,
      // and never on the space's monthly emails (T-131892).
      if (counting.status == 'rejected') throw counting.reason
      let matched = new Map(pending.map((row) => [row.role, row]))
      let spare = pending.filter((row) => !names.includes(row.role))
      let rows = names.map((role) => ({
        entity: {
          eid: matched.get(role)?.eid ?? spare.shift()?.eid ?? mintEid(),
        },
        invite: { to, person, role },
      }))
      let eid = rows[0].entity.eid
      await c.time('invite', () =>
        ctx.dir.stamp({
          entities: [
            ...them.write,
            ...rows,
            ...spare.map((row) => ({
              entity: { eid: row.eid },
              tombstone: {},
            })),
            counting.value,
          ],
        }, vouched(who)))
      // The letter goes after the answer (T-124082): posting it was a second
      // of the call, and the answer says nothing that depends on it. One that
      // will not leave is reported where it fails (invite.ts `send`), and
      // their People list says no letter went (people.ts).
      background(
        send(ctx.env, ctx.dir, {
          invite: eid,
          place: { space, app },
          email,
          role: names.join(', '),
          by: ctx.person,
          name,
          note,
        }).then(
          () => {},
          (e) => caught(e, { tool: 'member_add', space: space.slug }),
        ),
      )
      return {
        text: invitedWords({
          email,
          role: names.join(', '),
          place: { space, app },
          standing: !!standing,
          note,
        }),
        space,
        value: { invited: true },
      }
    },
  },
  {
    name: 'member_remove',
    role: 'owner',
    destructive: true,
    idempotent: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        email: str('their email address'),
        app: str(
          'the app slug they were invited to: revokes that app invitation ' +
            'and leaves the rest. Omit to revoke space-wide membership; ' +
            'independent app invitations remain',
        ),
      },
      required: ['email'],
    },
    run: async (ctx, args) => {
      let { space, who } = await owns(ctx, args)
      let email = address(args.email)
      let person = await ctx.dir.personAt(email)
      // The other rung, taken back (T-37615): a guest of one app holds a
      // grant and no seat, so asking the roster about them answers nobody.
      let app = args.app == null
        ? null
        : await ctx.dir.app(space, text(args.app, 'app'))
      if (args.app != null && !app) throw await noApp(ctx, space, args.app)
      // An invitation not yet accepted is withdrawn the same way: the row
      // goes, and the letter's link opens onto nothing (invite.ts).
      let pending = person
        ? await ctx.dir.appInvites(app ? app.eid : space.eid, person)
        : []
      if (pending.length) {
        await ctx.dir.apply({
          entities: pending.map(({ eid }) => ({
            entity: { eid },
            tombstone: {},
          })),
        }, vouched(who))
        return {
          text: `the invitation for ${email} to ${space.slug}` +
            (app ? `/${app.slug}` : '') + ' is withdrawn',
          space,
        }
      }
      let held = app && person ? await ctx.dir.appGrants(app, person) : []
      // Removing someone already gone is done: the answer says so, so a
      // retry stops here (T-5749).
      if (app) {
        if (!held.length) {
          return {
            text: `${email} is not a guest of ${space.slug}/${app.slug}; ` +
              'nothing to remove',
            space,
          }
        }
        await ctx.dir.apply({
          entities: held.map(({ eid }) => ({ entity: { eid }, tombstone: {} })),
        }, vouched(who))
        return {
          text: `${email} no longer holds ${space.slug}/${app.slug}`,
          space,
        }
      }
      let had = person && await ctx.dir.member(space, person)
      if (!had) {
        return {
          text: `${email} is not a member of ${space.slug}; nothing to remove`,
          space,
        }
      }
      await ctx.dir.changeMember(had, null, vouched(who))
      // Nor do the Operators their seat let in (operator-reach.ts, T-708).
      let unreached = await leftWith(
        ctx.dir,
        space,
        person!,
        null,
        vouched(who),
      )
      // The removed person's lists moved the other way: every view the
      // space's apps declared is out of their reach, and the member walk no
      // longer finds them (declared.ts, T-33004).
      if ((await ctx.dir.apps(space)).length) {
        await reachChanged(ctx.env, person)
      }
      return {
        text: `${email} is no longer a member of ${space.slug}` +
          operatorsOut(unreached),
        space,
        value: { unreached: unreached.map((s) => s.slug) },
      }
    },
  },
  // The token that signs a terminal in (grants.ts, T-34385). It is the one
  // tool here whose answer is a secret, so the words around it say what to do
  // with it in one line and what it is worth in the next.
  {
    name: 'grant',
    role: 'self',
    // It mints; the undo of a mint is the revoke that is also here, and a
    // revoke ends a token that was going to end anyway.
    destructive: false,
    input: {
      type: 'object',
      properties: {
        hours: {
          type: 'number',
          description: `how long it lasts, in hours: ${DEFAULT} by ` +
            `default, more than ${GRANT_HOURS.exclusiveMinimum} and at most ${GRANT_HOURS.maximum}`,
        },
        space: str(
          'limit it to this space slug: a token naming one reaches that ' +
            "space's apps and nothing else of the person's",
        ),
        revoke: str(
          'revoke a token instead of creating one: its id, a prefix of ' +
            'one, or the token itself. Every other argument is ignored when ' +
            'this is given',
        ),
      },
      if: { not: { required: ['revoke'] } },
      then: { properties: { hours: GRANT_HOURS } },
    },
    run: async (ctx, args) => {
      let secret = ctx.env.SESSION_SECRET
      let book = ledger(ctx.env.OAUTH_KV, ctx.dir)
      if (!secret || !book) {
        throw refuse('unavailable', 'grants are not switched on here')
      }
      if (ctx.who?.space && ctx.who.via == 'session') {
        throw refuse(
          'access',
          'A credential for one space cannot manage account grants. ' +
            'Use the connector or the browser where you signed in.',
        )
      }
      if (args.revoke != null) {
        let said = text(args.revoke, 'revoke')
        // The token itself names its grant: what `yak logout` hands back, so
        // a terminal ends the token it holds without ever reading its id.
        // Never said back, since the answer is kept where a token must not be.
        let token = said.startsWith(GRANT)
        let named = token ? (await granted(said, secret, book))?.id : said
        // A grant ends itself and nothing else: one that leaked must not be
        // able to sign the person out of every other terminal.
        if (ctx.who?.via == 'grant' && named != ctx.who.grant) {
          throw refuse(
            'access',
            'This call is signed in with a grant, and a grant can revoke ' +
              'only itself. Revoke others where you signed in — the ' +
              'connector, or the browser.',
          )
        }
        let gone = named ? await revoke(book, ctx.person, named) : []
        return {
          text: gone.length
            ? `Revoked ${gone.join(', ')}. Whatever was holding ` +
              `${gone.length > 1 ? 'those tokens' : 'that token'} is signed ` +
              'out within the minute.'
            : token
            ? 'That token is not live: it expired, or was revoked already.'
            : `Nothing of yours is named ${said}. A grant is gone the moment ` +
              'it expires, so an old one needs no revoking.',
        }
      }
      // A grant cannot mint a grant. Otherwise a token that leaked would keep
      // minting itself a fresh one for as long as anybody held it, and a
      // short life that renews itself is not a short life. One comes from
      // where the person actually signed in.
      if (ctx.who?.via == 'grant') {
        throw refuse(
          'access',
          'This call is signed in with a grant, and a grant cannot mint ' +
            'another. Ask for one where you signed in — the connector, or ' +
            'the browser.',
        )
      }
      // Naming a space they cannot reach is refused here, where the refusal
      // can say which — a grant is never more than the person, so a narrowing
      // to somewhere they do not belong would only ever be a token that
      // reaches nothing.
      let space = args.space == null ? null : (await inSpace(ctx, args)).space
      let hours = args.hours == null ? DEFAULT : Number(args.hours)
      let { grant, token } = await mint(secret, book, {
        person: ctx.person,
        space,
        hours,
      })
      return {
        text: `yak login ${token}\n\n` +
          'Paste that line into a terminal where the `yak` CLI is ' +
          'installed. The token is shown once and kept nowhere it can be ' +
          'read back — if it is lost, mint another. It is this person, with ' +
          'exactly the access they have here and no more, until ' +
          `${new Date(grant.exp * 1000).toISOString()} — ` +
          `${hours} ${hours == 1 ? 'hour' : 'hours'} from now.` +
          (space ? ` It reaches ${space.slug} and no other space.` : '') +
          `\n\nTake it back sooner: grant with revoke ${grant.id}.`,
      }
    },
  },
  {
    name: 'screen_pair',
    destructive: false,
    idempotent: true,
    // The screen follows the person's drafts in every space they write in.
    account: true,
    input: {
      type: 'object',
      properties: {
        code: str(
          'the code the TV shows at yaks.app/tv: eight letters, as the ' +
            'person reads them out',
        ),
      },
      required: ['code'],
    },
    run: async (ctx, args) => {
      let secret = ctx.env.SESSION_SECRET
      if (!secret) throw refuse('unavailable', 'Screens are not configured')
      let no = await pair(
        ctx.dir,
        secret,
        ctx.person!,
        text(args.code, 'code'),
        Date.now(),
      )
      if (no) throw refuse('missing', no)
      return {
        text: 'Paired. Within a few seconds the screen shows, read-only, ' +
          'the draft this person last wrote, and follows each draft after ' +
          `it. They unpair it at ${hostUrl(ctx.env, '/tv/pair')}.`,
      }
    },
  },
  hostedFeedback,
  // The guide, handed over rather than linked (T-34284). Every description
  // here points at a page of it, and an agent that cannot fetch yaks.app —
  // which is most of them, on their default allowlists — could not follow one.
  // The text is the very files the web serves, out of the bundle (preauth.ts
  // `guideText`), so this door and that address can never disagree.
  {
    name: 'guide',
    // The one row whose words are not a constant: the pages there are today,
    // said in its own description (tools.yml `guide`, `{{pages}}`).
    slots: { pages: COVERING },
    readOnly: true,
    // The bytes the web already hands anybody at that address, so there is
    // nobody to sign in as to read them (anon.ts).
    security: EITHER,
    input: {
      type: 'object',
      properties: {
        page: str(
          `the page to read, one of ${SLUGS}. Leave it out for the ` +
            'overview, which is what to read first',
        ),
      },
    },
    run: async (ctx, args) => {
      // A page asked for as `mail.md`, or `Mail`, is the mail page.
      let asked = typeof args.page == 'string'
        ? args.page.trim().toLowerCase().replace(/\.md$/, '')
        : ''
      let page = PAGES.find((p) => p.slug == asked)
      let markdown = await guideText(
        ctx.env,
        page ? uriOf(page.slug, ctx.env) : whole(ctx.env),
      )
      // A page nobody has is a typo, not a refusal: the map is what they
      // wanted anyway, and one line above it says what the names are.
      if (asked && !page) {
        markdown = `There is no guide page \`${asked}\`. The pages are ` +
          `${SLUGS}. Here is the map.\n\n${markdown}`
      }
      return { text: markdown }
    },
  },
  // And the tools anybody may call, signed in or not (preauth.ts, T-33030):
  // each says one fixed text to a stranger and reads nothing. They are lifted
  // here rather than listed only at the door, which is what makes the pre-auth
  // list a subset of this one instead of a second surface that could drift
  // from it.
  ...PUBLIC.map((t): Row => ({
    name: t.name,
    input: NO_ARGS,
    // It says one fixed paragraph and looks nothing up — the readable tool
    // there is, and the one a host should never stop to ask about.
    readOnly: true,
    // And they say so in the signed-in list too, since the same tool cannot
    // need signing in on one list and not the other. Both schemes, because
    // both work: a token is welcome and none is needed (preauth.ts EITHER).
    security: EITHER,
    // A stranger hears the fixed text, which ends in how to sign in. A
    // signed-in caller hears who they are, how they got in and until when
    // (`whoami`, T-34385), what yaks.app is, how a read reaches their apps,
    // the apps themselves, and what this door is listing right now with the
    // version naming that list (T-34277) — so an agent whose cached list is
    // old has one call that settles what it has, without reconnecting. Never
    // the sign-in steps: a model reads those as its next step. The roster is
    // answered as data too, since a client keeps its cached list by that
    // version.
    run: async (ctx) =>
      ctx.person
        ? {
          text: (await Promise.all([
            whoami(ctx),
            what(ctx.env),
            NARROW,
            said(ctx),
            rostered(ctx),
          ])).filter(Boolean).join('\n\n'),
          ...ctx.roster ? { value: { roster: ctx.roster } } : {},
        }
        : { text: publics(ctx.env).find((one) => one.name == t.name)!.text },
  })),
  {
    name: 'gallery_review',
    idempotent: true,
    destructive: false,
    input: {
      type: 'object',
      properties: {
        app: str('the published app to review, as space/app'),
        skill: shared.SKILL_ARG,
        decision: { type: 'string', enum: ['approve', 'decline'] },
        by: str(
          "who the decision is recorded as: the platform's owner (his " +
            'address) when he asked for this decision; never a session',
        ),
        via: str('the session making the decision'),
        reason: str('why the app and listing were approved or declined'),
        submission: {
          type: 'object',
          description: 'the one submission to decide, as a review link ' +
            'binds it: refused, with nothing changed, unless it is still ' +
            'the one waiting at that version',
          properties: {
            eid: str('the app or skill'),
            asked: str('when that submission was asked (gallery.asked_at)'),
            version: { type: 'number', description: 'its published version' },
          },
          required: ['eid', 'asked', 'version'],
        },
      },
      required: ['decision'],
    },
    run: async (ctx, args) => {
      if (args.skill != null) {
        return await shared.decided(ctx, args, await decider(ctx, args))
      }
      if (!await admin(ctx)) {
        throw refuse('access', 'gallery review is the platform admin’s act')
      }
      let name = text(args.app, 'app')
      let at = (await ctx.dir.offers()).find(({ space, app }) =>
        `${space.slug}/${app.slug}` == name
      )
      if (!at) throw refuse('missing', `${name} is not on offer`)
      if (!at.app.gallery?.askedAt && !at.app.gallery?.reviewedAt) {
        throw refuse('conflict', `${name} has no gallery submission`)
      }
      let approve = args.decision == 'approve'
      if (!approve && args.decision != 'decline') {
        throw refuse('arguments', 'decision is approve or decline')
      }
      expecting(at.app, args.submission)
      if (approve) await demonstrate(ctx, at.space, at.app, call)
      await judge(
        ctx.env,
        at.app,
        approve,
        await decider(ctx, args),
        typeof args.reason == 'string' ? args.reason : '',
      )
      return {
        text: `${name}: ${
          approve
            ? saying('listed', ctx.env)
            : 'declined; the app stays published'
        }`,
      }
    },
  },
  {
    name: 'gallery_feature',
    idempotent: true,
    destructive: false,
    input: {
      type: 'object',
      properties: {
        app: str('a published app to feature, as space/app'),
        skill: str('a published skill to feature, by its published name'),
        integration: str('an integration in the directory, by its name'),
        space: str(
          'a space to feature as a publisher, by its slug: everything it ' +
            'shares shows the mark',
        ),
        featured: {
          type: 'boolean',
          description: 'true to feature it, false to take the mark off',
        },
        by: str(
          "who the mark is recorded as: the platform's owner (his address) " +
            'when he asked for this exact act; never a session',
        ),
        via: str('the session featuring it'),
      },
      required: ['featured'],
    },
    run: async (ctx, args) => {
      if (!await admin(ctx)) {
        throw refuse('access', 'featuring is the platform admin’s act')
      }
      let on = flag(args.featured, 'featured')
      let named = (['app', 'skill', 'integration', 'space'] as const)
        .filter((k) => args[k] != null)
      if (named.length != 1) {
        throw refuse(
          'arguments',
          'name one of app, skill, integration or space to feature',
        )
      }
      let what = named[0]
      let name = text(args[what], what)
      let eid = what == 'app'
        ? (await ctx.dir.offers()).find(({ space, app }) =>
          `${space.slug}/${app.slug}` == name
        )?.app.eid
        : what == 'skill'
        ? (await ctx.dir.skillOffered({ name }))?.skill.eid
        : what == 'integration'
        ? (await ctx.dir.integrations()).some((i) => i.name == name)
          ? integrationEid(name)
          : undefined
        : (await ctx.dir.space(name))?.eid
      if (!eid) {
        throw refuse(
          'missing',
          what == 'space'
            ? `no space is called ${name}`
            : what == 'integration'
            ? `${name} is not in the integration directory`
            : `${name} is not on offer`,
        )
      }
      await feature(ctx.env, eid, on, await decider(ctx, args))
      return {
        text: `the ${what} ${name} ${
          on ? 'is featured' : 'is no longer featured'
        } on yaks.app`,
      }
    },
  },
  {
    name: 'app_rate',
    idempotent: false,
    destructive: false,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        name: str('a published app or skill, by its published name'),
        integration: str('an integration in the directory, by its name'),
        stars: {
          ...STARS,
          description: 'one to five',
        },
        why: str("a line or two of the person's own on why, if they gave one"),
      },
      required: ['stars'],
    },
    run: async (ctx, args) => {
      let { space, who } = await inSpace(ctx, args, true)
      let stars = Number(args.stars)
      if (!integerIn(stars, STARS)) {
        throw refuse(
          'arguments',
          `stars is a whole number from ${STARS.minimum} to ${STARS.maximum}`,
        )
      }
      let why = args.why == null ? undefined : text(args.why, 'why')
      if ((args.name == null) == (args.integration == null)) {
        throw refuse('arguments', 'name one of name or integration to rate')
      }
      let rated = await ratable(ctx, args)
      await ctx.dir.rate(rated.eid, space.eid, stars, why, vouched(who))
      let installed = (await rated.installers()).get(rated.eid)?.has(space.eid)
      return {
        text: `rated ${rated.name} ${stars} of 5 for ${space.slug}` +
          (installed
            ? ''
            : `; kept, and counted once ${space.slug} installs it`) +
          `. What yaks.app says of it: ${
            reputed(await rated.reputation()).join('; ')
          }`,
        space,
      }
    },
  },
  {
    name: 'gallery_code_review',
    idempotent: false,
    destructive: false,
    input: {
      type: 'object',
      properties: {
        app: str('the published app whose code was reviewed, as space/app'),
        skill: shared.SKILL_ARG,
        verdict: { type: 'string', enum: ['approve', 'reject'] },
        findings: str('what the review found, as a few lines of text'),
        by: str('who reviewed it: your project eid; never a session'),
        via: str('the session that reviewed it'),
      },
      required: ['verdict', 'findings'],
    },
    run: async (ctx, args) => {
      if (args.skill != null) {
        return await shared.codeReviewed(ctx, args, await decider(ctx, args))
      }
      if (!await admin(ctx)) {
        throw refuse('access', 'a gallery code review is the platform admin’s')
      }
      let name = text(args.app, 'app')
      let at = (await ctx.dir.offers()).find(({ space, app }) =>
        `${space.slug}/${app.slug}` == name
      )
      if (!at) throw refuse('missing', `${name} is not on offer`)
      if (onGallery(at.app) != 'asked') {
        throw refuse('conflict', `${name} is not waiting for gallery review`)
      }
      if (await ours(ctx.dir, at.space)) {
        throw refuse(
          'conflict',
          `${name} is one of ours, so its review went to yaks.app's owner ` +
            'with no code review',
        )
      }
      let verdict = args.verdict
      if (verdict !== 'approve' && verdict !== 'reject') {
        throw refuse('arguments', 'verdict is approve or reject')
      }
      let code: Verdict = {
        verdict,
        findings: text(args.findings, 'findings'),
      }
      let owner = at.space.title || at.space.slug
      // The letter first, as an ask sends it: a review recorded with no
      // letter would leave its owner never asked.
      await mail(ctx.env)(
        await reviewLetter(ctx, at.space, at.app, owner, code),
      )
      let release = await ctx.dir.deployAt(at.app, at.app.published!.version)
      await reviewCode(
        ctx.env,
        at.app,
        code,
        await decider(ctx, args),
        release?.eid ?? null,
      )
      return {
        text: `${name}: code review recorded (${code.verdict}); its review ` +
          "request went to yaks.app's owner",
      }
    },
  },
  // And the gallery (gallery.ts, T-34478), which is the same list to a
  // stranger and to somebody signed in — a listing is a public page, so there
  // is nothing to narrow per caller. `app_published` above is the wider
  // question, every offer anybody has made; this one is the shown few.
  {
    name: 'gallery_search',
    readOnly: true,
    // Both schemes: a token is welcome and none is needed, which is also how
    // the anonymous door knows it may call this (anon.ts `openly`).
    security: EITHER,
    input: {
      type: 'object',
      properties: {
        words: str(
          'what to look for, in the words the person used; matched against ' +
            "each listing's name and the line its maker wrote about it",
        ),
        limit: {
          type: 'number',
          description: 'how many results at most (10 by default, 25 maximum)',
        },
      },
    },
    run: async (ctx, args) => ({
      text: await searched(ctx.dir, args, ctx.env),
    }),
  },
]

let appBuildTools = new Set([
  'app_files',
  'app_preview',
  'app_deploy',
  'app_versions',
  'app_rollback',
])

/** The fixed public roster, named once per release (T-34541). */
export let TOOLS: Tool[] = [
  worded(gmailMailboxTool),
  ...managedBrowserTools.map(worded),
  ...previewTools,
  worded(appTest),
  worded(transferTool),
  ...friendTools.map(worded),
  ...OURS.map(worded),
  ...roleTools.map(worded),
  ...operatorTools.map(worded),
  ...libraryTools.map(worded),
  ...uploadTools.map(worded),
  ...viewsTools,
  ...connectionTools,
  ...attachTools,
  worded(mcpConnect),
  worded(mcpRemove),
  ...numberTools.map(worded),
  ...searchConsoleTools.map(worded),
  ...placeTools.map(worded),
].map(accounted).map((tool) => ({
  ...tool,
  run: async (ctx, args) => {
    await permit(ctx, tool.name)
    // The call's ctx is its own (agent.ts `running`); its role holds for
    // this call alone, whatever else it calls.
    let was = ctx.need, building = ctx.buildApp
    ctx.need = tool.role
    ctx.buildApp = appBuildTools.has(tool.name)
    try {
      return await tool.run(ctx, args)
    } finally {
      ctx.need = was
      ctx.buildApp = building
    }
  },
}))

let declared = new Map(
  TOOLS.flatMap((t) => t.role ? [[t.name, t.role] as const] : []),
)

/** What a call of the platform tool `name` needs, as it declares it
 * (`Tool.role`). */
export let needed = (name: string): Need | undefined => declared.get(name)
