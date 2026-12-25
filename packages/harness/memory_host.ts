/** A `yak` host over a graph in memory (./memory.ts), as far as the harness's
 * effects and routes take one, with no config, database or plugin to compose. */
import type { Host } from '@yaks/host'
import type { NamedTool } from '@yaks/graph'
import { runner } from '@yaks/tools'
import { memory } from './memory.ts'

/** The host, the errors it was told of, and how it ends: `close()` aborts
 * {@link Host.stopping}, lets the effects it started finish, then releases
 * what was deferred. */
export let memoryHost = (
  more: Parameters<typeof memory>[0] & {
    /** the host's own tools, which `runner` calls */
    tools?: (host: Host) => NamedTool[]
    /** the packages a config would name, whose providers are asked */
    named?: string[]
  } = {},
): Host & { reports: unknown[]; close: () => Promise<void> } => {
  let h = memory(more)
  let stopping = new AbortController()
  let releases: (() => unknown)[] = []
  let reports: unknown[] = []
  let tools: NamedTool[] = []
  let calls: ReturnType<typeof runner> | undefined
  let host = {
    config: { db: ':memory:', plugins: more.named ?? [] },
    graph: h.g,
    fx: h.fx,
    vocab: h.vocab,
    storage: h.store,
    me: h.me,
    gone: h.gone,
    vault: h.vault,
    artifacts: h.artifacts,
    sandboxes: h.sandboxes,
    tools,
    get runner() {
      return calls ??= runner(h.g, { tools })
    },
    stopping: stopping.signal,
    defer: (release: () => unknown) => void releases.push(release),
    report: (error: unknown) => void reports.push(error),
    who: () => Promise.resolve(null),
    reports,
    close: async () => {
      stopping.abort()
      await h.fx.stop()
      for (let release of releases.reverse()) await release()
      h.close()
    },
  } as unknown as Host & { reports: unknown[]; close: () => Promise<void> }
  tools.push(...more.tools?.(host) ?? [])
  return host
}
