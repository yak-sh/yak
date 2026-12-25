// What a space's Operator's object calls the work it runs, so the report of
// a kill names it, and which work a tab's say starts.
import type { Handlers } from '@yaks/effects'
import type { Tab } from '@yaks/notify/whereabouts'

/** Each handler run through `timed` by its own name alone: a session's id in
 * it would make every session a kind of work of its own. */
export let named = (
  handlers: Handlers,
  timed: <T>(name: string, work: () => Promise<T>) => Promise<T>,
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
