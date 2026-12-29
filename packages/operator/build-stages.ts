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

/** Both sets of stages, in their order. A step can cover part of a turn, and
 * the work can be a fork's, so what is said of one turn adds up.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { reached } from './build-stages.ts'
 * equal(reached(['read', 'try'], ['start']), ['read', 'start', 'try'])
 * equal(reached(['read'], undefined), ['read'])
 * ```
 */
export let reached = (was: string[] = [], now: string[] = []): string[] =>
  Object.keys(STAGES).filter((s) => was.includes(s) || now.includes(s))

/** The stages a turn has reached with the helpers its calls started.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { turnStages } from './build-stages.ts'
 * let turn = [
 *   { entity: { eid: 'q' }, content: { body: 'A sign-up sheet' } },
 *   { entity: { eid: 'f' }, call: { to: 'fork' } },
 * ]
 * equal(turnStages(turn, [{ call: 'f', stages: ['build'] }]), [
 *   'read', 'plan', 'build',
 * ])
 * equal(turnStages(turn, [{ call: 'old', stages: ['last'] }]), ['read', 'plan'])
 * ```
 */
export let turnStages = (
  entries: Bundle[],
  helpers: { call?: string; stages?: string[] }[] = [],
): string[] => {
  let calls = new Set(
    entries.slice(entries.findLastIndex(theirs) + 1).map((b) => b.entity.eid),
  )
  return helpers.filter((h) => h.call && calls.has(h.call))
    .reduce((all, h) => reached(all, h.stages), stagesOf(entries))
}
