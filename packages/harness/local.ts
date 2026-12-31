// Provider-backed capabilities lent to the native runner. Sessions see the
// graph and machines, never a host checkout. Credentials, MCP and diagnostics
// remain host integrations; shell and file work is routed through providers.

import * as systemProcess from '@yaks/process/system'

import type { Model } from '@yaks/model'
import { type Bundle, offered, toolName } from '@yaks/graph'
import {
  type ChildLimits,
  contextManagement,
  type Step,
  type Tool,
} from '@yaks/session'
import { watchMigrations } from '@yaks/sqlite/migration'
import { render as tree } from '@yaks/react'
import type { ReactElement } from 'react'
import { type Agent, agent, type Opts as AgentOpts } from './agent.ts'
import { authorize } from './mcp_authorize.ts'
import type { MCPAuthAction, MCPAuthReply } from './mcp_auth.ts'
import { mcpTools } from './mcp.ts'
import { streamingEnabled } from './streaming.ts'
import { imageContext, registered, sentContext } from './artifact_tools.ts'
import { diagnostics, type FailureContext } from './diagnostics.ts'
import { homeAt, machines } from './session_machines.ts'
import { homeAt as checkoutHome } from '@yaks/session/checkout'
import { openingFor } from '@yaks/session/instructions'
import { transcriptViews } from './transcript.ts'
import type { Harness } from './store.ts'
import { codeTool } from './code.ts'
import { graphTools, harnessTools, skillTools } from './tools.ts'
import { skillItems } from './skills.ts'
import { pooledHttp } from './http.ts'
import { accounts, configured, helperUsing, lending } from './providers.ts'
import { kindsIndex } from '@yaks/vocab/runtime'

export { type Harness, hosted } from './store.ts'
export { graphTools, harnessTools } from './tools.ts'
export { artifactTools } from './artifact_tools.ts'

// A Harness must be passed under `h`, never spread into the options. Explicit
// exclusions also catch spreads, which TypeScript's excess-property check skips.
type NotHarness = {
  [K in Exclude<keyof Harness, 'sandboxes' | 'workspaces'>]?: never
}

/** How the harness is started here: what it stores in, what serves it, and
 * what the agent may do. */
export type Opts = ChildLimits & NotHarness & {
  /** Local root openings select the checkout containing this command directory. */
  cwd?: string
  /** the graph to run over */
  h: Harness
  /** what serves every ask (default: the providers the config names) */
  model?: Model
  /** the model to ask for by name (otherwise the graph's `defaultUsing`) */
  name?: string
  /** the provider to ask, by name, and the one `model` serves */
  provider?: string
  /** Implementations keyed by provider.name, over the configured ones, for
   * embedding and testing. */
  providers?: Record<string, Model>
  /** what the agent may call (default: the shell and the graph) */
  tools?: Tool[]
  /** Stream responses by default; false overrides HARNESS_STREAM. */
  streaming?: boolean
  /** Alias for streaming. If both are supplied, streaming takes precedence. */
  stream?: boolean
  /** where settings such as `HARNESS_STREAM` are read (default this process's
   * environment) */
  env?: (name: string) => string | undefined
  /** Transport and connection lifetime lent to the provider pool. */
  http?: Parameters<typeof pooledHttp>[0]
  /** Cooperating migrations must allow at least this polling interval, which
   * the migration monitor keeps by `clock`. */
  migrationPollMs?: number
  /** how long a transcript's lease stands between renewals, so how long a
   * process that died running it holds it up (ms) */
  hold?: number
  checkpointMs?: number
  /** The system prompt every ask carries. */
  instructions?: string
  /** Maximum tool-result UTF-8 bytes before model-facing handle projection. */
  outputLimit?: number
  /** the share of its model's context window a transcript fills before it is
   * compacted, for every model (@yaks/session `Deps.compactAt`) */
  compactAt?: number
  /** each step of every transcript, as it lands */
  each?: (step: Step, session?: string) => void | Promise<void>
  /** Override the workspace and sandbox bindings explicitly lent by the host. */
  sandboxes?: Harness['sandboxes']
  workspaces?: Harness['workspaces']
  workspace?: string
}

/** The harness running here: the agent, and what only a box offers it. */
export type Local = Agent<Harness> & {
  authorizeMCP: (
    action: MCPAuthAction,
    name?: string,
    callback?: string,
  ) => Promise<MCPAuthReply>
  image: (eid: string) => Promise<Uint8Array>
  /** one bundle as the terminal draws it */
  entry: (b: Bundle) => ReactElement | null
}

/** What this machine lends an agent: its options, and what answers a person
 * here. */
export type Here = {
  /** the agent's options; their `release` lets go of what was opened for
   * them, and leaves the graph open */
  lent: AgentOpts<Harness>
  /** a person authorizing a sign-in: an MCP server or model provider */
  authorize: (
    action: MCPAuthAction,
    name?: string,
    callback?: string,
  ) => Promise<MCPAuthReply>
  /** how the model lent names the reply a request continues */
  anchor: Model['anchor']
  report: (error: unknown, where: FailureContext) => void
}

/** What this machine lends an agent over `h`: the models of the providers its
 * config names, over its credentials and sign-ins, the workspace and sandbox
 * bindings, the MCP servers, the pictures, the instruction files where a
 * session opens, the persona and topic each of its asks is told afresh, and
 * where a defect is written. */
export let here = async (
  h: Harness,
  opts: Omit<Opts, 'h'> = {},
): Promise<Here> => {
  let env = opts.env ?? systemProcess.env.get
  let http = pooledHttp(opts.http)
  let auth = authorize(h)
  let providers = await configured(
    h.plugins,
    lending(h, auth.signin, http.fetch, env),
  ).catch(async (error) => {
    http.close()
    await auth.close()
    throw error
  })
  providers = { ...providers, ...opts.providers }
  let { account } = accounts(h, env, providers)
  let detach = h.report ? diagnostics().attach(h.report) : () => {}
  let report = (error: unknown, where: FailureContext) =>
    diagnostics().report(error, where)
  let binding = machines(
    h.g,
    opts.sandboxes ?? h.sandboxes,
    h.resolveHome,
    opts.workspaces ?? h.workspaces,
  )
  const mcp = mcpTools(h, auth.signin, auth.mcp)
  // A worker hears no commits. Its registry is read again before each use.
  h.fx?.created('mcp_server', mcp.refresh).changed('mcp_server', mcp.refresh)
    .removed('mcp_server', mcp.refresh)
  let named: Tool[] | undefined
  let checkpoints = new Set<Promise<void>>()
  let manage = contextManagement({
    schedule: (work) => {
      let pending = work()
      checkpoints.add(pending)
      let done = () => checkpoints.delete(pending)
      pending.then(done, done)
      h.keep?.(pending)
    },
  })
  let lent: AgentOpts<Harness> = {
    ...binding.limits,
    ...manage,
    ...opts,
    h,
    model: opts.model,
    providers,
    // A session keeps the account its first step was given, and its
    // prompt cache with it.
    ...account && { account },
    tools: opts.tools ??
      [
        ...harnessTools(h.g, {
          // One model lent for every provider leaves nothing to settle.
          ...opts.model ? {} : { using: helperUsing(h.g, providers) },
          ...opts,
          machines: binding,
          workspaces: opts.workspaces ?? h.workspaces,
          artifacts: h.artifacts,
          reply: h.reply,
          readable: h.readable,
          meaning: h.meaning,
          report: (error) => report(error, { phase: 'words before' }),
        }),
        ...skillTools(h.g, h.reply, h.readable),
      ],
    remote: mcp.snapshot,
    // The host's other tools, its plugins' own among them, adapted at the
    // first ask. A session is told each one an agent may call by name and
    // loads what it needs, with code_mode beside them to work over many; one
    // whose persona contains task_new and search carries those and nothing
    // else, as a builder's offered memory_around and memory_save does.
    named: () => {
      if (named) return named
      let all = h.hostTools?.()
      let lent = { reply: h.reply, readable: h.readable }
      let served = new Set(all?.filter(offered('mcp')).map(toolName))
      return named = [
        ...graphTools(h.g, { tools: all, ...lent }).map((t) =>
          served.has(t.name) ? { ...t, deferred: true } : t
        ),
        ...all && !all.some((t) => toolName(t) == 'code_mode')
          ? [{
            ...codeTool(h.g, { tools: all.filter(offered('mcp')), ...lent }),
            deferred: false,
          }]
          : [],
      ]
    },
    streaming: streamingEnabled(opts, env),
    // A session here may run for weeks, so no ask is told a snapshot from the
    // day it opened: each says the persona it wears and the topic it is
    // opened on, and is offered the tools that persona contains, as they read
    // now, once its cached prefix has expired.
    wear: { topic: true, tools: true },
    // Each ask opens with the kinds this graph makes, as an MCP connection's
    // instructions carry them (@yaks/mcp), so a session writes whole ones.
    opens: kindsIndex(h.vocab),
    opening: async (persona) => {
      let home = opts.workspace
        ? { workspace: opts.workspace, ...opts.cwd ? { cwd: opts.cwd } : {} }
        : opts.cwd
        ? await checkoutHome(h.g, opts.cwd)
        : homeAt()
      return {
        home,
        ...await openingFor(
          h.g,
          home,
          opts.workspaces ?? h.workspaces,
          { persona },
        ),
      }
    },
    context: async (window, entries, current) =>
      new Map([
        ...await sentContext(h.g, window, current, h.artifacts),
        ...await imageContext(h.g, window, entries, h.artifacts, current),
      ]),
    requestItems: (_, _entries, current) => skillItems(h.g, current),
    report,
    release: async () => {
      await Promise.allSettled(checkpoints)
      http.close()
      await auth.close()
      await diagnostics().drain()
      detach()
    },
  }
  return { lent, authorize: auth.run, anchor: opts.model?.anchor, report }
}

/**
 * Start the harness here, over a graph a `yak` config composed: lend the agent
 * this machine, and work the runs its commits owe.
 *
 * ```ts ignore
 * import { hosted, local } from '@yaks/harness/local'
 *
 * let a = await local({ h: hosted(host), model: fake })
 * let s = await a.start('reply with the word pong')
 * await a.idle(s)
 * ```
 */
export let local = async (opts: Opts): Promise<Local> => {
  // A harness spread into the options is refused, including for untyped
  // JavaScript callers, whose options TypeScript never saw.
  for (let key of ['path', 'db', 'store', 'g', 'fx', 'vocab', 'close']) {
    if (Object.hasOwn(opts, key)) {
      throw new TypeError(
        'Pass the harness as local({ h: hosted(host) }), not spread options',
      )
    }
  }
  let h = opts.h
  let env = opts.env ?? systemProcess.env.get
  let { lent, authorize, anchor, report } = await here(h, opts)
  let watch: { stop: () => void } | undefined
  let a = agent({
    ...lent,
    release: async () => {
      watch?.stop()
      await lent.release?.()
      await h.close()
    },
  })
  let l: Local = Object.assign(a, {
    authorizeMCP: a.admitted(authorize),
    // What the terminal draws inline: a PNG, and not a large one.
    image: a.admitted(async (eid: string) => {
      let { bytes, mediaType } = await registered(h.g, eid, h.artifacts)
      if (mediaType != 'image/png' || bytes.length > 4 * 1024 * 1024) {
        throw new Error('Not a displayable PNG artifact')
      }
      return bytes
    }),
    entry: (b: Bundle) =>
      tree(transcriptViews, b, 'Transcript', h.vocab, {
        inlineImages: env('HARNESS_GRAPHICS') == 'kitty',
        image: (eid: string) => l.image(eid),
        names: a.names,
        anchor,
        part: a.part,
      }),
  })
  watch = h.migrations && watchMigrations(
    h.migrations,
    (reason) => {
      // Stop scheduling immediately, but leave SQLite open for admitted work to
      // drain. Restart is an explicit owner action, not a migration side effect.
      void l.close(reason).catch((error) =>
        report(error, { phase: 'migration-drain' })
      )
      console.error(reason.message)
    },
    opts.migrationPollMs ?? 1000,
    opts.clock,
  )
  return l
}
