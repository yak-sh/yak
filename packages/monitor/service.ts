import { sleep } from '@yaks/fp'
import type { Host } from '@yaks/host'
import { command } from '@yaks/process/command'
import { operatorOf } from '@yaks/session'
import {
  checkpoint,
  type Finding,
  type Monitor,
  monitorEid,
  observe,
  type Sample,
} from './observation.ts'

export type Options = Monitor & {
  command: [string, ...string[]]
  notify: string
  every?: number
  timeout?: number
}

let object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value == 'object' && !Array.isArray(value)

let finding = (value: unknown): value is Finding =>
  object(value) && typeof value.key == 'string' && !!value.key &&
  typeof value.title == 'string' && typeof value.detail == 'string' &&
  (value.at === undefined ||
    typeof value.at == 'string' && Number.isFinite(Date.parse(value.at)))

let sample = (output: Uint8Array): Sample => {
  let value: unknown = JSON.parse(new TextDecoder().decode(output))
  if (
    !object(value) || typeof value.cursor != 'string' || !object(value.facts) ||
    !Array.isArray(value.checks) || !value.checks.every(finding) ||
    !Array.isArray(value.events) || !value.events.every(finding)
  ) throw new Error('Invalid monitor sample')
  return value as Sample
}

let timedOut = (error: unknown) =>
  error instanceof DOMException && error.name == 'TimeoutError'

let collect = async (options: Options, since: string, signal: AbortSignal) => {
  let [program, ...args] = options.command
  let limit = options.timeout ?? 20_000
  let late = AbortSignal.timeout(limit)
  let output = await command(program, {
    args: [...args, since],
    stdout: 'piped',
    stderr: 'piped',
    signal: AbortSignal.any([signal, late]),
  }).output().catch((error) => {
    // The child rejects with a bare AbortError, whichever signal ended it.
    if (signal.aborted || !late.aborted) throw error
    throw new DOMException(
      `Monitor command gave no sample within ${limit} ms`,
      'TimeoutError',
    )
  })
  if (!output.success) {
    let detail = new TextDecoder().decode(output.stderr).trim().slice(0, 1000)
    throw new Error(`Monitor command exited ${output.code}: ${detail}`)
  }
  return sample(output.stdout)
}

/** Poll a configured collector while this host holds the monitor role. */
export let service = async (
  host: Pick<Host, 'graph' | 'report'>,
  options: Options,
  signal: AbortSignal,
): Promise<void> => {
  let graph = host.graph
  let eid = monitorEid(options.name)
  let failed: string | undefined
  let late = false
  while (!signal.aborted) {
    let step = 'read'
    try {
      let [previous] = await graph.get([eid], ['monitor'])
      step = 'collect'
      let current = await collect(options, checkpoint(previous), signal)
      step = 'record'
      if (signal.aborted) return
      await observe(
        graph,
        options,
        current,
        new Date().toISOString(),
        previous,
        async () => await operatorOf(graph, options.notify) ?? options.notify,
      )
      failed = undefined
      late = false
    } catch (error) {
      if (signal.aborted) return
      // One late sample is a busy machine, and the next resumes from the same
      // cursor. Two in a row leave the installation unwatched.
      let lone = timedOut(error) && !late
      late = timedOut(error)
      if (!lone && step != failed) {
        let tags = { package: '@yaks/monitor', monitor: options.name, step }
        if (host.report) await host.report(error, { tags })
        else console.error(tags, error)
      }
      if (!lone) failed = step
    }
    await sleep(options.every ?? 120_000, signal)
  }
}
