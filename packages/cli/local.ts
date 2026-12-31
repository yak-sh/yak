import * as system from '@yaks/process/system'
import { wind } from '@yaks/process/wind'
import * as disk from '@yaks/file/io'
// The graph this process opens. `yak --config yak.json task list` reads that
// config file, imports the plugins it names over the SQLite file it names,
// runs the tool right here and exits — no server, no socket, nothing
// listening.
//
// That is how a `yak` command runs where no `yak serve` answers for its graph
// (./warm.ts asks the one that does). SQLite in WAL mode accepts as
// many writers as there are commands running, each one serialized by the file
// itself, so nothing bottlenecks on a process somebody has to remember to
// start. `yak serve` is one more of those commands: a tool that stays up
// answering HTTP over the same file (@yaks/api).
//
// Listing the commands opens nothing and loads nothing of this module: the
// tools a graph offers are declared in its plugins' `./vocab` (./words.ts), so
// the usage page, a help page and a mistyped word cost no database
// (./subcommands.ts). Running one opens the graph for the roles that
// command's process serves (host.ts `compose`): the graph, and whatever else
// its tool declares it needs — `serve` answers HTTP, so its process serves
// `web`.
//
// A command line runs a tool through the tool runner. A read-only command
// opens SQLite read-only and records nothing; a writing command records its
// call and result. What came back is shown through
// the plugins' views (./answer.ts). Recorded work uses the same rules,
// post-commit effects and attribution whichever door asked for it.
//
// The effect pool and the plugins' services are never this thread's. A host
// that stays up explicitly starts them through `host.duties()` (@yaks/threads),
// so a command passing through never claims work it cannot finish.
//
// This module is imported only by a command that runs against a graph,
// because importing it pulls in everything that opens one — a cost `yak help`
// should not pay, nor `yak auth` on a machine with no graph.

import type { Actor, Bundle, Graph } from '@yaks/graph'
import { mint } from '@yaks/graph/identity'
import { who } from '@yaks/graph/call'
import { signed } from '@yaks/graph/provenance'
import type { AnatomyObservation } from '@yaks/code/anatomy'
import type { Vocab } from '@yaks/vocab'
import { EFFECT } from '@yaks/effects'
import {
  answerOf,
  faulted,
  faultOf,
  structured,
  toolEid,
  worded,
} from '@yaks/tools/result'
import { ailing } from '@yaks/tools/check'
import { registry } from './answer.ts'
import { shown } from './shown.ts'
import { childIn, type Config, exported, pluginViews, used } from './config.ts'
import { stacked } from './stack.ts'
import { asides, hosts } from './held.ts'
import type { Listing } from './subcommands.ts'
import { filesGiven, receive } from '@yaks/blob/files'
import { uploads } from './files.ts'
import { VIA } from './rpc.ts'
import { under } from '@yaks/tools/result'
import type { Ctx } from './run.ts'
import {
  type CliCommand,
  compose,
  dbOf,
  type Declared,
  facet,
  person,
  type Role,
  type Served,
} from './host.ts'
import { readThread } from './read_thread.ts'
import { stalls, thread as threadPath } from './stall.ts'
import { sampler } from './stall_profile.ts'
import { traceControl } from './trace_control.ts'
import { waitSampler } from './stall_wait.ts'
import { thread } from '@yaks/threads'
import { during, peek } from '@yaks/trace'
import { dutyRoles, rolesOf, workerRoles } from './roles.ts'
import { declarations } from './declarations.ts'
import { lifetime } from './lifetime.ts'
import { bound, GRACE, parting } from './drain.ts'
import { holder } from './lock_holder.ts'
import { remoteKnocks } from './knocks.ts'
export { rolesOf } from './roles.ts'

/** The duty roles of a config's graph that a process serving `mine` does not
 * cover already: the effect pool, where the graph keeps one, and each plugin's
 * service. A plugin that exports no `./service` has none (`has`, the resolver
 * asked rather than the module imported). */
export let dutiesOf = (
  vocab: Vocab,
  config: Config,
  mine: readonly Role[],
  has: (plugin: string, facet: string) => boolean = exported,
): Role[] => dutyRoles(config, !!vocab.comp(EFFECT), mine, has)

// The same, read from the declarations before any graph is composed.
let dutiesIn = async (
  config: Config,
  mine: readonly Role[] = [],
): Promise<Role[]> => {
  let said = await declarations(config)
  return dutyRoles(
    config,
    said.pooled,
    mine,
    (p, name) => said.facets[p].includes(name),
  )
}

// A process that stays up answers its committed reads in a read thread beside
// it (./read_thread.ts), lent to its graph (@yaks/graph `Lent`): a slow read,
// whoever asked it, holds a worker's lane and never the thread its requests,
// duties, leases and sockets run on. Committed preflight, address and journal
// reads use it too. A write and its transaction reads stay on their owner.
// A read sent after a write commits sees it.
// A passing command opens none; it would wait on the workers starting.
let HOUR = 60 * 60 * 1000

let lend = (path: string, config: Config) =>
  dbOf(config) != ':memory:' ? readThread(path) : undefined

/** How a command that starts no duties opens its graph, or null for one that
 * does: a command that only reads opens it to read, so it installs and writes
 * nothing. */
export let passing = (
  config: Config,
  { readOnly, duties, web }: {
    readOnly: boolean
    duties: boolean
    web: boolean
  },
): { readOnly: boolean } | null =>
  readOnly || config.duties === false || (!duties && !web)
    // A graph in memory holds no tables until its host installs them, so
    // there is nothing to open only to read.
    ? { readOnly: readOnly && dbOf(config) != ':memory:' }
    : null

// A web that has answered every request leaves within its unit's stop timeout,
// whoever holds the graph's write lock, and says who does.
let leaving = (config: Config) =>
  parting(() => {
    void holder(dbOf(config)).then((who) =>
      console.error(
        'web closing — its requests are answered; leaving without its closing ' +
          `records, which could not be written. Write lock: ${
            who ?? 'unknown'
          }`,
      )
    ).finally(() => system.exit(wind.code ?? 0))
  })

let parted = (host: Served, leave: ReturnType<typeof parting>) => {
  let close = host.close
  host.close = async (code) => {
    try {
      await close(code)
    } finally {
      leave.closed()
    }
  }
  return host
}

// The graph a command opens: composed for its own roles, with its duty roles
// external for web, otherwise planned in a thread beside it. Only a host
// explicitly serving duties starts that thread. Every commit still records the effects it owes for a worker to
// claim, whether this command or another process wrote it.
let open = async (
  path: string,
  roles: Role[],
  duties: boolean,
  readOnly = false,
): Promise<Served> => {
  let { config, lent } = await stacked(path)
  let web = roles.includes('web')
  let reader = web ? lend(path, config) : undefined
  // A web listens first and warms after, when its server asks (@yaks/api
  // `serve`): its reader's workers start, so a read is as fast as the next,
  // its main thread is watched ({@link watched}), and then workers start for
  // the duty roles nothing covers. An earlier read starts its worker itself
  // and waits asynchronously for it. Warming settles once the
  // workers it started for uncovered duty roles are ready, so a server's
  // `--ready` says every module it runs is loaded. A warming that fails
  // rejects, and the server ends.
  let host: Served | undefined
  let cover = (): Promise<void> => Promise.resolve()
  let warming: Promise<void> | undefined
  let warm = web
    ? () =>
      warming ??= (reader
        ? watched(host!, dbOf(config), reader.ready())
        : Promise.resolve())
        .then(() =>
          cover()
        )
    : undefined
  let quiet = passing(config, { readOnly, duties, web })
  if (quiet) {
    let leave = web ? leaving(config) : undefined
    host = await compose({ ...config, duties: false }, roles, facet, {
      ...lent,
      path,
      reader,
      warm,
      served: leave?.served,
      ...quiet,
    })
    return leave ? parted(host, leave) : host
  }
  if (web) {
    // A child stack is one process, which its parent stops whole: it works its
    // own duties beside its web, and has no worker to start or outlive it.
    let alone = !!childIn(path) && duties
    let mine = alone ? [...roles, ...await dutiesIn(config, roles)] : roles
    // One working its own duties also drains them, for as long as they take.
    let leave = alone ? undefined : leaving(config)
    let served = host = await compose(config, mine, facet, {
      ...lent,
      path,
      reader,
      warm,
      served: leave?.served,
    })
    if (leave) parted(served, leave)
    cover = alone
      ? () => {
        // What an earlier run of this child left claimed is ended.
        void served.bury().catch((error) =>
          served.report?.(error, { tags: { step: 'bury' } })
        )
        return Promise.resolve()
      }
      : () => covered(served, path, config, roles)
    return served
  }
  let aside = thread<string>(new URL('./duties.ts', import.meta.url))
  asides.add(aside)
  host = await compose(config, roles, facet, {
    ...lent,
    path,
    thread: aside,
    reader,
  })
  try {
    aside.plan({ data: path, roles: dutiesOf(host.vocab, config, roles) })
  } catch (error) {
    await host.close()
    await reader?.close()
    throw error
  }
  return host
}

// Workers for the duty roles of a web's graph that no live process serves,
// started and watched for as long as the web is up. Only a web host starts
// them, so only it loads how. What fails is reported, and the web stays up.
let covered = async (
  host: Served,
  path: string,
  config: Config,
  roles: Role[],
): Promise<void> => {
  try {
    let { external } = await import('./external.ts')
    if (host.stopping.aborted) return
    let coverage = external(
      host.graph,
      path,
      dutiesOf(host.vocab, config, roles),
      {
        signal: host.stopping,
        report: (error, role) =>
          host.report?.(error, {
            tags: { step: 'duty coverage', ...role ? { role } : {} },
          }),
        feed: host.feed,
      },
    )
    let close = host.close
    host.close = async (code) => {
      await coverage.close()
      await close(code)
    }
    await coverage.checked
  } catch (error) {
    await host.report?.(error, { tags: { step: 'duty coverage' } })
  }
}

// A process that stays up tells of a main thread held so long that its
// timers, sockets and requests all waited on it (./stall.ts), with the stacks
// sampled while it was held (./stall_profile.ts). Watching starts once `ready`
// settles, and the host's close stops it.
let watched = (
  host: Served,
  db: string,
  ready: Promise<unknown> = Promise.resolve(),
): Promise<void> => {
  let control: ReturnType<typeof traceControl> | undefined
  let profile: Awaited<ReturnType<typeof sampler>> | undefined
  let waiting: ReturnType<typeof waitSampler> | undefined
  let unwatch = () => {}
  let done = (async () => {
    await ready
    let asked = control = traceControl(db)
    let started = profile = await sampler({
      each: (profile) =>
        void asked.profiled(profile).catch((error) =>
          host.report?.(error, { tags: { step: 'main thread profile' } })
        ),
    })
    let observer = waiting = waitSampler(threadPath())
    // Silent once started: its samples are told only in a stall's report.
    unwatch = stalls({
      sample: (ms, held) => {
        let end = performance.timeOrigin + performance.now()
        let evidence = held
          ? [
            `held interval: ${new Date(end - ms).toISOString()} to ${
              new Date(end).toISOString()
            }`,
            observer.take(ms),
          ].filter(Boolean).join('\n')
          : ''
        return started.take(ms, held)?.catch((error) => {
          void host.report?.(error, {
            tags: { step: 'main thread sampling' },
          })
          return `stack sampling failed: ${String(error)}`
        }).then((stack) => held ? `${evidence}\n${stack}` : undefined)
      },
      report: (error) =>
        void host.report?.(error, { tags: { step: 'main thread' } }),
    })
  })()
  let close = host.close
  host.close = async (code) => {
    await done.catch(() => {})
    unwatch()
    waiting?.close()
    control?.close()
    try {
      await profile?.close()
    } finally {
      await close(code)
    }
  }
  return done
}

/** The graph a config names, open for the roles a command's own thread serves,
 * with duties available to a host that explicitly starts them. `--no-duties`
 * disables inline duties, not external web recovery; config `duties: false`
 * disables both. Assembled once per config path and roles; {@link close}
 * closes it when the command is done. */
export let opened = (
  path: string,
  roles: Role[],
  duties = true,
  readOnly = false,
): Promise<Served> => {
  let key = JSON.stringify([path, roles, readOnly])
  let host = hosts.get(key)
  if (!host) hosts.set(key, host = open(path, roles, duties, readOnly))
  return host
}

/** The independent duty process. Its graph is registered with the same wind
 * down path as any command: stop claims, finish in-flight work, then close.
 * Readiness means the pool's handlers and graph are assembled, its read lanes
 * answer and the workers a person waits on are up, not that old singleton
 * services have surrendered their leases. */
export let work = async (
  path: string,
  ready?: string,
  only?: string[],
  tethered = false,
  process?: string,
): Promise<void> => {
  let { config, lent } = await stacked(path)
  let over = await lifetime(
    dbOf(config),
    tethered ? system.stdin.readable : undefined,
    ready,
  )
  let duties = await dutiesIn(config)
  let roles = workerRoles(config, duties, only, process)
  let key = JSON.stringify([path, roles])
  let reader = lend(path, config)
  let opening = compose(config, roles, facet, {
    ...lent,
    path,
    reader,
    grace: GRACE,
  }).catch(
    async (error) => {
      await reader?.close()
      throw error
    },
  )
  hosts.set(key, opening)
  let host = await opening
  let unbound = bound(
    host.fx,
    host.stopping,
    () => system.exit(1),
    console.error,
  )
  // A worker's thread is watched as a web's is, once its reader has started:
  // a stall says what held it. A reader that cannot start is reported, and
  // its callers hear the failure without falling back to blocking SQL here.
  let started = reader?.ready().catch((error) =>
    host.report?.(error, { tags: { step: 'read' } })
  )
  watched(host, dbOf(config), started).catch((error) =>
    host.report?.(error, { tags: { step: 'main thread sampling' } })
  )
  let close = host.close
  host.close = async (code) => {
    try {
      await close(code)
    } finally {
      unbound()
    }
  }
  await host.bury()
  let timer = setInterval(() => {
    void over().then((why) => {
      if (!why || host.stopping.aborted) return
      console.error(`yak work is leaving: ${why}`)
      host.stop()
    }, (error) => {
      console.error(error)
      host.stop()
    })
  }, 1000)
  // What ends while this worker runs is buried within the hour, not at the
  // next start.
  let burying = setInterval(() => {
    void host.bury().catch((error) =>
      host.report?.(error, { tags: { step: 'bury' } })
    )
  }, HOUR)
  let running = host.duties()
  try {
    // A handover stops the process before this one, its workers with it, as
    // soon as this one is ready, so what a run here waits on is up first: the
    // lanes its reads take, and the workers a person waits on.
    if (ready) {
      await Promise.race([Promise.all([started, host.roused]), running])
    }
    if (ready && !host.stopping.aborted) {
      // Readiness names the process a caller owns and signals.
      await disk.writeTextFile(ready, `${system.pid}\n`)
    }
    await running
    if (!host.stopping.aborted) {
      console.error('yak work is leaving: its duties ended without being asked')
    }
  } finally {
    clearInterval(timer)
    clearInterval(burying)
    if (ready) {
      await disk.remove(ready).catch((error) => {
        if (!(error instanceof disk.errors.NotFound)) throw error
      })
    }
  }
}

export { close, cut, stop } from './held.ts'

/** Who a command line writes as: the answer the host's door gives a request
 * naming this line's session in `x-via`, exactly as it answers one arriving
 * over HTTP (@yaks/session/graph), so a session's writes are its own however
 * they reached the graph. A door that knows no such session answers this
 * process ({@link writer} in ./host.ts), and a line with no session, typed at a
 * terminal, writes as the config's `person` through it: an agent's shell always
 * names its session (run.ts `via`), so a keyboard with none is the person's. */
export let signer = async (
  host: Pick<Served, 'who' | 'config' | 'graph'>,
  via?: string,
  typed: boolean = system.stdin.isTerminal(),
): Promise<{ $actor?: Actor }> => {
  let actor = await host.who({
    headers: { get: (name) => name.toLowerCase() == VIA && via || null },
  })
  let by = !via && typed ? await person(host) : undefined
  if (by) return { $actor: { ...actor, by } }
  return actor ? { $actor: { ...actor } } : {}
}

/** Restore supplied server-owned values through normal graph admission,
 * guards, rules, stamps and journaling. The journal writer is the current
 * caller; historical component values do not grant their author authority. */
export let restoreInto = (
  graph: Graph,
  bundles: Bundle[],
  actor: Actor | null,
  opts: { check?: boolean; stamp?: boolean } = {},
): Bundle[] | Promise<Bundle[]> =>
  graph.apply(signed(bundles, actor), { ...opts, trusted: true })

/** The filesystem command's restoration door, unavailable to remote calls. */
export let restore = async (
  args: Record<string, unknown>,
  c: Ctx,
): Promise<number> => {
  let host = await opened(c.config!, ['graph'], c.duties)
  let { $actor } = await signer(host, c.via)
  let bundles = await restoreInto(
    host.graph,
    args.bundles as Bundle[],
    $actor ?? null,
    { check: args.check === true, stamp: args.stamp !== false },
  )
  c.out(JSON.stringify(bundles, null, 2))
  return 0
}

// The views an answer is drawn with, imported when one is first drawn, never
// to list; one registry per listing.
let drawing = new WeakMap<
  Listing,
  { views: ReturnType<typeof registry>; seen: AnatomyObservation[] }
>()
let drawn = (listing: Listing, host: Served) => {
  let made = drawing.get(listing)
  if (!made) {
    let seen: AnatomyObservation[] = []
    let views = registry(plugins(listing), pluginViews, (o) => seen.push(o))
    drawing.set(listing, made = { views, seen })
  }
  for (let o of made.seen) host.observe?.(o)
  return made.views
}

let plugins = (listing: Listing) => (listing.config.plugins ?? []).map(used)

// The graph a listed command runs against, opened for the roles it declares,
// with the terminal controls the listing loaded written into its anatomy.
let opening = async (
  c: Ctx,
  declared: Pick<Declared, 'roles' | 'readOnly'>,
  listing: Listing,
): Promise<Served> => {
  let host = await opened(
    c.config!,
    rolesOf(declared, listing.said.pooled),
    c.duties,
    !!declared.readOnly,
  )
  for (let { plugin, value } of listing.said.controls) {
    host.observe?.({
      package: plugin,
      facet: 'cli',
      loaded: value !== null,
      bound: true,
      value,
    })
  }
  return host
}

// A server's tool lasts for the process lifetime; its HTTP/socket requests
// must be independent roots, not children of that command.
let spanOf = (
  host: Served,
  declared: { roles?: readonly string[]; name?: string },
) =>
  declared.roles?.includes('web') ? undefined : peek(host.graph)?.begin({
    kind: 'request',
    name: `cli ${declared.name}`,
    package: '@yaks/cli',
  })

/** One of the graph's tools, run as a command line asked: the graph opened
 * for it, the call made through the tool runner, and the answer printed. */
export let tool = async (
  c: Ctx,
  declared: Declared,
  args: Record<string, unknown>,
  listing: Listing,
): Promise<number> => {
  // A tool that declares terminal behavior receives the global display
  // choice through the same input it declares for every other argument.
  let props = declared.inputSchema?.properties
  if (props && typeof props == 'object' && 'tui' in props) {
    args.tui ??= c.tui
  }
  let branch = typeof args.branch == 'number' ? args.branch : undefined
  // What the answer names is drawn as the branch it was read on holds it.
  let on = branch === undefined ? undefined : { branch }
  let host = await opening(c, declared, listing)
  let fields = filesGiven(declared.inputSchema ?? {}, args)
  if (Object.keys(fields).length) {
    let { upload } = await import('./uploads.ts')
    let at = new URL('http://localhost/blob')
    let request = new Request(at, { headers: c.via ? { [VIA]: c.via } : {} })
    let send = host.handler
    if (!send) throw new Error('File inputs require the blob routes')
    args = await receive(send, request)(
      fields,
      await uploads(
        args,
        declared.inputSchema,
        (path) => upload(path, at, send, request.headers),
      ),
    )
  }
  // Write the `tool` rows a call's `to` points at first: a call naming an
  // entity nothing created would be a dangling reference. Done once per
  // process, by whichever caller gets there first (@yaks/tools `ensure`).
  if (!declared.readOnly) await host.runner.ensure([declared.name])
  let id = mint()
  let invoke = declared.readOnly ? host.runner.read : host.runner.call
  let signed = await signer(host, c.via)
  let call = {
    entity: { eid: id },
    call: {
      to: toolEid(declared.name),
      args: args ?? {},
      ...declared.readOnly
        ? {}
        : await under(host.graph, c.under, signed.$actor),
    },
    ...signed,
  }
  let via = who(call)?.via ?? c.via
  let notice = remoteKnocks(via, (error) => {
    void host.report?.(error, { tags: { step: 'remote knocks' } })
  }, c.state)
  let landed = await during(spanOf(host, declared), () => invoke(call))
  // `--json` prints the answer as data, the same object an MCP client
  // reads as `structuredContent` (@yaks/tools `structured`).
  let answer = answerOf(landed, id)
  if (host.readable) answer = await host.readable(answer)
  let fault = faultOf(landed, id)?.refusal as {
    code?: string
    commands?: unknown
  } | undefined
  let code = fault?.code
  let refused = typeof code == 'string' && !!c.refused
  if (typeof code == 'string') {
    c.refused?.(worded(answer, Infinity), code, fault?.commands)
  }
  let render = peek(host.graph)?.begin({
    kind: 'phase',
    name: '@yaks/cli.render',
    package: '@yaks/cli',
  })
  await during(render, async () => {
    if (c.json) {
      c.out(JSON.stringify(structured(declared, answer), null, 2))
    } else if (!refused && !c.tui && !c.tty && host.text) {
      let text = await host.text(answer, declared, on)
      if (text) c.out(text)
    } else if (!refused) {
      await shown(
        c,
        plugins(listing),
        await drawn(listing, host),
        host.vocab,
        answer,
        {
          lookup: (eids) => host.graph.get(eids, undefined, on),
          query: (q) => host.graph.read(q, on),
        },
        declared,
        host.observe,
      )
    }
  })
  let news = await notice
  if (news) {
    ;(c.json ? c.note : c.out)(news.line)
    await news.said()
  }
  // A refusal is data, not an exception: the text is printed either way
  // and the exit code is what reports which it was — taken from the runner,
  // since a tool that returns fault rows has not itself failed — or from a
  // check's own verdict.
  return faulted(landed, id) || ailing(declared, answer) ? 1 : 0
}

/** A plugin's terminal control, run against the graph opened for it. */
export let control = async (
  c: Ctx,
  declared: Omit<CliCommand, 'run'>,
  run: CliCommand['run'],
  args: Record<string, unknown>,
  listing: Listing,
): Promise<number> => {
  let host = await opening(c, declared, listing)
  return await during(spanOf(host, declared), () => run(args, host, c))
}
