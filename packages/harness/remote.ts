import * as systemProcess from '@yaks/process/system'
import { ShuttingDown } from './shutdown.ts'
import type { EntrySource } from './detail.ts'
import type {
  TranscriptPage,
  TranscriptPlan,
  TranscriptWindow,
} from '@yaks/session'
import { streamingEnabled } from './streaming.ts'
import { transient } from '@yaks/graph/read'
import type { ModelSelection } from './model_selection.ts'
/** Worker frontend. UI state remains in the frontend's private graph. */
import { client } from '@yaks/client'
import type { Frame } from '@yaks/sync'
import { portLink } from '@yaks/sync/port'
import { type Clock, system } from '@yaks/fp'
import type { Bundle, Comp } from '@yaks/graph'
import { render as tree } from '@yaks/react'
import { render } from '@yaks/text'
import { sessionViews, shownIn } from '@yaks/session/lines'
import { type Part, partWords } from '@yaks/markdown/structural'
import { type Config, words } from '@yaks/cli/host'
import { transcriptViews } from './transcript.ts'
import type { UIAgent } from './panels.ts'
import { diagnostics } from './diagnostics.ts'

/** How long a Worker being ended where it stands has to write its own ending
 * before it is let go anyway (ms). */
let ENDING = 1_000

export let remote = async (
  options: {
    provider?: string
    name?: string
    /** the `yak` config naming the graph the worker composes */
    config: Config
    cwd?: string
    streaming?: boolean
    stream?: boolean
    migrationPollMs?: number
    /** how long a run the backend holds stands before another may take it
     * over from a backend that died (ms) */
    hold?: number
    instructions?: string
    fake?: boolean | 'stuck' | 'held' | {
      deltas?: number
      held?: boolean
    }
    /** where settings such as `HARNESS_STREAM` are read (default this
     * process's environment); resolved here, never cloned to the worker */
    env?: (name: string) => string | undefined
    /** the backend Worker to serve this graph in, lent and left running
     * (testing.ts `worker`); by default one of its own, ended with it */
    worker?: Worker
    /** the clock this frontend keeps its deadlines by: each request's, and a
     * close's (default the runtime's); kept here, never cloned to the worker */
    clock?: Clock
  },
) => {
  let { env = systemProcess.env.get, worker: lent, clock = system, ...config } =
    options
  let worker = lent ?? new Worker(
    new URL('./backend_worker.ts', import.meta.url).href,
    { type: 'module' },
  )
  // Load the frontend's vocabulary while the backend imports its module graph.
  // Neither depends on the other; doing them in sequence delays every startup.
  let { vocab } = await words(options.config).catch((error) => {
    if (!lent) worker.terminate()
    throw error
  })
  // The backend is served on a port of its own (backend_worker.ts), so a
  // Worker can hold one for its own frontend or one after another for a test
  // process that lends it.
  let { port1: port, port2 } = new MessageChannel()
  worker.postMessage({ backend: port2 }, [port2])
  let replica = client(vocab, [], { vault: false, retention: 256 })
  let listeners = new Set<() => void>()
  let members = new Map<string, string[]>()
  // Memoize the asynchronous projection until its authoritative subscription
  // changes. Selection changes do not change session titles or task summaries.
  // Initial subscription data is returned to its awaiting caller. Publishing it
  // as a new change would invalidate that same read and force a second refresh.
  let initializing = new Set<string>()
  let failure: Error | undefined
  let windowRevision = 0
  let queued = Promise.resolve()
  let link = portLink(port, {
    clock,
    frame: (frame: Frame) => {
      queued = queued.then(async () => {
        if (frame.refused) throw new Error(frame.refused.message)
        if (frame.id.startsWith('window:') && frame.gone?.length) {
          windowRevision++
        }
        if (frame.id.startsWith('frontier:')) {
          windowRevision++
          if (!initializing.has(frame.id)) {
            for (let notify of listeners) notify()
          }
          return
        }
        await replica.cache.land(frame)
        let ids = new Set(members.get(frame.id) ?? [])
        for (let b of frame.bundles ?? []) ids.add(b.entity.eid)
        for (let id of frame.gone ?? []) ids.delete(id)
        members.set(frame.id, [...ids])
        if (!initializing.has(frame.id)) {
          for (let notify of listeners) notify()
        }
      }).catch((error) => {
        failure = error
        diagnostics().report(error, { phase: 'worker-sync' })
        for (let notify of listeners) notify()
      })
    },
  })
  let fatal = (event: Event) => {
    failure = new Error(
      (event as ErrorEvent).message || 'Worker transport failed',
    )
    link.close(failure)
    diagnostics().report(failure, { phase: 'worker' })
    for (let notify of listeners) notify()
  }
  worker.addEventListener('error', fatal)
  worker.addEventListener('messageerror', fatal)
  // Letting go of the backend: its port, and the Worker when it is this
  // backend's own. A lent Worker runs on, and a backend let go of while it
  // still works (`force`) finishes on it.
  let release = () => {
    link.close()
    port.close()
    worker.removeEventListener('error', fatal)
    worker.removeEventListener('messageerror', fatal)
    if (!lent) worker.terminate()
  }
  // A Worker of its own that did not drain is ended where it stands, and its
  // pid is this process's, which goes on: nothing but an ending in the graph
  // says it is over. So it is asked to write its own first (backend_worker.ts
  // `end`), and nobody waits out what it held. Bounded, since a Worker wedged
  // past answering can only be let go.
  let ending: Promise<void> | undefined
  let end = () =>
    ending ??= (lent ? Promise.resolve() : link.request('end', [], {
      timeout: ENDING,
    }).then(() => {}, () => {})).finally(release)
  let closing = false
  let shutdown: Promise<{ drained: boolean }> | undefined
  let forceExit!: () => void
  let forced = new Promise<{ drained: boolean }>((resolve) => {
    forceExit = () => resolve({ drained: false })
  })
  let request = async (method: string, args: unknown[] = []) => {
    if (closing && method != 'close' && method != 'fakeRelease') {
      throw new ShuttingDown()
    }
    if (failure) throw failure
    return await link.request(
      method,
      args,
      method == 'close'
        ? { timeout: null }
        : method == 'authorizeMCP'
        ? { timeout: 120000 }
        : undefined,
    )
  }
  let init: { names: Record<string, string> }
  try {
    init = await request('init', [{
      ...config,
      streaming: streamingEnabled(config, env),
    }]) as typeof init
  } catch (e) {
    release()
    replica.close()
    throw e
  }
  // The backend owns the host reporter, so frontend diagnostics cross that
  // door with their scrubbed thrown value and catch context.
  let detachDiagnostics = diagnostics().attach(async (error, context) => {
    let e = error as Error
    await request('report', [{
      name: e.name,
      message: e.message,
      stack: e.stack,
    }, context])
  })
  let rows = (id: string) =>
    (members.get(id) ?? []).flatMap((id) => {
      let b = replica.ent(id)
      return b ? transient(replica.graph).project([b]) : []
    })
  let listen = async (id: string, query: string) => {
    initializing.add(id)
    if (!id.startsWith('frontier:')) {
      replica.cache.subscribe(id, query, { prime: false })
    }
    try {
      await request('subscribe', [id, query])
      await queued
    } finally {
      initializing.delete(id)
    }
  }
  let selected: string | undefined,
    plans: string[] = [],
    serial: Promise<unknown> = Promise.resolve()
  let selectedKey: string | undefined
  let watchSelected = async (session: string) => {
    let key = 'session:' + session
    if (selectedKey == key) return
    if (selectedKey) {
      await request('unsubscribe', [selectedKey])
      await queued
      members.delete(selectedKey)
      replica.cache.unsubscribe(selectedKey)
    }
    await listen(key, `.session&.entity.eid=${JSON.stringify(session)}&*`)
    selectedKey = key
  }
  let snapshot = () =>
    plans.flatMap((key) =>
      rows(key).sort((a, b) =>
        Number((a.entry as Comp).seq) - Number((b.entry as Comp).seq)
      )
    )
  let select = (session: string) => {
    let result = serial.catch(() => {}).then(async () => {
      if (selected == session) {
        await queued
        return snapshot()
      }
      await watchSelected(session)
      if (windowKeys.length || frontierKeys.length) await clearWindow()
      for (let id of plans) {
        await request('unsubscribe', [id])
        await queued
        members.delete(id)
        replica.cache.unsubscribe(id)
      }
      plans = []
      selected = undefined
      let queries = await request('transcriptPlan', [session]) as string[]
      for (let i = 0; i < queries.length; i++) {
        let id = 'transcript:' + session + ':' + i
        await listen(id, queries[i])
        plans.push(id)
      }
      selected = session
      return snapshot()
    })
    serial = result
    return result
  }
  let windowSession: string | undefined,
    windowQueries: string[] = [],
    frontierKeys: string[] = []
  let windowKeys: string[] = []
  let lastWindow: {
    key: string
    revision: number
    plan: TranscriptPlan & { frontiers: string[] }
  } | undefined
  let clearWindow = async () => {
    for (let id of [...windowKeys, ...frontierKeys]) {
      await request('unsubscribe', [id])
      await queued
      members.delete(id)
      replica.cache.unsubscribe(id)
    }
    windowKeys = []
    frontierKeys = []
    windowQueries = []
    lastWindow = undefined
  }
  let windowed = (
    session: string,
    options: TranscriptWindow = {},
  ): Promise<TranscriptPage> => {
    let result = serial.catch(() => {}).then(async () => {
      await watchSelected(session)
      for (let id of plans) {
        await request('unsubscribe', [id])
        await queued
        members.delete(id)
        replica.cache.unsubscribe(id)
      }
      plans = []
      selected = undefined
      let key = JSON.stringify([session, options])
      let revision = windowRevision
      let plan = lastWindow?.key == key && lastWindow.revision == revision
        ? lastWindow.plan
        : await request('transcriptWindowPlan', [session, options]) as
          & TranscriptPlan
          & { frontiers: string[] }
      let replaced = windowSession != session ||
        JSON.stringify(plan.queries) != JSON.stringify(windowQueries)
      if (
        windowSession != session ||
        JSON.stringify(plan.queries) != JSON.stringify(windowQueries)
      ) {
        await clearWindow()
        windowSession = session
        windowQueries = plan.queries
        for (let [i, query] of plan.queries.entries()) {
          let id = 'window:' + session + ':' + i
          await listen(id, query)
          windowKeys.push(id)
        }
        for (let [i, query] of plan.frontiers.entries()) {
          let id = 'frontier:' + session + ':' + i
          await listen(id, query)
          frontierKeys.push(id)
        }
      }
      await queued
      // Recheck once after installing frontier subscriptions. A write between
      // planning and the initial frontier snapshot must not disappear.
      lastWindow = { key, revision, plan }
      if (replaced) {
        queueMicrotask(() => {
          for (let notify of listeners) notify()
        })
      }
      return {
        entries: windowKeys.flatMap((key) =>
          rows(key).sort((a, b) =>
            Number((a.entry as Comp).seq) - Number((b.entry as Comp).seq)
          )
        ),
        before: plan.before,
        after: plan.after,
        total: plan.total,
        offset: plan.offset,
      }
    })
    serial = result
    return result
  }
  // What the backend drew of each part the entries here show, by its words.
  let said = new Map<string, string>()
  let part = (shown: Part) => said.get(partWords(shown))
  let learned = async <T extends Bundle[]>(entries: T): Promise<T> => {
    let shown = shownIn(entries)
    if (!shown.length) return entries
    let drawn = await request('parts', [shown]) as Record<string, string>
    for (let [words, text] of Object.entries(drawn)) said.set(words, text)
    return entries
  }
  let agent: UIAgent = {
    start: async (text, options) =>
      await request('start', [text, options]) as string,
    models: async (session) =>
      await request('models', [session]) as ModelSelection,
    personas: async () => await request('personas') as Bundle[],
    selectModel: async (session, model) => {
      await request('selectModel', [session, model])
    },
    send: async (id, text) => await request('send', [id, text]) as string,
    taskEntry: async (id, text) =>
      await request('taskEntry', [id, text]) as { task: string; child: string },
    archive: async (id, value) => {
      await request('archive', [id, value])
    },
    authorizeMCP: async (action, name, callback) =>
      await request('authorizeMCP', [
        action,
        name,
        callback,
      ]) as import('./mcp_auth.ts').MCPAuthReply,
    runtime: async (id) => await request('runtime', [id]) as Bundle[],
    control: async (id, action) =>
      await request('control', [id, action]) as string,
    sessions: async (selected, page) =>
      await request('sessions', [selected, page]) as Bundle[],
    tasks: async (page) => await request('tasks', [page]) as Bundle[],
    usage: async (session) => await request('usage', [session]) as Bundle[],
    children: async (id) => await request('children', [id]) as Bundle[],
    entrySource: async (session, eid, options) =>
      await request('entrySource', [session, eid, options]) as EntrySource,
    transcript: async (id) => learned(await select(id)),
    transcriptWindow: async (session, options) => {
      let page = await windowed(session, options)
      await learned(page.entries)
      return page
    },
    entry: (b) =>
      tree(transcriptViews, b, 'Transcript', vocab, {
        names: init.names,
        inlineImages: env('HARNESS_GRAPHICS') == 'kitty',
        image: (eid: string) => request('image', [eid]),
        part,
      }),
    line: (b, view = 'Line', ctx = {}) =>
      render(
        sessionViews,
        b,
        view,
        vocab,
        { names: init.names, part, ...ctx },
        'plain',
      ),
  }
  return {
    agent,
    traffic: link.stats,
    replica,
    subscribe: (fn: () => void) => {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    resume: () => request('resume'),
    idle: (session: string) => request('idle', [session]),
    /** Fake-provider barriers: observe dispatch and explicitly allow replies. */
    testing: options.fake
      ? {
        started: () => request('fakeStarted'),
        release: () => request('fakeRelease'),
      }
      : undefined,
    /** Force is explicit and also releases an outstanding graceful close. */
    force: () => {
      closing = true
      forceExit()
      detachDiagnostics()
      void end()
    },
    close: (options: { timeout?: number | null } = {}) =>
      shutdown ??= (async () => {
        closing = true
        listeners.clear()
        let cancel = () => {}
        let result = { drained: false }
        try {
          return result = await Promise.race([
            request('close').then(() => ({ drained: true })),
            forced,
            new Promise<{ drained: boolean }>((resolve) => {
              if (options.timeout === null) return
              cancel = clock.after(
                options.timeout ?? 2000,
                () => resolve({ drained: false }),
              )
            }),
          ])
        } finally {
          cancel()
          if (result.drained) release()
          else await end()
          await queued
          replica.close()
          detachDiagnostics()
          listeners.clear()
        }
      })(),
  }
}
