// `yak worker`: one worker a config declares, as a process (@yaks/process
// `workers` starts it, ./hires.ts writes its command). It opens no graph: it
// takes ready runs through its store's door, is rung on a socket of its own,
// and ends once idle.
import { denoListen } from '@yaks/api'
import * as disk from '@yaks/file/io'
import { artifactsAt } from '@yaks/file/blobs'
import { resolvers } from '@yaks/fp'
import type { Config, Options } from '@yaks/host'
import { facetsOf, revealed, used } from '@yaks/host/config'
import { hired } from '@yaks/host/hired'
import { filled } from '@yaks/effects/work'
import { selfEid } from '@yaks/process'
import { socketClient } from '@yaks/process/http'
import { answering, rung } from '@yaks/process/rung'
import { type Wind, wind } from '@yaks/process/wind'
import { dbOf } from './config.ts'
import { reporter, revision } from './report.ts'
import { stacked } from './stack.ts'
import { lookup, vaultOf } from './vault.ts'
import { facet } from './words.ts'

/** A config whose worker `name` speaks every word of its stack, whatever its
 * own entries bring. A handler asks the vocabulary what its graph can hold, so
 * one missing a word does less and says nothing: a letter leaves without its
 * files. */
export let speaking = (config: Config, name: string): Config => {
  let worker = config.workers?.[name]
  if (!worker) return config
  let words = (p: Parameters<typeof facetsOf>[0]) =>
    facetsOf(p)?.includes('vocab') ?? true
  let own = new Set(worker.plugins.filter(words).map(used))
  let rest = (config.plugins ?? []).filter((p) => words(p) && !own.has(used(p)))
    .map((p) => ({ use: used(p), facets: ['vocab' as const] }))
  return {
    ...config,
    workers: {
      ...config.workers,
      [name]: { ...worker, plugins: [...worker.plugins, ...rest] },
    },
  }
}

/** Run the worker `name` of the config at `path`: rung on `socket`, taking
 * its runs through the store's `door`. One started `beside` others that are
 * full ends once idle, `realtime` or not. */
export let worker = async (
  path: string,
  name: string,
  socket: string,
  door: string,
  { beside = false, ending = wind }: { beside?: boolean; ending?: Wind } = {},
): Promise<void> => {
  let { config } = await stacked(path)
  let version = await revision()
  let report = reporter(config, { via: selfEid() }, version, { worker: name })
  let vault = vaultOf(dbOf(config))
  let secret = lookup(vault)
  let stop = new AbortController()
  // Asked to end, it finishes the runs it holds: the store keeps its door open
  // for their answers. The process exits once this settles, so it covers the
  // socket's removal and the last reports too.
  let gone = resolvers<void>()
  let release = ending.hold({
    drain: () => {
      stop.abort()
      return gone.promise
    },
  })
  let store = socketClient(door)
  let failed = (error: unknown, handler?: string) =>
    void report(error, { tags: handler ? { handler } : {} })
  try {
    let { work, close } = await hired(speaking(config, name), name, facet, {
      host: {
        artifacts: artifactsAt(dbOf(config)),
        observed: report.observe,
        report: (error, context) => report(error, context),
        secret,
        stopping: stop.signal,
        vault,
      },
      options: (_, said) => revealed(said, { secret }) as Options,
      version,
      report: (error, { handler }) => failed(error, handler),
    })
    let ring = () => false
    // What it left ready may want another process: its owner looks at once.
    let bell = answering(
      () => ring(),
      () =>
        void filled((path, init) => store.fetch(`http://store${path}`, init))
          .catch((error) => stop.signal.aborted || failed(error)),
    )
    let server = denoListen(
      { path: socket, onListen: () => {} },
      () => new Response(null, { status: bell.answer() }),
    )
    let going = rung(
      (hear) =>
        work({ fetch: (r) => store.fetch(r) }, stop.signal, {
          hear,
          full: bell.full,
        }),
      {
        stays: !beside && config.workers?.[name].realtime,
        signal: stop.signal,
      },
    )
    ring = going.ring
    try {
      await going.done
    } finally {
      // What its plugins deferred, while the store's door still answers.
      await close().catch((error) => failed(error))
      await server.shutdown()
      await disk.remove(socket).catch((error) => {
        if (!(error instanceof disk.errors.NotFound)) throw error
      })
    }
  } catch (error) {
    failed(error)
    throw error
  } finally {
    try {
      await store.close()
      await report.close()
    } finally {
      release()
      gone.resolve()
    }
  }
}
