/** Read a result or collect a pending one, within the host's caller scope. */
import type { Bundle, Comp } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { HELD, PATIENCE } from '@yaks/tools/outlast'
import { valued } from '@yaks/tools/value'

export type Reach = {
  query: (args: Comp, call: Bundle) => Promise<unknown>
  wait: (handle: string, call: Bundle) => Promise<Bundle[]>
}

export let slots: Record<string, string> = {
  patience: String(PATIENCE / 1000),
  kept: String(HELD / 3_600_000),
}

export let runs = (_host: unknown, { reach }: { reach: Reach }): Runs => ({
  result_query: async (
    call,
  ) => [valued(call, await reach.query(argsOf(call), call))],
  result_wait: (call) => reach.wait(String(argsOf(call).result_handle), call),
})
