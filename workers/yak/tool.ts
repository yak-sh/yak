import { asCaller } from '@yaks/platform/caller'
// What a connector tool IS, and the small kit for saying one: the shape of a
// row, what a running tool is handed, and the three questions every row asks
// before it does anything — which space, which app, and is this caller allowed
// there.
//
// It is here rather than in tools.ts because tools.ts is the roster, and a
// domain module contributes rows to it. A domain module that said its
// rows by importing the roster would be a cycle, and a cycle whose first
// symptom is a row half-built at module load. So the contract sits below both:
// tools.ts imports it to say the platform's own rows, connections.ts and views.ts
// import it to say theirs, and neither knows about the other.
//
// Nothing here decides anything a caller could not decide for themselves; it
// is the vocabulary a row is written in.
import { below, owner } from '@yaks/platform/tool-reach'
import type { Security } from '@yaks/mcp'
import { edits, type Level, mode, writes } from '@yaks/member'
import { appCodes, appStanding } from '@yaks/platform/app-authority'
import { appRoleStanding } from './directory.ts'
import type { Binding } from '@yaks/platform/connected-activity'
import type { Bundle, Comp } from '@yaks/graph'
import {
  CallError,
  commandRef as call,
  refusalWords as words,
} from '@yaks/tools/errors'
import { trashAdvice } from '@yaks/platform/directory'
import { EID, refuse, str, text } from '@yaks/tools/arguments'
import { Refused } from '@yaks/graph/errors'
import { sha256 } from '@yaks/graph/sha256'
import { nearest } from '@yaks/vocab'
import { restoreDrafts } from '@yaks/platform/draft-choice'
import * as AIM from '@yaks/platform/aim'
import { addressOf } from '@yaks/platform/query-line'
import {
  closestApps,
  fileAppMatches,
  fileTrashNext,
  rankedApps,
  RESERVED,
  SLUG,
} from '@yaks/platform/names'
import type { Steps } from '@yaks/tools/title'
import type { Image } from '@yaks/tools/value'
import {
  appStore,
  type Directory,
  META_STORE,
  type Page,
  type Seat,
} from './directory.ts'
import type { App, Role, Space } from '@yaks/platform/directory-types'
import type { Offered } from '@yaks/platform/purchases'
import { bound, type Env } from './env.ts'
import { directory } from './directory.ts'
import * as directoryPart from './directory.ts'
import type { Spend } from '@yaks/platform/workbench'
import type { OperatorScope } from './outlast.ts'
import { type Caller, titling, type Who } from './session.ts'
import { vouched } from '@yaks/platform/caller'
import type { Clock } from '@yaks/workerd/timing'
import type { Called } from '@yaks/code-mode'
import { routed } from '@yaks/workerd/hops'
import {
  caught,
  defect,
  type Hit,
  refused,
  toolTags,
} from '@yaks/workerd/defects'
import { allows, type Need } from '@yaks/platform/operator-route'

export type Ctx = {
  env: Env
  dir: Directory
  /** Open a directory view. After a write, refresh its reach too. */
  reopen?: (fresh?: boolean) => Directory
  person: string
  /** Whether this channel can reach the person’s connected MCP servers. Unsaid
   * at a door, where a credential narrowed to one space reaches none
   * (@yaks/platform/connected-mcp `reaches`). */
  remote?: boolean
  /** The app whose code is calling, as the person using it (./api/command
   * with `at`), and what they hold on it: it reaches only the sources that
   * person granted it and the connections it uses that they may call out
   * through (declared.ts `grants`). */
  app?: { space: Space; app: App; level?: Level | null }
  /** The page request when a member runs the tool directly. A failure on
   * an agent's own turn did not reach the member it works for. */
  memberRequest?: Request
  /** The invocation whose work a forwarded store call records as its source. */
  call?: string
  /** The script invocation whose file mount opens one draft across its calls. */
  fileDraftCall?: string
  /** The external connector conversation, when the call came through MCP. */
  activity?: Binding
  /** Route an Operator conversation returned by this call into its activity. */
  activityLink?: (call: string, space: string, open: unknown) => void
  /** An app admitted for this connector call. */
  activityApp?: (app: App) => void
  /** The transport session sealed for this person, if this call supplied one. */
  mcpSession?: string
  /** The connection's authenticated scope and local session for tool notices. */
  knockRecipient?: string
  /** Says what a call that outlasts its caller (outlast.ts) is doing now, for
   * a caller who hears it is still running: "restoring the sandbox's files". */
  doing?: (step: string) => void
  /** Mark when an Outlast run is about to reach an effect it cannot repeat. */
  beforeEffect?: () => Promise<void>
  // How this caller got in, when a door knows (mcp.ts sets it from
  // identity.ts `asking`): the session, a connector's token, or a CLI grant,
  // with what that credential says about itself. `about` reads it to answer
  // who is asking and until when, and `grant` reads it to refuse minting a
  // grant from a grant. Absent where nobody asked, as when the Operator runs
  // these tools for a person it already knows.
  who?: Caller
  // Where a caller who has not signed in is calling from (@yaks/workerd/rate `source`),
  // set by the anonymous door (mcp.ts `stranger`) so a tool that holds
  // strangers to a rate has a key to hold them by.
  source?: string
  // The tool list this door is serving and the version naming it (mcp.ts,
  // T-34277). Set after the tools are assembled, since it is made of them, so
  // only a tool running sees it — which `about` is.
  roster?: { version: string; names: string[] }
  // What the apps in reach say about themselves (standing.ts), read when it
  // is asked for, by the door that also puts the roster in
  // `initialize.instructions` (mcp.ts). `about` says it again, because a
  // client that cached the instructions at connect has no other way to read
  // them fresh.
  standing?: () => Promise<string>
  // The container time spent so far (sandbox.ts `Spend`), where a caller
  // holds one across calls and pays for it itself. A call without one gets a
  // fresh one, so a single tool call is its own budget, which is as much as
  // one call could spend anyway, since a command is capped at sandbox.ts
  // `TIMEOUT`.
  spend?: Spend
  // Told when a caller who writes has entered a space (`inSpace`, `inApp`),
  // by a door that will tell them what is unseen there once the write is done
  // (agent.ts `answered`), so that reading can begin beside the write
  // (unseen.ts `foresee`).
  ahead?: (space: Space, who: Who) => void
  // Where the call was admitted (`inSpace`, `inApp`): the space, the caller's
  // standing in it and its apps, as one snapshot read them, and where this
  // request then stood in its directory writes that could move routes or
  // permissions (hops.ts `routed`). What the answer says about the space
  // (agent.ts `answered`) stands on it while the request has made none since:
  // a write of values alone, as a meter's count or a sandbox's hold, leaves
  // the caller's seat where it was.
  entered?: Entered
  // The request's stopwatch (@yaks/workerd/timing), when the door keeps one: a write
  // names each round trip it waits on, and mcp.ts puts the marks on the
  // answer as `Server-Timing`, so a slow deploy says which hop was slow.
  clock?: Clock
  // Where a call that outlasts its caller hands the stages its run reported
  // (agent.ts `running`): the Operator puts them on the call's turn part
  // (operator-timing.ts), so a slow tool's trace says where its time went.
  staged?: (call: string, stages: string) => void
  // Where a code_mode run hands the nested calls its script made: the
  // Operator records each as a turn part of its own, on its tool's budget.
  called?: (call: string, nested: Called[]) => void
  // Set by a door whose callers give up on a call after about a minute
  // (mcp.ts): a tool that `outlasts` runs in an object that finishes it after
  // this call has answered (outlast.ts).
  outlast?: true
  /** The caller's stable receipt key on an outlasting connector request. */
  receipt?: string
  /** The verified Operator scope an outlasting call must reopen. */
  operatorScope?: OperatorScope
  /** The only app an error-triggered Operator turn may roll back. */
  rollbackApp?: string
  /** The Operator uses a separate roster for privileged platform reads. */
  surface?: 'operator'
  /** The sole app a scoped panel conversation reaches. */
  contentApp?: string
  /** Authority vouched by the proposal review runner for one proposal. */
  proposalReview?: { space: string; app: string; proposal: string }
  // The least role the tool being run declares (`Tool.role`), set by the
  // roster for the length of its call (tools.ts `TOOLS`): admitting the
  // caller to a space refuses a seat below it (`callerIn`).
  need?: Need
  buildApp?: 'member' | 'transfer'
  /** A paid-for app whose offer was withdrawn before its buyer came back
   * (install.ts): app_install copies it instead of looking up the name. */
  sold?: Offered
}

/** Where a call was admitted, as {@link Ctx} `entered` keeps it. */
export type Entered = {
  space: Space
  who: Who
  apps: App[] | null
  routed: number | undefined
}

/** Discard only the directory view, never carry its role or app into the next
 * operation. Callers must acquire both again before doing authorized work. */
/** Where an outlasting call's run hands its Server-Timing: onto the
 * request's clock, and to the Operator for the call's turn part. */
export let timedFor = (ctx: Ctx, call?: string) => (header: string) => {
  ctx.clock?.include(header)
  if (call) ctx.staged?.(call, header)
}

export let renew = (ctx: Ctx) => {
  if (ctx.reopen) ctx.dir = ctx.reopen(true)
}

export type Args = Record<string, unknown>

/** Which run a call that outlasts its caller (outlast.ts) joins: one asked in
 * the same credential's space with the same `fields`, every argument by
 * default. A call that asks for anything else is its own run, and never hears
 * another's answer. */
export let runOf = (
  args: Args,
  { who }: Pick<Ctx, 'who'>,
  fields: unknown[] = Object.keys(args).sort().map((key) => [key, args[key]]),
): string => sha256(JSON.stringify([who?.spaceEid ?? who?.space, ...fields]))

// What a tool answers: the text, the space it worked in (so the door can
// append what is unseen there), and, where code has something to read, the
// same answer as data. The text is for a person and may carry more than the
// answer (the unseen block); the value rides beside it as the answer's
// `output{value}` (agent.ts `answered`), which is what a program reads. A
// tool whose answer is its value alone says no words (`''`): the value is
// worded for whoever reads words, so the answer carries it once.
export type Out = {
  text: string
  /** The reply carries words without verified authorship. */
  heard?: true
  space?: Space
  value?: Record<string, unknown>
  images?: Image[]
}

export type Shape = {
  type: 'object'
  properties: Record<string, unknown>
  required?: string[]
  if?: Record<string, unknown>
  then?: Record<string, unknown>
}

export type Tool = {
  name: string
  // A short human title — a noun phrase, not a sentence. Both connector
  // directories require one on every tool, and a person picking through a
  // permission prompt reads it instead of the snake_case name.
  title: string
  // How a call reads to the person it is done for, as its declaration says: while
  // it runs and once it answered, with %{name} filled in (@yaks/tools
  // `Steps`).
  step?: Steps
  description: string
  // The names callers guess for it, as its declaration says (@yaks/graph `Tool`).
  guessed?: string[]
  // What this one does, as the four MCP hints (@yaks/graph `Tool`, emitted by
  // @yaks/mcp `annotated`). A host reads them to decide what it may call
  // without asking, so they say what the tool does and not what would be
  // convenient: readOnly for a pure look-up, destructive for what deletes or
  // cannot be undone, idempotent for a setter that converges, openWorld for
  // anything reaching past yaks.app. A write that says nothing is taken to be
  // destructive, so silence can only ever tighten a prompt.
  readOnly?: boolean
  // Which calls of a tool that writes only look, the way `readOnly` says it
  // of every call: a look-up's answer leaves the space's news for a write
  // (agent.ts `answered`), and reading it costs a seat and a tracker read.
  looksUp?: (args: Args) => boolean
  destructive?: boolean
  idempotent?: boolean
  openWorld?: boolean
  // What it declares about signing in (`_meta.securitySchemes`), where that is
  // not what the door declares for everything it lists: a tool anybody may
  // call says `noauth` (preauth.ts NOAUTH, mcp.ts signin).
  security?: Security[]
  meta?: Record<string, unknown>
  // It acts on the person's whole account rather than in one space: what it
  // reads or writes is found by the person alone, so the narrowing every
  // space-scoped tool meets in the directory never reaches it. A credential
  // narrowed to one space is refused it (`accounted`).
  account?: boolean
  // Where it is offered (@yaks/vocab `ToolDefinition`). One that names its
  // surfaces is outside the Operator's roster.
  surfaces?: ('cli' | 'mcp')[]
  // The least role in its space a call needs: `owner`, `editor`, `viewer`;
  // or `self`, what only the person may do, for themselves (mail as them, a
  // terminal signed in as them). Admitting the caller refuses a seat below it
  // (`callerIn`), and the Operator routes a call of it by it: one whose role
  // does not allow it goes to those whose role does (operator-route.ts).
  // Unsaid, a write needs an editor's and a read a viewer's, by its own
  // admission.
  role?: Need
  input: Shape
  // A tool that may take longer than a client waits for a call names the run
  // it joins ({@link runOf}): a door that lets calls outlast it (Ctx
  // `outlast`) runs this one as that key's run, in the caller's object for
  // the tool and target (outlast.ts).
  outlasts?: (
    args: Args,
    ctx: Ctx,
  ) => { key: string; patience?: number; progress?: string } | undefined
  /** The tool can resume preparation until it calls `beforeEffect`. */
  resumablePreparation?: true
  run: (ctx: Ctx, args: Args) => Promise<Out>
  recover?: (ctx: Ctx, args: Args) => Promise<Out | undefined>
}

/**
 * The tool, run only for a credential that reaches the whole account when it
 * says it acts on the account (`Tool.account`). A session on a custom domain,
 * a CLI grant naming a space, and the grant a build's sandbox is lent each
 * reach one space and nothing else of the person's (T-787).
 */
export let accounted = (tool: Tool): Tool =>
  tool.account
    ? {
      ...tool,
      run: (ctx, args) => {
        let narrowed = ctx.who?.space
        if (narrowed) {
          throw refuse(
            'access',
            `This credential reaches ${narrowed} and no other space, and ` +
              `${tool.name} acts on the whole account. Call it where you ` +
              'signed in to yaks.app itself: the connector, or the browser.',
          )
        }
        return tool.run(ctx, args)
      },
    }
    : tool

// A list a refusal names the caller's next choice from.
let listed = (names: string[]) => [...names].sort().join(', ')

/** The refusal of a space the caller holds no seat in, naming the account
 * the call carried and the spaces it does hold, so the next call names one of
 * them or is made as the account that holds the seat. It says nothing of the
 * space they named, so a stranger learns no more than before. */
export let notMember = async (
  ctx: Pick<Ctx, 'dir' | 'person' | 'who'>,
  space: Space,
  seats?: Seat[],
  write: boolean | 'owner' = false,
  target?: string,
  fileAdvice = false,
) => {
  let broad = !ctx.who?.space && !ctx.who?.spaceEid
  let choices = target && broad
    ? (await ctx.dir.reachable(ctx.person)).filter((
      { space: other, app, role },
    ) =>
      other.eid != space.eid && !other.trashed &&
      (!write || writes(role)) &&
      !app.trashed &&
      (app.slug == target || fileAppMatches([app], target).length > 0)
    ).map(({ space, app }) =>
      JSON.stringify({ space: space.slug, app: app.slug })
    )
    : []
  // Whose identity the call carried, said first: a client signed in with
  // another account than the one holding the seat (a box agent's admin
  // account beside its checks account, a connector on a second Google
  // account) learns which one to switch from, and a report of the refusal
  // reads as that account's, not the space's. A caller is told only their
  // own address.
  let as = ctx.person ? await ctx.dir.emailAt(ctx.person) : null
  return new CallError(
    'access',
    `${as ? `${as} is not` : 'not'} a member of ${space.slug}.`,
    words(
      choices.length
        ? `Retry with ${choices.sort().join(' or ')} as the target. `
        : '',
      await yours(ctx, seats, fileAdvice),
      ' If you have access through another account, make the call as that ' +
        "account: reconnect with it, or name it with the yak CLI's --as. " +
        'A support or admin agent never takes a seat: it makes the call as ' +
        'the platform admin (--as admin@bot.yak.sh), who acts in every space ' +
        `as its owner. To get access to ${space.slug}, ask an owner to invite you with `,
      call('member_add', {
        space: space.slug,
        email: '<your sign-in email>',
        role: write == 'owner' ? 'owner' : write ? 'editor' : 'viewer',
      }),
      '. Accept the invitation, then retry the original call.',
    ),
  )
}

let cited = (text: string, name: string, args?: Record<string, unknown>) => ({
  text,
  commands: [{ start: 0, end: text.length, name, args }],
})

let appList = (space?: string) =>
  cited(
    space ? `app_list(space: '${space}')` : 'app_list()',
    'app_list',
    space ? { space } : {},
  )

let firstDeploy = (space: string, slug: string) =>
  words(
    `For a first deploy in ${space}, create the app and its starter file with `,
    cited(
      'app_new ' + JSON.stringify({ space, slug, title: slug }),
      'app_new',
      { space, slug, title: slug },
    ),
    '. Use ',
    call('app_files'),
    ' to write your files, then release them with ',
    cited(
      'app_deploy ' +
        JSON.stringify({ space, app: slug, message: 'First release' }),
      'app_deploy',
      { space, app: slug, message: 'First release' },
    ),
    '.',
  )

// The spaces the caller holds a seat in and the exact next call naming one:
// the nearest to what they `named`, or, naming nothing, their own. A name
// none of theirs is near gets no retry, since any space it picked would be
// a guess at a different one. Holding none, how to get one.
let yours = async (
  ctx: Pick<Ctx, 'dir' | 'person'>,
  seats?: Seat[],
  active = false,
  named = '',
) => {
  let mine = seats ?? (ctx.person ? await ctx.dir.seats(ctx.person) : [])
  let open = mine.filter(({ space }) => !active || !space.trashed)
  let slugs = open.map(({ space }) => space.slug)
  if (slugs.length) {
    let pick = named
      ? nearest(named, slugs, 1)[0]
      : open.find((s) => s.own)?.space.slug ?? slugs.toSorted()[0]
    return words(
      `Your spaces are ${listed(slugs)}. `,
      pick
        ? `Retry with space: ${JSON.stringify(pick)}, or `
        : `None is named like ${named}; `,
      'call ',
      appList(),
      ' with no arguments to see every app in them.',
    )
  }
  return mine.length
    ? words('Your spaces are in the trash. Call ', appList(), ' to see them.')
    : words(
      'You are a member of no space yet. Call ',
      appList(),
      " to open your own space, sign up at https://yaks.app, or accept an invitation to someone's space.",
    )
}

// The space's Operator store, which a caller names as an app called
// `operator` after its page (/manage/<space>/operator): the doors it has.
let ownStore = (space: string) =>
  `The Operator's own store is no app: the Operator reads and writes it ` +
  `with self: true, and the platform's admin with yak admin query|apply ` +
  `${space} --operator. `

// The most of a space's apps a refusal names, closest first; app_list names
// them all.
let SHOWN = 8

/** The refusal of an app a space does not hold. The caller's standing is
 * admitted first. Reuse the space's roster when admission read it already. */
export let noApp = async (
  ctx: Pick<Ctx, 'dir' | 'person' | 'who'>,
  space: Space,
  slug: unknown,
  apps?: App[],
  retained = false,
  build?: { write: boolean; create: boolean; fileTarget?: boolean },
) => {
  let here = (apps ?? await ctx.dir.apps(space))
    .filter((a) => a.space == space.eid)
  let kept = here.filter((a) => a.trashed && a.slug == slug)
  if (!retained && kept.length && !space.trashed) {
    let drafts = await ctx.dir.openDraftsOf(kept)
    let recover = kept.flatMap((app) => {
      let ids = drafts.get(app.eid)!
      return ids.length ? [restoreDrafts(space.slug, app, ids)] : []
    })
    if (recover.length) {
      return new CallError(
        'conflict',
        recover.join('\n'),
        build?.fileTarget
          ? fileTrashNext({ space: space.slug, app: String(slug) })
          : undefined,
      )
    }
    if (build?.fileTarget && kept.length == 1) {
      let at = `${space.slug}/${kept[0].slug}`
      return new CallError(
        'conflict',
        trashAdvice(at, kept[0].eid),
        fileTrashNext({ space: space.slug, app: kept[0].slug }),
      )
    }
  }
  let active = here.filter((a) => !a.trashed)
  let ranked = rankedApps(String(slug), active.map((a) => a.slug))
    .map(({ name }) => name)
  let held = ranked.slice(0, SHOWN)
  let more = ranked.length - held.length
  let renamed = active.find((app) => app.slugs.includes(String(slug)))
  let home = slug == 'site' && active.find((app) => app.home)
  let local = renamed
    ? ` The app now uses ${space.slug}/${renamed.slug}.`
    : home
    ? ` The app at this space’s root URL is ${space.slug}/${home.slug}.`
    : ''
  let other = retained || !build && (renamed || home) ||
      ctx.who?.space || ctx.who?.spaceEid
    ? []
    : (await ctx.dir.reachable(ctx.person)).filter((s) =>
      s.space.eid != space.eid
    )
  // A read that names a space where an app goes (in=checks, checks/checks)
  // means the space's apps, which no app slug says: a name-alike app is a
  // guess at something else, so the retry is the read of every app instead.
  // Only the space the call already names, or one the caller reaches, is said.
  let spaceRead = !build && !renamed && !home &&
    (slug == space.slug || other.some((s) => s.space.slug == slug))
  let exact = build ? other.filter(({ app }) => app.slug == slug) : []
  let retry = exact.filter(({ role }) => !build?.write || writes(role))
    .map(({ space }) => JSON.stringify({ space: space.slug, app: slug }))
    .sort().join(' or ')
  let elsewhere = exact.length
    ? ` The app is in ${
      listed(exact.map(({ space, app }) => `${space.slug}/${app.slug}`))
    }.` +
      (retry
        ? ` Retry your call with ${retry} as its target.`
        : ' Ask an owner for write access there to make this call.')
    : closestApps(
      String(slug),
      other.map(({ space, app }) => `${space.slug}/${app.slug}`),
    )
  let first = build && typeof slug == 'string' && SLUG.test(slug)
    ? words(
      exact.length
        ? ''
        : ' No other space you can use for this call has that slug.',
      build.create && !renamed && !home && !space.trashed && !RESERVED.has(slug)
        ? words(' ', firstDeploy(space.slug, slug))
        : '',
    )
    : ''
  return new CallError(
    'missing',
    `App ${String(slug)} not found in space ${space.slug}.`,
    words(
      `no app ${slug} in ${space.slug}.`,
      local,
      spaceRead
        ? words(
          ` ${slug} is a space, not an app: app and in= each name one app, ` +
            `as <space>/<app>. Leave them out to read every app you can ` +
            `reach, or name one app `,
          appList(String(slug)),
          ' lists.',
        )
        : '',
      held.length
        ? ` Active apps (closest first): ${held.join(', ')}` +
          (more ? `, and ${more} more.` : '.') +
          (spaceRead ? '' : ` Retry with ${
            JSON.stringify(
              build
                ? { space: space.slug, app: held[0] }
                : { app: `${space.slug}/${held[0]}` },
            )
          } if that is the app you meant.`)
        : '',
      exact.length
        ? elsewhere
        : elsewhere && !spaceRead
        ? ` In your other spaces:${elsewhere}`
        : '',
      first,
      held.length || build && !build.create
        ? ''
        : build
        ? ' This space has no active apps.'
        : ' This space has no active apps.',
      !held.length && !build ? words(' ', call('app_new'), ' makes one.') : '',
      // A space named where an app goes may mean that space's own store,
      // which is no app either.
      slug == 'operator' || spaceRead
        ? ` ${ownStore(spaceRead ? String(slug) : space.slug).trimEnd()}`
        : '',
      retained && here.some((a) => a.trashed)
        ? ` In the trash: ${
          here.filter((a) => a.trashed).slice(0, SHOWN)
            .map((a) => `${a.slug} (eid ${a.eid})`).join(', ')
        }.`
        : '',
      ' ',
      appList(space.slug),
      ' lists active app slugs and trash eids.',
      retained
        ? ' Use an active app slug or the eid listed for a deleted app.'
        : words(
          ' Use an active app slug. ',
          call('store_inspect'),
          ' and ',
          call('store_writes'),
          ' accept trash eids.',
        ),
    ),
  )
}

// The two arguments nearly every tool takes, so each word here is sent once
// per tool on every listing.
export let SPACE = str(AIM.SPACE)
export let APP = str(AIM.APP)

// The head a write into an app's store wears when the platform makes it for
// somebody: the caller vouched for, and their name, so the rows carry their
// byline instead of the platform's (session.ts `titling`).
export let byCaller = async (ctx: Ctx, who: Who) => ({
  ...vouched(who),
  ...await titling(ctx.dir, who.person),
})

// The space the caller means when they name none: the one that is theirs.
// Signing in mints it, so this is one lookup and never a question; a person
// who signed in before that existed, or who was invited into somebody else's
// space before they ever had one, gets theirs on this very call (T-32482,
// T-33142). Belonging to a space is not having one — defaulting to a space
// the caller is only a member of aimed app_install at the inviter's space.
//
// Naming the APP is naming the space — the one they can reach that holds
// that slug, among the spaces they own or have accepted a seat in: an
// invitation not yet accepted is no seat (invite.ts, T-37880), so a stranger's
// space never answers to a name their agent says. An app's own tool (declared.ts) knows its store and asks
// nothing, so the generic tier asking a member of two spaces to also name
// one read as the platform forgetting what it had just been told (C-32730
// item 6). Two spaces holding the same slug is the one genuine question, and
// only then are the names said.
//
// An Operator means its own space, and a grant for one space means that one
// (grants.ts `narrowed`): after the app, since an app it was let in to work
// on lives in another space, and before the spaces the person owns, which
// for an admin's or a PA's Operator are many.
//
// `holding` is the spaces holding the app when the directory said them
// already (`entered`).
export let ownSpace = async (
  ctx: Ctx,
  app?: unknown,
  holding?: Space[],
): Promise<Space> => (await ownSeat(ctx, app, holding)).space

let personal = (owned: Awaited<ReturnType<Directory['seats']>>) =>
  owned.length > 1 ? owned.find((s) => s.own) : owned[0]

/** The space the call already implies, without creating a space. */
export let defaultSpace = async (ctx: Ctx): Promise<Space | undefined> =>
  await ctx.dir.narrowedTo() ??
    personal(await ctx.dir.seats(ctx.person, 'owner'))?.space

// The space a call means, with the caller's seat in it where the read that
// found it said it: the one space they own, read with their seats, is theirs
// as owner, so admitting them asks nothing more.
let ownSeat = async (
  ctx: Ctx,
  app?: unknown,
  holding?: Space[],
): Promise<{ space: Space; role?: Role }> => {
  if (typeof app == 'string' && app) {
    holding ??= await held(ctx, app)
    if (holding.length == 1) return { space: holding[0] }
    if (holding.length > 1) {
      throw refuse(
        'arguments',
        `space: name one of ${
          holding.map((s) => s.slug).join(', ')
        } — each has an app ${app}. Retry with space: ${
          JSON.stringify(holding[0].slug)
        } and app: ${JSON.stringify(app)}.`,
      )
    }
  }
  let narrow = await ctx.dir.narrowedTo()
  if (narrow) return { space: narrow }
  let owned = await ctx.dir.seats(ctx.person, 'owner')
  // A person who owns several spaces means their own one, the space whose
  // seat says so (directory.ts `own`), as an Operator means its own.
  let mine = personal(owned)
  if (mine) return { space: mine.space, role: mine.role }
  if (owned.length > 1) {
    throw refuse(
      'arguments',
      `space: name one of ${owned.map((s) => s.space.slug).join(', ')} — ` +
        'you own several spaces, so a call that names no space has no one ' +
        `space to mean. Send space: ${
          JSON.stringify(owned[0].space.slug)
        } or another of them; naming the app ` +
        'alone is enough where only one of them holds it.',
    )
  }
  // The legacy default may mint its space. That internal write uses an
  // authoritative client and starts a new scope before any role is used.
  let space =
    await (ctx.reopen
      ? directory(bound(ctx.env.DIRECTORY, directoryPart.fetch, ctx.env))
      : ctx.dir).own(ctx.person)
  if (ctx.reopen) {
    return { space: (await reacquire(ctx, space, undefined, false)).space }
  }
  return { space }
}

// The caller's spaces holding a live app at `app`. An app in the trash does
// not hold its slug against a live one (erase.ts, T-34430): it answers
// nothing anywhere else, and a person who deleted their `garden` should not
// be asked which garden they meant. It is still reachable by naming its
// space, which is what `app_restore` says when two of them spell one slug.
// Nor does an app of a space in the trash.
let held = async (ctx: Ctx, app: string) => {
  let holding: Space[] = []
  for (let space of await ctx.dir.spaces(ctx.person)) {
    let here = await ctx.dir.app(space, app)
    if (here && !here.trashed && !space.trashed) holding.push(space)
  }
  return holding
}

// The platform's admin: an owner of the meta space, the seat every platform
// act answers to (sell.ts `fees`, tunnel.ts). The space and the person's seats
// are asked at once, and the seats are what the rest of a request asks of
// them too (directory.ts `sitting`).
export let admin = async (
  { dir, person }: {
    dir: Pick<Ctx['dir'], 'platform' | 'sitting'>
    person: Ctx['person']
  },
): Promise<boolean> => {
  let [meta, seats] = await Promise.all([
    dir.platform(),
    person ? dir.sitting(person) : new Map(),
  ])
  return !!meta && seats.get(meta.eid) == 'owner'
}

// The caller's standing in a space: their seat's, or the platform's. The
// platform's admin stands as an owner in every space without a seat in it, so
// support acts on a person's space (its connections and keys, its apps'
// settings, store reads and repairs, releases) at every door that admits a
// caller here, and nobody joins a space to help in it (T-6877). Writes still
// go through the store's own rules and journal, recorded as the admin acting
// through the call's session.
//
// `seat` is the role when it was read already, in the same snapshot as the
// space (`reacquire`). The platform is asked only when the seat is `short` of
// what the call needs, so a member's own call reads the directory once.
let roleIn = async (
  ctx: Ctx,
  space: Space,
  short: (role: Role | null) => boolean,
  seat?: Role | null,
): Promise<{ role: Role | null; administrative?: boolean }> => {
  let role = seat !== undefined ? seat : await ctx.dir.role(space, ctx.person)
  if (!short(role)) return { role }
  return await admin(ctx)
    ? { role: 'owner', administrative: true }
    : { role, administrative: false }
}

// The space a call names with the caller's seat in it, its apps (the one it
// names among them) and, where the door says `over`, whether the caller is
// the platform's admin: one snapshot of the directory (directory.ts `page`),
// so a door admits a call in one trip. A call naming an app and no space
// reads the one space of theirs holding it the same way (directory.ts
// `holding`). Any other space it means without naming is read as `ownSeat`
// reads it, and one found only at an address it has left as `named` does,
// each with the caller's seat after where that read did not say it.
let entered = async (
  ctx: Ctx,
  args: Args,
  over: boolean,
  app?: string,
  fileAliases = false,
  every = true,
): Promise<{ space: Space; page?: Partial<Page> }> => {
  if (args.space == null && app) {
    let found = await ctx.dir.holding(app, ctx.person, over, every)
    if (found?.page?.space) return { space: found.page.space, page: found.page }
    if (found?.holding.length) {
      return { space: await ownSpace(ctx, app, found.holding) }
    }
    let identified = await ctx.dir.appId(app).catch((e) => {
      if (e instanceof Refused) return null
      throw e
    })
    let home = identified && await ctx.dir.at(identified.space)
    if (home && identified) {
      let page = await ctx.dir.page(home.slug, null, ctx.person, over, true)
      let target = page.roster?.find((a) => a.eid == identified.eid)
      if (page.space && target && (page.role || page.administrative)) {
        return { space: page.space, page: { ...page, app: target } }
      }
    }
    if (fileAliases) {
      let reachable = (await ctx.dir.reachable(ctx.person)).filter((row) =>
        !row.space.trashed
      )
      let matches = new Set(
        fileAppMatches(reachable.map((row) => row.app), app),
      )
      let at = reachable.filter((row) => matches.has(row.app))
      if (at.length == 1) {
        let page = await ctx.dir.page(
          at[0].space.slug,
          at[0].app.slug,
          ctx.person,
          over,
          true,
        )
        if (page.space && page.app?.eid == at[0].app.eid) {
          return { space: page.space, page }
        }
      }
      if (at.length > 1) {
        throw refuse(
          'arguments',
          `Several apps match ${JSON.stringify(app)}. Pass one of: ` +
            at.map((row) => `${row.space.slug}/${row.app.slug}`).sort().join(
              ', ',
            ),
        )
      }
    }
    if (found) return { space: await ownSpace(ctx, app, found.holding) }
  }
  // An empty space is one left out, as a model sends a blank it means as
  // nothing.
  if (args.space === '') delete args.space
  if (args.space == null) {
    let { space, role } = await ownSeat(ctx, args.app)
    return { space, ...role ? { page: { role } } : {} }
  }
  if (typeof args.space != 'string') {
    throw refuse(
      'arguments',
      `space: pass a space slug as text. ${await yours(
        ctx,
        undefined,
        true,
      )} ` +
        'Leave space out for your own space.',
    )
  }
  let slug = args.space
  let page = await ctx.dir.page(slug, app ?? null, ctx.person, over, every)
  return page.space
    ? { space: page.space, page }
    : { space: await named(ctx, slug) }
}

// The space a call names by its address. An assistant remembers a space by
// the name it last used, and the space answers there still (D-131924). A name that never
// was one is often a guess at the caller's own (`nottawa` for
// `nottawatownship`), so the refusal names theirs, as `notMember` does.
// It names it by its slug, or by its id as conversation_projects lists it;
// an id is read as its slug, so a narrowed directory still decides.
let named = async (ctx: Ctx, slug: string, seats?: Seat[]) => {
  let space = await ctx.dir.space(
    EID.test(slug) ? (await ctx.dir.at(slug))?.slug ?? slug : slug,
  )
  if (space) return space
  // An address the space left still names it, as its old hostname still
  // redirects there.
  let moved = await ctx.dir.formerly(slug)
  if (moved) return moved
  if (!SLUG.test(slug)) {
    throw refuse(
      'arguments',
      words(
        `space: pass a space slug or eid, not ${JSON.stringify(slug)}. `,
        await yours(ctx, seats, false, slug),
      ),
    )
  }
  seats ??= ctx.person ? await ctx.dir.seats(ctx.person) : []
  if (seats.some(({ space }) => space.slug == slug || space.eid == slug)) {
    throw refuse(
      'access',
      words(
        `this connection cannot open ${slug} — `,
        appList(),
        ' lists the spaces it can open. ',
        'Reconnect with an account or session that can open the requested space.',
      ),
    )
  }
  throw refuse(
    'missing',
    words(
      `no space ${slug}. `,
      await yours(ctx, seats, false, slug),
      EID.test(slug) ? '' : words(' ', makeSpace(slug)),
    ),
  )
}

// How to make the space a call named, where none has that slug.
let makeSpace = (slug: string) =>
  words(
    `To make ${slug}, call `,
    cited(
      'space_new ' + JSON.stringify({ slug, title: '<its name>' }),
      'space_new',
      { slug, title: '<its name>' },
    ),
    '.',
  )

// The caller in the space: a member reads, an owner or editor writes.
let callerIn = async (
  ctx: Ctx,
  space: Space,
  write: boolean | 'owner',
  over: boolean,
  seat?: Role | null,
  administrative?: boolean,
  app?: App | null,
  appGrant?: () => Promise<string[] | undefined>,
  target?: string,
  fileAdvice = false,
) => {
  if (
    ctx.who?.spaceEid
      ? ctx.who.spaceEid != space.eid
      : ctx.who?.space && ctx.who.space != space.slug
  ) {
    let own = ctx.who?.space
    throw refuse(
      'access',
      words(
        own
          ? `this credential reaches only ${own}, so it cannot open ${space.slug}. ` +
            `Leave space out, or name ${own}, to read ${own}; `
          : `this credential reaches one other space, not ${space.slug}; `,
        appList(),
        ` lists every space it opens. To open ${space.slug}, `,
        'connect with a credential that reaches it.',
      ),
    )
  }
  let short = (role: Role | null) =>
    !role || write == 'owner' && role != 'owner' || !!write && !writes(role) ||
    !!ctx.need && ctx.need != 'self' && !allows(role, ctx.need)
  let standing = administrative === undefined
    ? await roleIn(ctx, space, short, seat)
    : administrative
    ? { role: 'owner' as const, administrative }
    : {
      role: seat !== undefined ? seat : await ctx.dir.role(space, ctx.person),
      administrative,
    }
  let who = asCaller(ctx, standing.role)
  // Where the door says `over`, an owner who is the admin stands as the admin
  // too, so personal rows open to them in the platform's own space as in any
  // other.
  if (standing.administrative ?? (over && await admin(ctx))) {
    who.administrative = true
  }
  let grants = who.role != 'owner' && app && appGrant
    ? await appGrant()
    : undefined
  if (app && ctx.buildApp && who.role != 'owner') {
    let code = appStanding(who.role, grants)
    if (appCodes(code)) Object.assign(who, code)
    else {
      let grant = ctx.buildApp == 'transfer'
        ? await ctx.dir.grant(app, ctx.person)
        : null
      if (grant?.build && grant.access == 'editor') {
        who.role = 'editor'
        who.guest = true
      } else if (who.role || grants?.length) {
        throw refuse(
          'access',
          `Only a space owner or a full editor of this app can access its source and releases. Ask a ${space.slug} owner or full editor to make this change.`,
        )
      }
    }
  } else if (who.role != 'owner' && app && appGrant) {
    Object.assign(
      who,
      await appRoleStanding(ctx.env, space, app, who.role, grants),
    )
  }
  if (write == 'owner') owner({ space, who })
  if (!who.role) {
    throw await notMember(
      ctx,
      space,
      undefined,
      write,
      target,
      fileAdvice,
    )
  }
  if (
    write &&
    !(app && appGrant && !ctx.buildApp
      ? edits(mode(app.access), who.role)
      : writes(who.role))
  ) throw below(space, 'editor')
  if (ctx.need && ctx.need != 'self' && !allows(who.role, ctx.need)) {
    throw below(space, ctx.need)
  }
  return who
}

// Something in the trash (erase.ts) is asleep: its store answers nothing
// (graph.ts `#sleep`) and its addresses serve nothing, so a door that names
// it says where it is and the call that brings it back, rather than writing
// what nothing will serve or relaying a sleeping store's 404. Only the
// trash's own doors reach past this: app_delete and app_restore for an app
// (`inBin`), space_delete and space_restore for a space (`spaceBin`).
let awake = async (
  ctx: Ctx,
  space: Space,
  who: Who,
  app?: App,
  preview = false,
  fileTarget?: string,
  unnamed = false,
) => {
  if (space.trashed) {
    // Administrative app access can stand in for an owner seat on the app
    // call. A space restore uses the role from the caller's space scope.
    let role = who.administrative
      ? await ctx.dir.role(space, ctx.person)
      : who.role
    let restore = cited(
      `space_restore(space: '${space.slug}')`,
      'space_restore',
      { space: space.slug },
    )
    let hint = (preview || fileTarget) && role != 'owner'
      ? words(
        'ask an owner to call ',
        restore,
        preview ? words(', then retry ', call('app_preview')) : '',
      )
      : role == 'owner'
      ? words(restore, ' brings it back')
      : 'ask an owner of the space to restore it'
    throw new CallError(
      'conflict',
      words(`${space.slug} is in the trash — `, hint),
      fileTarget
        ? fileTrashNext({ space: space.slug, app: fileTarget }, {
          spaceTrashed: true,
        })
        : preview && role == 'owner'
        ? words('Then retry ', call('app_preview'), '.')
        : app
        ? undefined
        : await elsewhere(ctx, space, unnamed, role == 'owner'),
    )
  }
  if (app?.trashed) {
    throw refuse('conflict', trashAdvice(`${space.slug}/${app.slug}`, app.eid))
  }
}

// After a call into a space in the trash, app_new's: where the call went
// when it named none (the caller's own space, which they may not know by its
// slug), the retry once it is back, and the caller's spaces that are not in
// the trash, each as good a place.
let elsewhere = async (
  ctx: Ctx,
  space: Space,
  unnamed: boolean,
  restores: boolean,
) => {
  let open = (ctx.person ? await ctx.dir.seats(ctx.person) : [])
    .filter((s) => !s.space.trashed && s.space.eid != space.eid)
    .map((s) => s.space.slug)
  return [
    unnamed ? `The call named no space, so it went to ${space.slug}.` : '',
    restores ? 'Restore it, then retry the call.' : '',
    open.length
      ? `Or retry it naming another of your spaces as space: ${listed(open)}.`
      : '',
  ].filter(Boolean).join(' ') || undefined
}

// An app named with its space, `jeff/hollow-dice`, as its address reads:
// the call's arguments say both apart from here on, for the tool after
// admission too. A space named twice and differently is the caller's own
// contradiction.
export let apart = (args: Args) => {
  let at = addressOf(args.space, args.app)
  if (at) Object.assign(args, at)
}

let seated = async (
  ctx: Ctx,
  args: Args,
  write: boolean | 'owner',
  over: boolean,
  trash: boolean,
) => {
  apart(args)
  let named = args.space != null && args.space !== ''
  let selected: Space | undefined
  for (let attempt = 0;; attempt++) {
    let scope = { ...ctx, dir: ctx.reopen?.() ?? ctx.dir }
    // The call's directory from this attempt's first read: what a tool asks
    // beside admitting its caller travels in admission's trip.
    ctx.dir = scope.dir
    try {
      let { space, page } = selected
        ? { space: await scope.dir.at(selected.eid), page: undefined }
        : await entered(scope, args, over)
      if (!space) throw refuse('missing', 'the selected space no longer exists')
      selected = space
      // A space's own trash doors are its owners' alone: the platform's
      // standing never deletes or restores a space.
      let who = await callerIn(
        scope,
        space,
        write,
        over,
        page?.role,
        trash ? false : page?.administrative,
      )
      if (write && !trash) {
        await awake(scope, space, who, undefined, false, undefined, !named)
      }
      admitted(ctx, space, who, page?.roster)
      if (write) ctx.ahead?.(space, who)
      return { space, who }
    } catch (error) {
      if (!ctx.reopen || attempt >= 2 || !unavailable(error)) throw error
    }
  }
}

export let unavailable = (error: unknown) =>
  error != null && typeof error == 'object' && 'status' in error &&
  error.status === 503

/** Reacquire a held target by identity after a directory commit. This never
 * reruns slug/default selection and returns new metadata, standing and door
 * together. Old doors stay invalid; no effects are retried. */
export let reacquire = async (
  ctx: Ctx,
  previous: Pick<Space, 'eid'>,
  held?: Pick<App, 'eid'>,
  write = true,
  over = false,
  trash = false,
) => {
  for (let attempt = 0;; attempt++) {
    let scope = { ...ctx, dir: ctx.reopen?.(true) ?? ctx.dir }
    try {
      let now = await scope.dir.target(previous.eid, ctx.person, held?.eid)
      let { space } = now
      let app = now.app ?? undefined
      if (!space || held && !app) {
        throw refuse('missing', 'the authorized target no longer exists')
      }
      let who = await callerIn(
        scope,
        space,
        write,
        over,
        now.role,
        undefined,
        app,
        app && scope.buildApp ? () => Promise.resolve(now.grants) : undefined,
      )
      if (!trash) await awake(scope, space, who, app)
      ctx.dir = scope.dir
      // Read after the write, this seat is what the answer stands on until
      // the call writes again (agent.ts `answered`), which reads it no more.
      admitted(ctx, space, who)
      if (app) ctx.activityApp?.(app)
      return {
        space,
        app,
        who,
        store: app ? appStore(ctx.env.STORE, space, app, ctx.env) : undefined,
      }
    } catch (error) {
      // Only these provisional reads restart. No rights escaped, and no
      // tool, compiler, directory write or Store write is replayed.
      if (!ctx.reopen || attempt >= 2 || !unavailable(error)) throw error
    }
  }
}

// Noted on the call (`Ctx.entered`), for its answer to stand on.
let admitted = (ctx: Ctx, space: Space, who: Who, apps?: App[] | null) => {
  ctx.entered = { space, who, apps: apps ?? null, routed: routed(META_STORE) }
}

// The caller in the space a call names. A write into a space in the trash is
// refused; reading one still answers (app_list says what is in it).
export let inSpace = (ctx: Ctx, args: Args, write = false, over = false) =>
  seated(ctx, args, write, over, false)

/** The caller writing in a space they own. */
export let owns = async (ctx: Ctx, args: Args) =>
  owner(await inSpace(ctx, args, true))

/** The owner writing in a space wherever it is, the trash included: the
 * trash's own doors, space_delete and space_restore, which only the space's
 * own owners call. */
export let spaceBin = (ctx: Ctx, args: Args) =>
  seated(ctx, args, 'owner', false, true)

// A listing already has the caller's seats. Look up addresses it lacks,
// including former slugs, and reuse its seats for the refusal's alternatives.
// The platform's admin stands as an owner where they hold no seat (`roleIn`),
// marked `administrative` so an answer can say the seat is not theirs.
export let seatIn = async (
  ctx: Ctx,
  slug: string,
  seats?: Seat[],
): Promise<(Pick<Seat, 'space' | 'role'> & { administrative?: true })[]> => {
  let seat = seats?.find((s) => s.space.slug == slug)
  if (seat) return [seat]
  let space = await named(ctx, slug, seats)
  let role = await ctx.dir.role(space, ctx.person)
  if (role) return [{ space, role }]
  if (await admin(ctx)) {
    return [{ space, role: 'owner', administrative: true }]
  }
  throw await notMember(ctx, space, seats)
}

// The caller's seat and the app are two directory reads with nothing between
// them, so they go together; a refusal of the caller still comes first, and
// the trash next: an app in it, or in a space in it, is refused at every door
// but its own (`awake`).
export let inApp = (
  ctx: Ctx,
  args: Args,
  write = false,
  over = false,
  advice?: 'first-deploy',
) => reached(ctx, args, write, over, false, false, advice)

/** The app's source and drafts, through the same admission as build tools. */
export let inAppCode = (ctx: Ctx, args: Args, write = false) =>
  reached(ctx, args, write, false, false, false, undefined, undefined, true)

/** File operations can use an app's former address or exact title. An
 * existence probe for a first push uses only the requested slug. */
export let inAppFiles = (
  ctx: Ctx,
  args: Args,
  write: boolean,
  allowMissing: boolean,
) =>
  reached(ctx, args, write, !write, false, false, 'first-deploy', {
    allowMissing,
  })

/** Preview accepts the same app addresses as file reads. */
export let inPreviewApp = (ctx: Ctx, args: Args, write: boolean) =>
  reached(ctx, args, write, false, false, false, undefined, {
    allowMissing: false,
    preview: true,
  })

/** The app's data is open to its guests too. */
export let inAppRows = (ctx: Ctx, args: Args, write = false, over = true) =>
  reached(ctx, args, write, over, false, true)

/** Read a retained app's store without restoring it. The caller still needs
 * a seat; the diagnostic tools additionally require ownership. */
export let retainedApp = (ctx: Ctx, args: Args, over = false) =>
  reached(ctx, args, false, over, true)

/** The app a call names wherever it is, its own trash included: the trash's
 * own doors, app_delete and app_restore. A space in the trash is still
 * refused, since space_restore is what brings its apps back. */
export let inBin = (ctx: Ctx, args: Args, over = false) =>
  reached(ctx, args, true, over, true)

type AppTarget = {
  space: Space
  app: App
  who: Who
  store: ReturnType<typeof appStore>
}

function reached(
  ctx: Ctx,
  args: Args,
  write: boolean,
  over: boolean,
  trash: boolean,
  rows?: boolean,
  advice?: 'first-deploy',
  files?: undefined,
  code?: boolean,
): Promise<AppTarget>
function reached(
  ctx: Ctx,
  args: Args,
  write: boolean,
  over: boolean,
  trash: boolean,
  rows: boolean,
  advice: 'first-deploy' | undefined,
  files: { allowMissing: false; preview?: true },
): Promise<AppTarget>
function reached(
  ctx: Ctx,
  args: Args,
  write: boolean,
  over: boolean,
  trash: boolean,
  rows: boolean,
  advice: 'first-deploy' | undefined,
  files: { allowMissing: boolean },
): Promise<AppTarget | { space: Space; app: null; who: Who; store: undefined }>
async function reached(
  ctx: Ctx,
  args: Args,
  write: boolean,
  over: boolean,
  trash: boolean,
  rows = false,
  advice?: 'first-deploy',
  files?: { allowMissing: boolean; preview?: true },
  code = false,
) {
  let selectedSpace: Space | undefined
  let selectedApp: App | undefined
  apart(args)
  let slug = text(args.app, 'app')
  for (let attempt = 0;; attempt++) {
    let scope = { ...ctx, dir: ctx.reopen?.() ?? ctx.dir }
    if (code || files) scope.buildApp ??= 'member'
    // As in `seated`: the call's directory from this attempt's first read.
    ctx.dir = scope.dir
    try {
      let { space, page } = selectedSpace
        ? { space: await scope.dir.at(selectedSpace.eid), page: undefined }
        : await entered(
          scope,
          args,
          over,
          slug,
          files && !files.allowMissing,
          // Read-only app_files answers carry no space news. Resolve aliases
          // or explain a miss with the roster only if the direct lookup fails.
          !files || !!files.preview || write,
        )
      if (!space) throw refuse('missing', 'the selected space no longer exists')
      selectedSpace = space
      // Bind identities as soon as a target has been observed. A failed
      // provisional admission never reselects an already observed entity.
      let refused: Refused | undefined
      let app = selectedApp
        ? (await scope.dir.appAt(selectedApp.eid))?.app
        : page?.app ??
          await scope.dir.findApp(space, slug, trash).catch((e) => {
            if (!(e instanceof Refused)) throw e
            refused = e
            return null
          })
      let roster = page?.roster ?? undefined
      if (!app && !refused && files && !files.allowMissing) {
        roster ??= await scope.dir.apps(space)
        let matches = fileAppMatches(roster, slug)
        if (matches.length == 1) app = matches[0]
        if (matches.length > 1) {
          refused = new Refused(
            `Several apps match ${JSON.stringify(slug)}. Pass one of: ` +
              matches.map((a) => `${space.slug}/${a.slug}`).sort().join(', '),
          )
        }
      }
      if (app) selectedApp = app
      let target = app?.space == space.eid ? app : null
      // A stranger learns no target existence from a failed admission.
      let who = await callerIn(
        scope,
        space,
        write,
        over,
        page?.role,
        page?.administrative,
        target,
        (rows || scope.buildApp) && target
          ? async () =>
            page?.grants
              ? page.grants.get(target.eid)
              : (await scope.dir.appGrants(target, scope.person)).map((grant) =>
                grant.access
              )
          : undefined,
        slug,
        !!files,
      )
      if (files && space.trashed) {
        await awake(
          scope,
          space,
          who,
          undefined,
          !!files.preview,
          files.preview ? undefined : target?.slug ?? slug,
        )
      }
      if (refused) throw refused
      if (!app || app.space != space.eid) {
        let missing = await noApp(
          scope,
          space,
          slug,
          roster,
          trash,
          advice && {
            write,
            fileTarget: files && !files.allowMissing,
            create: writes(
              who.administrative
                ? page?.role ?? await scope.dir.role(space, ctx.person)
                : who.role,
            ),
          },
        )
        if (files?.allowMissing && missing.code == 'missing') {
          return { space, app: null, who, store: undefined }
        }
        throw missing
      }
      if (files && !files.preview && app.trashed) {
        let at = `${space.slug}/${app.slug}`
        let current = roster
          ? roster.find((other) => other.slug == app.slug && !other.trashed)
          : await scope.dir.app(space, app.slug)
        throw new CallError(
          'conflict',
          trashAdvice(at, app.eid),
          fileTrashNext({ space: space.slug, app: app.slug }, {
            live: current && !current.trashed
              ? { space: space.slug, app: current.slug }
              : undefined,
          }),
        )
      }
      await awake(scope, space, who, trash ? undefined : app)
      admitted(ctx, space, who, who.guest ? [app] : page?.roster)
      ctx.activityApp?.(app)
      if (write && !who.guest) ctx.ahead?.(space, who)
      return {
        space,
        app,
        who,
        store: appStore(ctx.env.STORE, space, app, ctx.env),
      }
    } catch (error) {
      if (!ctx.reopen || attempt >= 2 || !unavailable(error)) throw error
    }
  }
}

let accountOf = async (ctx: Ctx): Promise<Hit | undefined> => {
  if (!ctx.person) return undefined
  let test = await ctx.dir.tested(ctx.person).catch((error) => {
    caught(error, { request: 'read reporting account', person: ctx.person })
    return false
  })
  return { id: ctx.person, account: test ? 'test' : 'person' }
}

/** A connector failure keeps the named tool, space, app, client and account.
 * A write a tool's store kept is its answer, already reported where it was
 * held back ({@link refused}). */
export let reporter =
  (ctx: Ctx, client?: string) =>
  async (err: unknown, call?: Bundle, tool?: string) => {
    if (refused(err)) return
    defect(err, {
      ...toolTags(tool, (call?.call as Comp | undefined)?.args),
      client,
    }, { hit: await accountOf(ctx) })
  }
