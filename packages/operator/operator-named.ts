// What a space's Operator's object calls the work it runs, so the report of
// a kill names it, and which work a tab's say starts.
import type { Handlers } from '@yaks/effects'
import type { Tab } from '@yaks/notify/whereabouts'
import type { Tool } from '@yaks/session'

type Timed = <T>(name: string, work: () => Promise<T>) => Promise<T>

/** Each handler run through `timed` by its own name alone: a session's id in
 * it would make every session a kind of work of its own. */
export let named = (
  handlers: Handlers,
  timed: Timed,
): Handlers =>
  Object.fromEntries(
    Object.entries(handlers).map(([name, run]) => [
      name,
      Object.assign(
        (...args: Parameters<typeof run>) =>
          timed(name, async () => await run(...args)),
        run,
      ),
    ]),
  )

/** Each tool's call run through `timed` as `tool <name>`: every call is one
 * `session_tool`, which says nothing of which tool an isolate killed for its
 * memory ran. */
export let toolsNamed = (tools: Tool[], timed?: Timed): Tool[] =>
  timed
    ? tools.map((tool) => ({
      ...tool,
      run: (args, ctx) =>
        timed(`tool ${tool.name}`, async () => await tool.run(args, ctx)),
    }))
    : tools

/** What a tab's say starts: the Operator warmed for a tab a person is at
 * (once, for a say that only asks for that), and their whereabouts kept from
 * any other say. */
export let tabStarts = (
  { tab, warm }: { tab: Tab; warm: boolean },
  working: boolean,
) => ({
  warm: !!(tab.visible && tab.focused && (!warm || !working)),
  present: !warm,
})
