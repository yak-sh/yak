// The declared persona_shipped effect: a persona a checkout ships as files
// (./shipped.ts), kept in this graph as the files say it, so a host that does
// not wear it can still map, ablate and show it. The config names each one by
// its directory in the primary checkout and the key its eids derive from, as
// the host that wears it derives them, so both graphs name it alike:
//
//   {"use": "@yaks/persona", "with": {"shipped": [
//     {"dir": "plugins/yaks-app/persona", "key": "operator-persona"}]}}
//
// It starts with the process that works the effects and polls: a poll stats
// the directory, and a pass reads and keeps the files only when it moved. The
// files are kept as written: a slot their host fills when it wears them
// (`{{plus_price}}`) stays a slot here. A set of files `shipped` refuses is
// reported once each time it changes, and the graph keeps what it last said.

import * as fs from '@yaks/file/io'

import { type Handlers, sleep } from '@yaks/effects'
import type { Bundle, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { primary } from '@yaks/git/host'
import type { Context } from '@yaks/tracker/report'
import { join } from 'node:path'
import { kept, shipped } from './shipped.ts'

/** A persona shipped as files: its directory in the primary checkout, and
 * the key each row's eid derives from with a file's name
 * (`derivedEid(key + '|' + name)`). */
export type Shipped = { dir: string; key: string }

/** What this effect reads from the plugin's config. */
export type ShippedOptions = { shipped?: Shipped[] }

/** Only the host capabilities this effect uses. */
export type ShippedHost = {
  graph: Graph
  stopping?: AbortSignal
  report?: (error: unknown, context?: Partial<Context>) => void | Promise<void>
}

/** Injectable boundaries for tests; production reads the checkout. */
export type ShippedRuntime = {
  roots?: (g: Graph) => Promise<string[]>
  pause?: typeof sleep
  poll?: number
}

/** Each `.md` file's text in `dir`, by name, and a stamp that moves when any
 * of them does; none where there is no such directory. */
export let readShipped = async (
  dir: string,
): Promise<{ files: Record<string, string>; stamp: string } | undefined> => {
  let names: string[] = []
  try {
    for await (let e of fs.readDir(dir)) {
      if (e.isFile && e.name.endsWith('.md')) names.push(e.name)
    }
  } catch (error) {
    if (fs.isNotFound(error)) return undefined
    throw error
  }
  names.sort()
  let files: Record<string, string> = {}
  for (let n of names) files[n] = await fs.readTextFile(join(dir, n))
  let stamp = names.map((n) => `${n}\n${files[n]}`).join('\n\0')
  return { files, stamp }
}

/** The writes that keep a shipped persona's `files` in `g`: none where it
 * already says them. */
export let keepShipped = async (
  g: Pick<Graph, 'storage'>,
  files: Record<string, string>,
  key: string,
): Promise<Bundle[]> =>
  await kept(g.storage, shipped(files, (n) => derivedEid(`${key}|${n}`)))

/** `persona_shipped`, when the config names any shipped persona. */
export let shippedEffects = (
  host: ShippedHost,
  options: ShippedOptions = {},
  runtime: ShippedRuntime = {},
): Handlers => {
  let list = options.shipped ?? []
  if (!list.length) return {}
  let roots = runtime.roots ?? primary
  let pause = runtime.pause ?? sleep
  let stopping = host.stopping ?? AbortSignal.abort()
  // The stamp each directory was last kept or refused at.
  let seen = new Map<string, string>()
  let pass = async () => {
    for (let root of await roots(host.graph)) {
      for (let { dir, key } of list) {
        let at = join(root, dir)
        let read = await readShipped(at)
        if (!read || seen.get(at) == read.stamp) continue
        seen.set(at, read.stamp)
        try {
          let writes = await keepShipped(host.graph, read.files, key)
          if (writes.length) {
            await host.graph.apply(writes, { trusted: true })
          }
        } catch (error) {
          console.warn('@yaks/persona shipped —', at, error)
          await host.report?.(error, {
            tags: { step: 'persona_shipped', dir: at },
          })
        }
      }
    }
  }
  // A failure outside one persona's files (the checkout unreadable) is told
  // once until it clears or changes.
  let told = ''
  let safely = async () => {
    try {
      await pass()
      told = ''
    } catch (error) {
      if (String(error) == told) return
      told = String(error)
      console.warn('@yaks/persona shipped —', error)
      await host.report?.(error, { tags: { step: 'persona_shipped' } })
    }
  }
  let running: Promise<void> | undefined
  let watch = () =>
    running ??= (async () => {
      do {
        await safely()
        if (stopping.aborted) break
        await pause(runtime.poll ?? 2_000, stopping)
      } while (!stopping.aborted)
    })().finally(() => running = undefined)
  return { persona_shipped: watch }
}
