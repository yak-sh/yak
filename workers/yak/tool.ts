import { admissionOf, type Entered } from '@yaks/platform/admission'
export {
  admin,
  apart,
  defaultSpace,
  noApp,
  notMember,
  seatIn,
  unavailable,
} from '@yaks/platform/admission'
export type { Entered }
import type { Answer as Out } from '@yaks/platform/app-tools'
export type { Out }
import type { ToolDefinition } from '@yaks/vocab/tools'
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
import { type Level } from '@yaks/member'
import {
  appRoleStanding,
  appStore,
  type Directory,
  directory,
} from './directory.ts'
import type { Binding } from '@yaks/platform/connected-activity'
import type { Bundle, Comp } from '@yaks/graph'
import { refuse, str } from '@yaks/tools/arguments'
import { sha256 } from '@yaks/graph/sha256'
import * as AIM from '@yaks/platform/aim'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Offered } from '@yaks/platform/purchases'
import { bound, type Env } from './env.ts'
import * as directoryPart from './directory.ts'
import type { Spend } from '@yaks/platform/workbench'
import type { OperatorScope } from './outlast.ts'
import { type Caller, titling, type Who } from './session.ts'
import type { Clock } from '@yaks/workerd/timing'
import type { Called } from '@yaks/code-mode'
import {
  caught,
  defect,
  type Hit,
  refused,
  toolTags,
} from '@yaks/workerd/defects'
import { type Need } from '@yaks/platform/operator-route'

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

export type Shape = {
  type: 'object'
  properties: Record<string, unknown>
  required?: string[]
  if?: Record<string, unknown>
  then?: Record<string, unknown>
}

/** A declared tool, with its code bound to take the caller. Its schema leaves
 * out that it knows no other arguments, as it is published. */
export type Tool = Omit<ToolDefinition, 'inputSchema'> & {
  name: string
  title: string
  inputSchema: Shape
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

// The two arguments nearly every tool takes, so each word here is sent once
// per tool on every listing.
export let SPACE = str(AIM.SPACE)
export let APP = str(AIM.APP)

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

/** Admission (@yaks/platform/admission) over this Worker's stores and
 * directory. */
export let {
  byCaller,
  ownSpace,
  reacquire,
  inSpace,
  owns,
  spaceBin,
  inApp,
  inAppCode,
  inAppFiles,
  inPreviewApp,
  inAppRows,
  retainedApp,
  inBin,
} = admissionOf<Ctx>({
  whole: ({ env }) => directory(bound(env.DIRECTORY, directoryPart.fetch, env)),
  store: ({ env }, space, app) => appStore(env.STORE, space, app, env),
  standing: ({ env }, space, app, role, roles) =>
    appRoleStanding(env, space, app, role, roles),
  titling: (dir, person) => titling(dir, person),
})
