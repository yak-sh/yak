// The code behind `session_run` where a `yak` host lists the harness,
// exported as `@yaks/harness/effects`: the runner (@yaks/session `running`)
// lent this machine, as the harness on its own lends it (./local.ts `here`).
// @yaks/session declares the effect and knows nothing of a machine; the
// harness handles it because the machine is the harness's to lend. What the
// box opened is let go after the host's admitted work drains.
//
// The session handlers are bound as every host binds them (@yaks/session
// `handling`); what is the harness's own is what it lends them. A session
// started on a person's comment wears the persona of the task's lineage and
// asks what the task's project says its work runs on (./default.ts
// `usingFor`): the project's own `using{provider, model}`, and the harness's
// default model where the project names none.

import { promptEntry } from '@yaks/context'
import { type Comp, derivedEid, Refused } from '@yaks/graph'
import { type Built, line, sub } from '@yaks/query'
import { openingFor } from '@yaks/session/instructions'
import type { Handlers } from '@yaks/effects'
import type { Host } from '@yaks/host'
import { recordedWorkspace } from '@yaks/machine/recorded'
import { stopStarted } from '@yaks/machine/tools'
import { SandboxReleased } from '@yaks/sandbox'

import { handling, onAccount, recall, type Runner } from '@yaks/session'
import { usingFor } from '@yaks/session/default'
import { briefed } from './briefed.ts'
import { lend } from './agent.ts'
import { here, type Opts } from './local.ts'
import { hosted } from './store.ts'
import { type PublicContact, publicContact } from './public-contact.ts'
import { machines } from './session_machines.ts'
import { outsideDoors } from './patch_doors.ts'
import { patchLanding } from './patch_land.ts'
import { exposed } from './exposed.ts'
import { recoverUnlanded } from './unlanded.ts'
import {
  isolate,
  type Isolation,
  LANDING,
  type Setup,
  snapshot,
} from './isolated.ts'

/** What config says an exposed session's sandbox is (./isolated.ts): a
 * bubblewrap sandbox under `dir` with `limits`, the read-only `binds` and
 * the command `env`, holding the committed HEAD of `source` over what `setup`
 * made of it, shared read-only (kept under `dir`'s `.layers`); the host
 * `tools` it is offered by name; and the tools its lander is offered
 * (`landing`); and the command that checks a patch there (`check`), with which
 * a fixer's patch lands without a model. `mailTools` lends extra tools to the direct helper that took
 * verified mail at a configured mailbox. */
export type IsolationConfig = {
  dir?: string
  archive?: string
  limits?: { cpuQuota: number; memoryMax: number; tasksMax: number }
  binds?: string[]
  env?: Record<string, string>
  source?: string
  setup?: Setup
  tools?: string[]
  landing?: string[]
  check?: string
  mailTools?: Isolation['mailTools']
}

// The isolation config names. A sandbox needs a directory, limits and a
// source; without them an exposed session has its host tools alone.
let isolation = async (
  config: IsolationConfig = {},
  report?: (error: unknown) => unknown,
): Promise<Isolation> => {
  let { dir, limits, source, tools, landing, check, mailTools } = config
  let offered = { tools, landing, mailTools }
  if (!dir || !limits || !source) {
    return offered
  }
  let { layersUsed, sandboxProvider } = await import(
    '@yaks/sandbox/bubblewrap'
  )
  return {
    ...offered,
    check,
    sandbox: sandboxProvider({
      dir,
      archive: config.archive,
      limits,
      binds: config.binds,
      env: () => ({ ...config.env }),
      ...snapshot(source, {
        setup: config.setup,
        env: config.env,
        dir: `${dir}/.layers`,
        used: () => layersUsed(dir),
        report,
      }),
    }),
  }
}

/** The runner, lent this machine, over the host's graph. The plugin's options
 * may name `compactAt`, the share of its model's context window a transcript
 * fills before it is compacted (@yaks/session `Deps.compactAt`), and `starts`, the most
 * sessions started on comments at work at once (two where absent); the model
 * a session asks by default is graph data (./default.ts `defaultUsing`), and
 * so is the one a project's work runs on (`usingFor`). `isolation`
 * ({@link IsolationConfig}) is what a session outside words started works
 * with instead of the host's tools. */
export let effects = (
  host: Host,
  options:
    & Record<string, unknown>
    & Pick<Opts, 'env' | 'http' | 'providers'>
    & {
      isolation?: IsolationConfig
      publicContact?: PublicContact
    } = {},
): Handlers => {
  // The providers the config names load before the first run is answered.
  let made = here(hosted(host), {
    env: options.env,
    http: options.http,
    providers: options.providers,
    compactAt: typeof options.compactAt == 'number'
      ? options.compactAt
      : undefined,
  })
  let lent = made.then((here) => here.lent)
  host.defer(() => lent.then((lent) => lent.release?.(), () => {}))
  let binding = machines(
    host.graph,
    host.sandboxes,
    host.resolveHome,
    host.workspaces,
  )
  let g = host.graph
  // A sandbox config that cannot be built is reported, and exposed sessions
  // keep their host tools alone; every other session goes on as it was.
  let unbuilt = (error: unknown) =>
    made.then((h) => h.report(error, { phase: 'isolation' }), () => {})
  let isolationOf = isolation(options.isolation, unbuilt).catch(
    async (error) => {
      await unbuilt(error)
      let { tools, landing, mailTools } = options.isolation ?? {}
      return { tools, landing, mailTools }
    },
  ) as Promise<Isolation>
  let workspaces = host.workspaces
  if (workspaces && options.isolation?.dir) {
    host.workspaces = {
      connect: async (id) => {
        let [row] = await g.get([id], ['isolated_sandbox'])
        if (!row?.isolated_sandbox) return await workspaces.connect(id)
        let { sandbox } = await isolationOf
        if (!sandbox) {
          throw new Refused('The isolated workspace is unavailable.')
        }
        // A released sandbox refuses, as a released workspace row does.
        let connection = await sandbox.connect({ id }).catch((error) => {
          if (!(error instanceof SandboxReleased)) throw error
          throw new Refused('Workspace has been released: ' + id)
        })
        return recordedWorkspace(g, id, connection.workspace)
      },
    }
  }
  let unsaved = (error: unknown) =>
    made.then((h) => h.report(error, { phase: 'sandbox-patch' }), () => {})
  let isolated = isolationOf.then((i) => isolate(g, { ...i, report: unsaved }))
  let scoped = async (session: string, runner: Runner) =>
    (await isolated)(session, runner)
  let entries = (session: string, q: Built) =>
    g.read(
      line`.entry.session=${session}&${sub(q)}&.limit=1&.fields=entity.eid`,
    )
  // What a transcript opens with, admitted once before it is answered, when
  // whoever began it wrote none: an HTTP fixer's instruction files (its home,
  // its claimed task or project), and those of the workspace a session's home
  // names, as any door writes one (a browser's chat names the persona, the
  // topic and its first message, no more). The persona itself is not
  // admitted: every ask is told its text and the topic's tree afresh, and
  // offered the tools it contains then (./local.ts `wear`).
  let opening = async (session: string) => {
    let [owner] = await g.get([session])
    let s = owner?.session as Comp | undefined
    if (
      !s || s.ended || ['stopped', 'failed'].includes(String(s.status))
    ) return
    let fixer = !!owner.fixer && !owner.process && !owner.stop
    let persona = typeof s.persona == 'string' ? s.persona : undefined
    let topic = typeof s.topic == 'string' ? s.topic : undefined
    // A native session started on a task (a spawn's) opens as a fixer does:
    // in its own checkout, wearing the persona its task's project chose.
    let held = owner.native && !owner.process && !fixer && !persona && !topic
      ? (await g.read(line`.claim.session=${session}&.task&.limit=1`))[0]
        ?.entity.eid
      : undefined
    if (!fixer && !persona && !topic && !held) return
    try {
      if (fixer) {
        // HTTP fixer requests use the native runner, not an outside CLI. An
        // existing managed run keeps its original owner across config
        // changes.
        if (!owner.native) {
          await g.apply([{ entity: { eid: session }, native: {} }], {
            trusted: true,
          })
        }
        // An exposed fixer works in its sandbox, never a checkout of the
        // host's.
        if (!await exposed(g, session)) await binding.cwd(session)
        ;[owner] = await g.get([session])
      } else if ((await entries(session, line`.ask`)).length) return
      else if (held && !await exposed(g, session)) {
        await binding.cwd(session)
        ;[owner] = await g.get([session])
      }
      // Preparation is restartable. Admit each immutable source only once.
      if ((await entries(session, line`.prompt`)).length) return
      let work = fixer
        ? (await g.read(line`.claim.session=${session}&.task&.limit=1`))[0]
          ?.entity.eid ?? (owner.filed as Comp | undefined)?.project
        : held
      let { files, persona: worn } = await openingFor(
        g,
        { ...owner.home as Comp | undefined },
        host.workspaces,
        { persona, work: work as string | undefined, topic },
      )
      let writes = [
        // A persona its work chose is recorded, so each ask is told it.
        ...worn && !persona
          ? [{ entity: { eid: session }, session: { persona: worn } }]
          : [],
        ...files.map((file) =>
          promptEntry(
            session,
            undefined,
            file.body,
            file.source,
            'shared',
            file.revision,
          )
        ),
      ]
      if (writes.length) await g.apply(writes, { trusted: true })
    } catch (error) {
      // Configuration cannot improve by repeating the same preparation.
      // Keep a terminal answer in the transcript, also seen after restart.
      if (!(error instanceof Refused)) throw error
      let [last] = await g.read(
        line`.entry.session=${session}&.order=-entry.seq&.limit=1`,
      )
      await g.apply([{
        entity: {
          eid: derivedEid(`${session}:binding-refusal:${last.entity.eid}`),
        },
        entry: { session },
        refusal: { code: 'context' },
        content: { body: error.message },
      }], { trusted: true })
    }
  }
  let landing = patchLanding(g, {
    ...outsideDoors(host, isolationOf),
    checkout: async (lander) => {
      let cwd = await binding.cwd(lander)
      if (!cwd) throw new Error('No checkout for lander ' + lander)
      return cwd
    },
    landing: options.isolation?.landing ?? LANDING,
  })
  let unlanded = recoverUnlanded(g, async (path, base) => {
    let { holds, locate } = await import('@yaks/git/host')
    // A checkout already collected holds nothing.
    if (!await locate(path).catch(() => undefined)) return
    let held = await holds(path, 'refs/heads/main', base)
    if (held == 'unlanded' && base) {
      // Cut from a parent's commit that is not on main yet, and still there:
      // that commit is the parent's to land.
      let { run } = await import('@yaks/git/land')
      let head = await run(['rev-parse', 'HEAD'], path)
      if (head.ok && head.out.trim() == base) return
    }
    return held == 'dirty' || held == 'unlanded' ? held : undefined
  }, host.report)
  let ran = lent.then(lend)
  let sessions = handling(g, {
    runner: ran.then((runner) => {
      return {
        ...runner,
        recoverSettled: async (session) =>
          await runner.recoverSettled?.(session) || await unlanded(session),
        answers: async (using, session) => {
          if (!await runner.answers?.(using, session)) return false
          if (session) await opening(session)
          return true
        },
        // Reports here are read by the fleet and whoever pays for it.
        costs: true,
        // Every session's calls share this process's thread.
        times: true,
        stopping: host.stopping,
        grace: host.grace,
        keep: host.keep,
        over: async (session) => {
          if (host.workspaces) await stopStarted(g, host.workspaces, session)
        },
      }
    }),
    scope: scoped,
    titles: onAccount(g, ran),
    starts: {
      beside: recall(host).beside,
      limit: typeof options.starts == 'number' ? options.starts : undefined,
      opening: async (work) => ({
        persona: (await openingFor(g, {}, host.workspaces, { work })).persona,
        using: await usingFor(g, work),
      }),
    },
  })
  let contact = options.publicContact
  let receive = contact && publicContact(g, contact, async () => {
    let provider = (await lent).providers?.[contact.model.provider]
    if (!provider) {
      throw new Error('The public inbox model provider is unavailable.')
    }
    return provider
  })
  if (receive) {
    let texted = sessions.session_texted
    sessions.session_texted = async (event, tx, write, attempt) => {
      if (!await receive('text', event.entity.eid)) {
        await texted?.(event, tx, write, attempt)
      }
    }
  }
  // Settled with nothing to do where no public contact is configured, so a
  // worker's run of it never waits for code nobody has.
  sessions.session_public_mail = async (event) => {
    await receive?.('mail', event.entity.eid)
  }
  return {
    ...sessions,
    patch_land: landing,
    ...briefed(g, {
      runner: () => host.runner,
      using: (work) => usingFor(g, work),
    }),
  }
}
