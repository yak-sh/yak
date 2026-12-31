// The tools of ./vocab.json that need the machine a session runs on: its
// harness's transcript and settings files, and the process that listens for
// it. ./tools.ts finds them through its host (`load`), so a host with no
// machine under it, a Worker, loads that facet without reaching any of this.
import type { Bundle, Comp } from '@yaks/graph'
import { argsOf, who } from '@yaks/graph/call'
import { Refused } from '@yaks/graph/errors'
import { identityEid } from '@yaks/graph/identity'
import type { Runs } from '@yaks/graph/tools'
import * as systemProcess from '@yaks/process/system'
import { gone, selfEid, store } from '@yaks/process'
import { fault } from '@yaks/api/refuse'
import { measure, measured } from '@yaks/tools/measurements'
import { SESSION } from './comp.ts'
import { listen, QUIET } from './listen.ts'
import type { Lending } from './tools.ts'
import { asking } from './who.ts'

// Imported by the tool that runs it, as in ./tools.ts.
let hooks = () => import('./hooks.ts')
let resume = () => import('./resume.ts')
let managing = () => import('./context-management.ts')
let service = () => import('./service.ts')

let str = (v: unknown): string => v == null ? '' : String(v)

/** The implementations of the tools that need a machine, by name. */
export let runs = (
  host: Pick<Lending, 'config' | 'meaning' | 'stopping'>,
): Runs => ({
  // The harness writes the call before it runs it, and the duty may not have
  // read it yet: the transcript is read to its end first.
  session_manage: async (call, graph): Promise<Bundle[]> => {
    let args = argsOf(call)
    let session = str(args.session)
    let { caught } = await service()
    await measured('caught_ms', () => caught(graph, session))
    let given = args.args
    let { contextCall } = await managing()
    let body = await measured('context_call_ms', () =>
      contextCall(
        graph,
        session,
        str(args.call),
        str(args.tool),
        given && typeof given == 'object'
          ? given as Record<string, unknown>
          : {},
        (entries) => measure('transcript_entries', entries),
      ))
    return [{
      entity: { eid: '$said' },
      content: { body },
      output: { source: call.entity.eid },
    }]
  },

  said_about: async (call, graph): Promise<Bundle[]> => {
    let args = argsOf(call)
    let { about } = await import('./about.ts')
    let one = (v: unknown) => str(v).trim() || undefined
    let cwd = str(args.cwd) || str((call.process as Comp | undefined)?.cwd)
    return [{
      entity: { eid: '$said' },
      content: {
        body: await about(graph, cwd, {
          path: one(args.path),
          lines: one(args.lines),
          name: one(args.name),
          words: one(args.words),
        }, { person: host.config?.person, meaning: host.meaning }),
      },
      output: { source: call.entity.eid },
    }]
  },

  // Stays up until its process stops, or with `once` until it has said
  // something and a quiet window passed with nothing new, so the call is
  // `running` for as long as somebody is listening — the way `serve` is while
  // it answers.
  session_listen: async (call, graph): Promise<Bundle[]> => {
    let args = argsOf(call)
    // A command run in-process writes as its process, not as the transcript
    // that ran it, so "whoever is asking" may be no session at all — and a
    // listener for nobody is silent, which reads as nothing to hear.
    let session = await asking(call, graph)
    let [row] = await graph.get([session])
    if (!row?.[SESSION]) {
      throw new Refused(
        'no session is asking — say --session, for example ' +
          '--session "$CLAUDE_CODE_SESSION_ID"',
      )
    }
    await listen(graph, who(call), session, {
      // Not console.log, which says nothing when the reader is gone: the line
      // would be marked heard by nobody.
      out: (line) => {
        let left = new TextEncoder().encode(line + '\n')
        while (left.length) {
          left = left.subarray(systemProcess.stdout.writeSync(left))
        }
      },
      fault: (error) => fault(error, 'session listen', { session }),
      every: 1000 * (Number(args.every) || 2),
      once: args.once == true,
      quiet: args.quiet == null ? QUIET : 1000 * (Number(args.quiet) || 0),
      stop: host.stopping,
      holder: selfEid(),
      gone: (holder) => gone(store(graph), holder, { me: selfEid() }),
    })
    return []
  },

  session_open: async (call, graph): Promise<Bundle[]> => {
    let args = argsOf(call)
    let { openInClaude } = await resume()
    let home = systemProcess.env.get('HOME') ?? '~'
    let account = (str(args.account) ||
      (await import('@yaks/model')).accountHome(
        'claude',
        (name) => systemProcess.env.get(name),
      ) || `${home}/.claude`).replace(/^~(?=\/|$)/, home)
    let session = str(args.session)
    let opened = await openInClaude(graph, session, {
      account,
      cwd: str(args.cwd) || undefined,
    })
    return [{
      entity: { eid: '$said' },
      content: {
        body: [
          opened.written
            ? `wrote ${opened.written} lines of it into ${opened.path}`
            : `${opened.path} holds all of it already`,
          `resume it in Claude Code with /resume ${session}, or from a ` +
          `shell: cd ${opened.cwd} && claude --resume ${session}`,
        ].join('\n'),
      },
      output: { source: call.entity.eid },
    }]
  },

  hooks_install: async (call, graph): Promise<Bundle[]> => {
    let args = argsOf(call)
    let { install, settingsPath, installed, connect, configPath } =
      await hooks()
    // The `yak serve` of this graph's config, where it would listen.
    let server = str(args.server) ||
      (await import('@yaks/api/address')).served(host.config ?? {})
    let remove = !!args.remove
    let yak = str(args.yak) || undefined
    // Into the account named, else into every Claude Code account the graph
    // knows, or this process's own where it knows none.
    let claude = identityEid('provider', ['claude'])
    let known = (await graph.read('.account *'))
      .map((b) => b.account as { home?: string; provider?: string })
      .filter((a) => a.provider == claude && a.home).map((a) => a.home!)
    let home = systemProcess.env.get('HOME') ?? '~'
    let accounts = args.account
      ? [str(args.account).replace(/^~(?=\/|$)/, home)]
      : args.path || args.config || !known.length
      ? [undefined]
      : known
    let said = accounts.map((account) => {
      let done = install(str(args.path) || settingsPath(account), {
        server,
        yak,
        remove,
      })
      // The plugin carries the MCP connection where the account runs it.
      let config = str(args.config) || configPath(account)
      let name = connect(config, {
        server,
        yak,
        name: str(args.name) || undefined,
        remove: remove || done.plugin,
      })
      return installed(done, server, remove, { path: config, name })
    })
    return [{
      entity: { eid: '$said' },
      content: { body: said.join('\n\n') },
      output: { source: call.entity.eid },
    }]
  },
})
