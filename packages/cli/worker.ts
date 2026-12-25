// `yak worker`: one worker a config declares, as a process (@yaks/process
// `workers` starts it, ./hires.ts writes its command). It opens no graph: it
// takes ready runs through its store's door, is rung on a socket of its own,
// and ends once idle.
import { denoListen } from '@yaks/api'
import * as disk from '@yaks/file/io'
import { artifactsAt } from '@yaks/file/blobs'
import type { Options } from '@yaks/host'
import { revealed } from '@yaks/host/config'
import { hired } from '@yaks/host/hired'
import { selfEid } from '@yaks/process'
import { socketClient } from '@yaks/process/http'
import { rung } from '@yaks/process/rung'
import { type Wind, wind } from '@yaks/process/wind'
import { dbOf } from './config.ts'
import { reporter, revision } from './report.ts'
import { stacked } from './stack.ts'
import { lookup, vaultOf } from './vault.ts'
import { facet } from './words.ts'

/** Run the worker `name` of the config at `path`: rung on `socket`, taking
 * its runs through the store's `door`. */
export let worker = async (
  path: string,
  name: string,
  socket: string,
  door: string,
  ending: Wind = wind,
): Promise<void> => {
  let { config } = await stacked(path)
  let version = await revision()
  let report = reporter(config, { via: selfEid() }, version, { worker: name })
  let secret = lookup(vaultOf(dbOf(config)))
  let stop = new AbortController()
  let store = socketClient(door)
  let failed = (error: unknown, handler?: string) =>
    void report(error, { tags: handler ? { handler } : {} })
  try {
    let { work } = await hired(config, name, facet, {
      host: {
        artifacts: artifactsAt(dbOf(config)),
        observed: report.observe,
        report: (error, context) => report(error, context),
        secret,
        stopping: stop.signal,
      },
      options: (_, said) => revealed(said, { secret }) as Options,
      version,
      report: (error, { handler }) => failed(error, handler),
    })
    let ring = () => false
    let server = denoListen(
      { path: socket, onListen: () => {} },
      () => new Response(null, { status: ring() ? 202 : 410 }),
    )
    let going = rung(
      (hear) => work({ fetch: (r) => store.fetch(r) }, stop.signal, { hear }),
      { stays: config.workers?.[name].realtime, signal: stop.signal },
    )
    ring = going.ring
    // Asked to end, it finishes the runs it holds: the store keeps its door
    // open for their answers.
    let release = ending.hold({
      drain: () => {
        stop.abort()
        return going.done.catch(() => {})
      },
    })
    try {
      await going.done
    } finally {
      release()
      await server.shutdown()
      await disk.remove(socket).catch((error) => {
        if (!(error instanceof disk.errors.NotFound)) throw error
      })
    }
  } catch (error) {
    failed(error)
    throw error
  } finally {
    await store.close()
    await report.close()
  }
}
