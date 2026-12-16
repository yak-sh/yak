/** Navigation picked from successful tool results in a conversation step. */
import type { Bundle, Comp } from '@yaks/graph'
import { stand } from './operator-talk.ts'
import { destination, type Go } from './operator-go.ts'
import { toolEid } from '@yaks/tools/result'
let comp = (row: Bundle, name: string) => row[name] as Comp | undefined

let GO = toolEid('go_to')
let release = {
  app_new: 'slug',
  app_deploy: 'app',
  app_rollback: 'app',
  app_update: 'app',
}
let byTool = (names: Record<string, string>) =>
  new Map(Object.entries(names).map(([name, arg]) => [toolEid(name), arg]))
export let appChanges = byTool(release)
export let appStarts = byTool({ app_new: 'slug' })
export let appWork = byTool({
  ...release,
  app_files: 'app',
  sandbox_ship: 'app',
})
export let appWrites = byTool({ app_files: 'app', sandbox_ship: 'app' })

/** Keep the first navigation of each request, even when its tools land
 * in separate steps. A newcomer may also follow work on an existing app. */
export let goSteps = (
  entries: Bundle[],
  from: number,
  space: string,
  fork?: string,
): Go[] => {
  let calls = new Map<string, { row: Bundle; turn: string }>()
  let turns = new Map<string, Go>()
  let worked = new Map<string, Go>()
  let through = new Map<string, string>()
  let asks = new Map<string, string>()
  let turn = fork ?? ''
  for (let row of entries) {
    if (row.intake && !row.system && !row.notice) turn = row.entity.eid
    let session = comp(row, 'entry')?.session
    if (typeof session != 'string') continue
    let anchor = turn || session
    through.set(row.entity.eid, anchor)
    if (row.ask) {
      asks.set(
        row.entity.eid,
        through.get(String(comp(row, 'ask')?.through)) ?? anchor,
      )
    }
    if (row.call) {
      calls.set(row.entity.eid, {
        row,
        turn: asks.get(String(comp(row, 'call')?.source)) ?? anchor,
      })
    }
    if (!row.result || row.refusal || row.exception) continue
    let call = calls.get(String(comp(row, 'result')?.call))
    if (!call) continue
    let tool = comp(call.row, 'call')
    let name = String(tool?.to)
    let args = tool?.args as Record<string, unknown> | undefined
    let following: Go['following'] = appStarts.has(name)
      ? 'started'
      : appWork.has(name)
      ? 'worked'
      : undefined
    if (!args || (name != GO && !following)) continue
    let named = args[appWork.get(name) ?? '']
    let [scope, app] = typeof named == 'string' && named.includes('/')
      ? named.split('/', 2)
      : [args.space, named]
    // A write to a draft offers the draft, which the app's page beside the
    // chat opens at the page the person is on (operator-go.ts `goUrl`).
    let draft = appWrites.has(name)
      ? (comp(row, 'result')?.value as { draft?: unknown } | undefined)?.draft
      : undefined
    let to = name == GO ? destination(args) : (!scope || scope == space) &&
      destination(
        typeof draft == 'string'
          ? { kind: 'draft', app, draft }
          : { kind: 'app', app },
      )
    if (!to) continue
    let seq = Number(comp(row, 'entry')?.seq)
    let picks = following == 'worked' ? worked : turns
    if (!picks.has(call.turn)) {
      picks.set(call.turn, {
        turn: call.turn,
        at: stand(session, seq),
        to,
        following,
      })
    }
  }
  return [...turns.values(), ...worked.values()].filter((go) =>
    Number(go.at.slice(go.at.lastIndexOf(':') + 1)) > from
  )
}
