// App authority is the kernel's vouch and the graph's membership policy.
// The Store and other app graph hosts compose these same functions.
import { type Authenticate, Unauthorized } from '@yaks/api'
import { eidOf, namingOf } from '@yaks/archetype'
import { personalRows as drafts } from '@yaks/draft/vocab'
import type { Actor, Bundle, Plugin, ReadOpts } from '@yaks/graph'
import { sha256 } from '@yaks/graph/sha256'
import { actorOf as writerOf } from '@yaks/graph/provenance'
import { DELIVER } from '@yaks/mail'
import { and, eq, list } from '@yaks/query'
import {
  appRoles,
  Denied,
  edits,
  type Floor,
  type Floors,
  isFloor,
  type Level,
  level,
  members,
  mode,
  type Policy,
  reads,
  writes,
} from './mod.ts'
import type { Vocab, VocabDoc } from '@yaks/vocab'
import { instrumentEid } from '@yaks/platform/instrument'
import { noticeComponents } from '@yaks/mail/notices-vocab'
import { toolEid } from '@yaks/tools/result'
import { APP_ROLES, FRIEND_READER, PASSES } from '@yaks/platform/names'
export { sessionAccess } from './app-session-access.ts'

export { appStanding } from './reach.ts'

/** Whether this app standing includes changing its source and releases. A
 * custom role's level can open data writes without granting source access. */
export let appCodes = (
  { role, roles, guest, visit, appToken }: {
    role: Level | null
    roles?: readonly string[]
    guest?: boolean
    visit?: unknown
    appToken?: unknown
  },
): boolean =>
  writes(role) && !guest && !visit && !appToken &&
  (!roles || roles.some((name) => name == 'owner' || name == 'editor'))

/** The app-mode read decision at a door that already knows the caller. */
export let appReads = (
  access: unknown,
  who: { role: Level | null; friend?: boolean },
): boolean => reads(mode(access), who.role, who.friend)

/** What the kernel vouched for one request: who is asking, the level the
 * platform says they hold on this app, what to call them, and whether they
 * stand in the app as a visitor (@yaks/visits/visits). */
export type Vouch = {
  person: string | null
  browsers?: string[]
  actor?: string
  via: string | null
  level: Level | null
  roles?: string[]
  title: string | null
  visit?: boolean
  friend?: boolean
  /** The passes the kernel checked this browser holds (@yaks/member/passes). */
  passes?: string[]
}

/** The header the kernel marks a visitor's request with: a stranger reading
 * the sample or standing in a store of their own (@yaks/visits/visits, session.ts
 * `vouched`). */
export let VISIT = 'x-yak-visit'

/** The kernel's authenticated person and verified instrument are separate:
 * a browser's via never supplies a person. The principal is `person ?? via`,
 * and it holds the level the kernel vouched, so a signed-out visitor is the
 * editor of a store of their own and the viewer of the sample (D-134327).
 *
 * ```ts
 * import { vouchOf } from '@yaks/member/app-authority'
 * import { assertEquals } from '@std/assert'
 * let v = vouchOf(new Request('http://store', {
 *   headers: {
 *     'x-yak-via': '0190e0c4-4a52-7b0e-9a3c-1f2d3e4f5a6b',
 *     'x-yak-role': 'editor',
 *     'x-yak-visit': '1',
 *   },
 * }))
 * assertEquals([v.person, v.level, v.visit], [null, 'editor', true])
 * ```
 */
export let vouchOf = (req: Request): Vouch => {
  let said = req.headers.get('x-yak-role')
  let person = req.headers.get('x-yak-person')
  let via = req.headers.get('x-yak-via')
  return {
    person,
    ...(person && req.headers.has(APP_ROLES)
      ? { roles: req.headers.get(APP_ROLES)!.split(',').filter(Boolean) }
      : {}),
    ...(person || req.headers.has('x-yak-browsers')
      ? {
        browsers: (req.headers.get('x-yak-browsers') ?? '').split(',').filter(
          Boolean,
        ),
      }
      : {}),
    ...(person && req.headers.get('x-yak-actor')
      ? { actor: req.headers.get('x-yak-actor')! }
      : {}),
    via: via ? instrumentEid(via) : null,
    level: (person || via) && said ? level(said) : null,
    title: person ? req.headers.get('x-yak-title') : null,
    ...(person && req.headers.has(FRIEND_READER) ? { friend: true } : {}),
    ...(req.headers.has(VISIT) ? { visit: true } : {}),
    ...(req.headers.get(PASSES)
      ? { passes: req.headers.get(PASSES)!.split(',').filter(Boolean) }
      : {}),
  }
}

/** Reader identity from the host's vouch. A browser identifies a signed-out
 * visitor without granting the standing or data of a signed-in person. */
export let appReader = (
  { person, via, level, roles, browsers, passes }: Pick<
    Vouch,
    'person' | 'via' | 'level' | 'roles' | 'browsers' | 'passes'
  >,
): ReadOpts => ({
  person,
  browsers: browsers ?? (!person && via ? [instrumentEid(via)] : []),
  level,
  ...(roles && { roles }),
  ...(passes?.length && { passes }),
})

/** A caller's read of a store. The app's own worker, vouched as the app
 * itself (`app`, a store's own app), is the app's server code: it reads its
 * people's private rows to serve them, as a person's read never does, the
 * app's owner included. A person's eid is never an app's. */
export let callerRead = (
  vouch: Parameters<typeof appReader>[0],
  { administrative, app }: {
    administrative?: boolean
    app?: string | null
  },
): ReadOpts => ({
  ...appReader(vouch),
  administrative: !!administrative ||
    (!!vouch.person && vouch.person == app),
})

/**
 * The seam: the vouch as @yaks/api's `Authenticate`, which @yaks/mcp's mount
 * takes too. Nobody at all is `null` — an anonymous visitor, which an `open`
 * or `public` app admits and a `private` one refuses.
 *
 * A read never reaches `apply()`, so it is refused here, in @yaks/member's own
 * words: the app's mode against the level this caller holds. The level is the
 * kernel's when it vouched one — the platform's roster lives in the directory,
 * not in an app's store — and this store's own grants otherwise, which is what
 * a share link and an app's own `grant` rows are. A write passes here and is
 * refused again inside the transaction by @yaks/member's precondition guard,
 * which is the only check that can read the batch.
 */
export let authenticating = (
  may: Policy,
  app: () => string | null,
  heard: (v: Vouch) => void = () => {},
  vouch = vouchOf,
): Authenticate =>
async (req) => {
  let v = vouch(req)
  heard(v)
  let who = signer(v)
  let held = app()
  if (!held) return who
  let m = await may.modeOf(held)
  let has = v.roles ? v.level : v.level ?? await may.levelOf(v.person, held)
  if (reads(m, has, v.friend)) return who
  // Signed out, the way in is to sign in; signed in and holding nothing, it
  // is the app owner's to grant. Neither answer says more about the app than
  // the address already did.
  if (!v.person) throw new Unauthorized('sign in to read this app')
  throw new Denied(v.person, held, 'viewer', 'read')
}

/** Who a vouch's write is signed as: the actor for its person, and the
 * instrument it came through. Nobody at all is `null`.
 *
 * ```ts
 * import { signer, vouchOf } from '@yaks/member/app-authority'
 * import { assertEquals } from '@std/assert'
 * let said = (headers: Record<string, string>) =>
 *   signer(vouchOf(new Request('http://store', { headers })))
 * assertEquals(said({ 'x-yak-person': 'p', 'x-yak-actor': 'a' }), { by: 'a' })
 * assertEquals(said({}), null)
 * ```
 */
export let signer = (v: Vouch): Actor | null =>
  v.person || v.via
    ? {
      ...(v.person ? { by: v.actor ?? v.person } : {}),
      ...(v.via ? { via: v.via } : {}),
    }
    : null

/** Who a request's write is signed as, by its vouch alone ({@link signer}):
 * also whose key a keyed write is (@yaks/api/log `receiptKey`). */
export let writer = (req: Request): Actor | null => signer(vouchOf(req))

/**
 * Today's authority to write the app: the caller {@link authenticating}
 * admits, who also holds the level the app's mode asks of an editor. Asked of
 * a durable outbox write before its kept answer is told (@yaks/api
 * `authorize`), since a cached acceptance is still a write answer: today's
 * authority, not the one held when the receipt was committed, controls its
 * disclosure. `passing` says whether a caller's passes let them change rows
 * now. Every other write is refused, if it is, inside the transaction
 * by @yaks/member's guard.
 */
export let editing = (
  may: Policy,
  app: () => string | null,
  read: Authenticate,
  vouch = vouchOf,
  passing: (v: Vouch) => boolean = () => false,
): (req: Request) => Promise<void> =>
async (req) => {
  await read(req)
  let held = app()
  if (!held) return
  let v = vouch(req)
  let m = await may.modeOf(held)
  let has = v.roles ? v.level : v.level ?? await may.levelOf(v.person, held)
  if (edits(m, has) || passing(v)) return
  if (!v.person) throw new Unauthorized('sign in to write this app')
  throw new Denied(v.person, held, 'editor')
}

/**
 * The platform's words that ask a level of their own in an app's store,
 * whatever the app's `access` (@yaks/member `floors`, T-37881). An `open` app
 * takes a visitor's rows on purpose, and these are the rows that are not a
 * visitor's to write:
 *
 *   product  what the checkout charges (sell.ts `priced`): the seller's
 *   order    what was sold: its properties are the webhook's alone (vocab.ts),
 *            and an owner may clear one
 *   deliver  the ask to send a letter, which leaves under the platform's
 *            name — an open app with no floor here is an open relay, and the
 *            first spam run would take the zone's reputation with it. Writing
 *            the letter is not held to anything; a draft is ordinary data.
 *   using    the ask for a model's turn, which the space pays for (D-40545):
 *            its members' to make, unless the app's manifest says
 *            `"models": "open"` ({@link floorsOf}), and then anyone's who may
 *            write it.
 *   builder  an instruction that starts model turns at the account's expense.
 *            Only an editor may write its settings, even in an open app.
 *   step     a rule whose output is written with no floor asked of it, so
 *            whoever may store one may write anything here, a grant included.
 *            A `workflow` says which steps act together, and its
 *            `workflow_case` and `made` rows say what has already run.
 *   pass     a link that opens the app's rows, writes and uploads to whoever
 *            holds it (@yaks/member/passes): its writers' to hand out, never a
 *            visitor's to make for themselves.
 */
export let FLOORS: Floors = {
  pass: 'editor',
  product: 'editor',
  order: 'owner',
  [DELIVER]: 'editor',
  using: 'editor',
  builder: 'editor',
  step: 'editor',
  workflow: 'editor',
  workflow_case: 'editor',
  made: 'editor',
  shell_job: 'editor',
}

/** The platform's words whose rows make the store act as itself, past the
 * floors its writer is held to. Each asks an editor, and the owner in a
 * visitor's own store. An app that declared a word of its own by one of these
 * names, before the platform did, keeps its own rules for it.
 *
 *   form, question       a completed sign-up sends the form's words to the
 *                        address answered. A visitor signs up to the app's
 *                        forms and makes none.
 *   build, built,        an answer to a build's call is written out as rows
 *   output, result       with no floor asked, and a call with a result never
 *                        runs.
 *   agent_step           work for the person's own agent to do
 *   watch                its query is read as the store reads, and what it
 *                        found is written on the row
 *   hearing              hears a recording at the space's expense: asked
 *                        through ./api/speech/hear, which checks the budget
 *   decision             asks the app's people in their Updates
 *   work_review_handoff  a prompt for an Operator's conversation
 *   refund_request,      a refund, which the platform writes
 *   refund_retry
 *   lease                who holds a duty of the store's
 *   price                what a model's turn is counted at
 */
let ACTS = [
  'form',
  'question',
  'build',
  'built',
  'output',
  'result',
  'agent_step',
  'watch',
  'hearing',
  'decision',
  'work_review_handoff',
  'refund_request',
  'refund_retry',
  'lease',
  'price',
]

/**
 * The floors a visitor stands below in a store of their own (@yaks/visits/visits),
 * where the door makes them its editor: the letter that would leave under the
 * app's address, the steps whose writes are not checked, and the model turns and
 * builders the owner's space pays for.
 * Only the owner reaches these, and nobody is the owner of a visitor's store
 * until it is installed.
 */
let VISITING: Floors = {
  [DELIVER]: 'owner',
  using: 'owner',
  builder: 'owner',
  step: 'owner',
  workflow: 'owner',
  shell_job: 'owner',
}

/** Who may upload into the app, as its manifest's `"blob": {"floor": …}` says:
 * an `open` library takes its visitors' questions and keeps its shelves to its
 * editors. Unsaid, anyone who may write the app may.
 *
 * ```ts
 * import { uploadFloor } from '@yaks/member/app-authority'
 * import { assertEquals } from '@std/assert'
 * assertEquals(uploadFloor({ blob: { floor: 'editor' } }), 'editor')
 * assertEquals(uploadFloor({ blob: { maxLength: 1024 } }), undefined)
 * ```
 */
export let uploadFloor = (manifest: VocabDoc): Floor | undefined => {
  let said = (manifest.blob as { floor?: unknown } | undefined)?.floor
  return isFloor(said) ? said : undefined
}

/** The floors an app's own manifest leaves standing: every one, less the
 * floor on asking its models where it opens them to anyone who may write;
 * with its {@link uploadFloor} on an upload's `attachment`, the row naming
 * the bytes; for a visitor, raised to {@link VISITING}.
 *
 * ```ts
 * import { floorsOf } from '@yaks/member/app-authority'
 * import { assertEquals } from '@std/assert'
 * assertEquals(floorsOf({}).deliver, 'editor')
 * assertEquals(floorsOf({}, true).deliver, 'owner')
 * assertEquals(floorsOf({ models: 'open' }, true).using, undefined)
 * assertEquals(floorsOf({ blob: { floor: 'editor' } }).attachment, 'editor')
 * assertEquals([floorsOf({}).form, floorsOf({}, true).form], ['editor', 'owner'])
 * let own = { $defs: { question: { component: true } } }
 * assertEquals(floorsOf(own).question, undefined)
 * ```
 */
export let floorsOf = (manifest: VocabDoc, visit = false): Floors =>
  Object.fromEntries(
    Object.entries({
      ...FLOORS,
      ...(uploadFloor(manifest) ? { attachment: uploadFloor(manifest) } : {}),
      ...(visit ? VISITING : {}),
      ...Object.fromEntries(
        ACTS.filter((name) => {
          let own = manifest.$defs?.[name]
          return !own || own.extends === true
        }).map((name) => [name, visit ? 'owner' : 'editor']),
      ),
      ...Object.fromEntries(
        noticeComponents(manifest).map((name) => [name, 'editor']),
      ),
    }).filter(([k]) => !(manifest.models == 'open' && k == 'using')),
  ) as Floors

/** The rows an open app's visitor writes only inside a row of their own: a
 * line of a transcript, since after an entry with `using` every line asks for
 * a model's turn the space pays for. A visitor's lines, and so the turns they
 * ask for, stay in transcripts they started. A call or a transcript answers
 * the row its `source` names, so a visitor's names only rows of their own: one
 * naming an owner's build would answer it, or fail it. */
let WITHIN = { entry: 'session', call: 'source', session: 'source' }

/** How often an open app's visitor may ask its models for a turn: a line of a
 * transcript that is not a `notice`, once a second from one browser, however
 * many transcripts it starts. */
let ASKING = { comp: 'entry', within: 'session', unless: 'notice', pace: 1000 }

let appShape = (vocab: Vocab) => (component: string, optional: string[]) => {
  // The set of optional aspects is bounded. Test the entity's whole shape
  // directly so a scoped read does not probe the app's component tables.
  let name = namingOf(vocab).id
  let sets = [[name(component)]]
  for (let aspect of optional) {
    sets = [...sets, ...sets.map((set) => [...set, name(aspect)])]
  }
  return and(eq('entity.archetype', list(...sets.map(eidOf))))
}

/** The write guard an app's store holds every writer to: @yaks/member's rule,
 * over this platform's floors as the app's manifest leaves them
 * ({@link floorsOf}) and its {@link WITHIN}. `level` is the standing the door
 * vouched for a writer, and `ignore` the grant rows that standing has outlived.
 * So an open app's visitor adds rows and changes or deletes only their own (an
 * upload's content row, and so its bytes, included), and its owner any.
 * `visit` holds the writer below the floors a visitor never reaches. */
export let appGuard = (
  app: string,
  vocab: Vocab,
  manifest: VocabDoc,
  standing: Pick<Parameters<typeof members>[0], 'level' | 'ignore'> & {
    holder?: Parameters<typeof appRoles>[0]['holder']
    /** The clock a pass's window is read against (@yaks/member/passes). */
    now?: () => number
    /** the names of the app's own commands now, the only tools a visitor's
     * stored `call` may name */
    commands?: () => string[]
  },
  visit = false,
): Plugin => {
  let guard = members({
    app,
    vocab,
    instrument: instrumentEid,
    instrumentFloor: visit,
    floors: floorsOf(manifest, visit),
    within: WITHIN,
    naming: {
      comp: 'call',
      prop: 'to',
      floor: visit ? 'owner' : 'editor',
      admits: (to) =>
        (standing.commands?.() ?? []).some((name) => toolEid(name) == to),
    },
    ...manifest.models == 'open' && !visit ? { asking: ASKING } : {},
    named: (writer) => !!standing.holder?.(writer)?.passes?.length,
    ...standing,
  })
  let roles = standing.holder &&
    appRoles({
      app,
      vocab,
      holder: standing.holder,
      now: standing.now,
      readShape: vocab.prop('entity', 'archetype')
        ? appShape(vocab)
        : undefined,
      personalRows: Object.fromEntries(
        Object.entries(drafts).filter(
          ([name, companions]) =>
            [name, ...companions].every((word) =>
              vocab.comp(word)?.namespace?.label == '@yaks/draft'
            ),
        ),
      ),
    })
  return {
    ...guard,
    ...(roles && {
      scope: roles.scope,
      reads: roles.reads,
      answer: roles.answer,
      authorize: roles.authorize,
      admission: (bundles: Bundle[]) => {
        let held = standing.holder!(writerOf(bundles))
        return !held?.roles.length && !held?.passes?.length
      },
    }),
    hooks: {
      ...guard.hooks,
      ...roles && roles.hooks,
      // Trusted delivery is the host's internal capability (#asIs in Store).
      // Its ordinary door already checked the writer before staging the work.
      precondition: (rows, tx, error, context) =>
        context?.trusted
          ? rows
          : guard.hooks!.precondition!(rows, tx, error, context),
    },
  }
}

/** One mirrored grant for each app and person, however often vouched. */
export let grantEid = (app: string, person: string): string =>
  sha256(`grant\x00${app}\x00${person}`)
