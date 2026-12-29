/** A visitor's first build, said as the stages of making it.
 *
 * The home page shows somebody with no account their app being made. They
 * read what is happening to it, never the tools, files or helpers doing it.
 * The stages only go forward: a fix after a look is still that look.
 *
 * @module
 */
import type { Bundle, Comp } from '@yaks/graph/bundle'
import { theirs } from '@yaks/session/conversation-data'
import { toolEid } from '@yaks/tools/result'

/** One stage: what it says while it is under way and once it is past, and
 * the glyph beside it (@yaks/ui `Glyph`). */
export type Stage = { doing: string; done: string; icon: string }

/** The stages in the order they come, by name. */
export let STAGES: Record<string, Stage> = {
  read: {
    doing: 'Reading what you asked for…',
    done: 'Read what you asked for',
    icon: 'read',
  },
  plan: {
    doing: 'Working out how to make it…',
    done: 'Worked out how to make it',
    icon: 'think',
  },
  start: {
    doing: 'Starting your app…',
    done: 'Started your app',
    icon: 'make',
  },
  build: {
    doing: 'Building your app…',
    done: 'Built your app',
    icon: 'edit',
  },
  try: {
    doing: 'Trying your app out…',
    done: 'Tried your app out',
    icon: 'look',
  },
  online: {
    doing: 'Putting your app online…',
    done: 'Put your app online',
    icon: 'deploy',
  },
  last: {
    doing: 'Giving your app a last look…',
    done: 'Gave your app a last look',
    icon: 'look',
  },
}

let BY_TOOL = new Map(
  Object.entries({
    app_new: 'start',
    app_install: 'start',
    app_files: 'build',
    sandbox_exec: 'build',
    sandbox_write: 'build',
    sandbox_ship: 'build',
    app_preview: 'try',
    app_test: 'try',
    app_deploy: 'online',
  }).map(([name, stage]) => [toolEid(name), stage]),
)
let DEPLOY = toolEid('app_deploy')

let comp = (b: Bundle, name: string) => b[name] as Comp | undefined

/** The names of the stages the turn under way has reached, from its calls
 * and their results. `read` is among them only where `entries` hold the
 * words the turn answers, and so the whole turn ({@link reached}).
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { toolEid } from '@yaks/tools/result'
 * import { stagesOf } from './build-stages.ts'
 * let asked = { entity: { eid: 'q' }, content: { body: 'A sign-up sheet' } }
 * let call = (eid: string, tool: string) =>
 *   ({ entity: { eid }, call: { to: toolEid(tool) } })
 * equal(stagesOf([asked]), ['read'])
 * equal(
 *   stagesOf([asked, call('a', 'app_new'), call('b', 'app_preview'), call('c', 'app_files')]),
 *   ['read', 'start', 'build', 'try'],
 * )
 * let deploy = call('d', 'app_deploy')
 * let result = { entity: { eid: 'r' }, result: { call: 'd' } }
 * equal(stagesOf([deploy]), ['online'])
 * equal(stagesOf([deploy, result]), ['online', 'last'])
 * equal(stagesOf([deploy, { ...result, refusal: {} }]), ['online'])
 * ```
 */
export let stagesOf = (entries: Bundle[]): string[] => {
  let from = entries.findLastIndex(theirs)
  let turn = entries.slice(from + 1)
  let names = new Set(from < 0 ? [] : ['read'])
  let deploys = new Set<string>()
  for (let b of turn) {
    if (!b.call) continue
    let to = String(comp(b, 'call')!.to)
    names.add(BY_TOOL.get(to) ?? 'plan')
    if (to == DEPLOY) deploys.add(b.entity.eid)
  }
  let online = turn.some((b) =>
    b.result && !b.refusal && !b.exception && !b.failed &&
    deploys.has(String(comp(b, 'result')!.call))
  )
  if (online) names.add('last')
  return Object.keys(STAGES).filter((name) => names.has(name))
}

/** The stages once a step said `now`: a whole turn's stand alone, and part
 * of one adds to what it had reached.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { reached } from './build-stages.ts'
 * equal(reached(['read', 'start'], ['try']), ['read', 'start', 'try'])
 * equal(reached(['read', 'last'], ['read']), ['read'])
 * equal(reached(['read'], undefined), ['read'])
 * ```
 */
export let reached = (was: string[] = [], now: string[] = []): string[] =>
  now.includes('read')
    ? now
    : Object.keys(STAGES).filter((s) => was.includes(s) || now.includes(s))
