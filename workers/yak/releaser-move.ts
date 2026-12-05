// The releases and pointer moves agents made before they wrote as themselves
// (M-31958, session.ts `acting`): each was stamped as the person whose
// credential the agent held, so an app's history reads "by Jeff" for work an
// agent did. A stamp is the agent's where its instrument (a connector's or the
// CLI's credential) has also written as an agent for that same person, which
// a person's own browser never does. Which agent it was is not kept, so it
// becomes the unnamed one, "an agent" (@yaks/platform/instrument `UNNAMED`),
// as speaker-move.ts does in the Operator stores.
//
// Each stamp moves only while it still names the person, so a second run
// writes nothing.
import { line } from '@yaks/query'
import type { Bundle, Comp } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import { agentEid, agentRow, UNNAMED } from '@yaks/platform/instrument'
import { PLATFORM_STORE } from '@yaks/platform/names'
import type { Rule } from './mover.ts'

// The stamps that say who put a release out: its row's `created`, a pointer
// move's `switched`, and an app's `last_deploy`.
let STAMPS = ['created', 'switched', 'last_deploy']

let idOf = (v: unknown) =>
  typeof v == 'string'
    ? v
    : typeof (v as Comp | null)?.eid == 'string'
    ? String((v as Comp).eid)
    : null

export let releaserMove = (
  row: Bundle,
  read?: Parameters<Rule['move']>[1],
): Bundle[] => {
  if (!read) throw new Error("an agent's instrument is read off its writes")
  let out: Bundle = { entity: { eid: row.entity.eid }, $was: {} }
  let held = new Set<string>()
  for (let name of STAMPS) {
    let stamp = row[name] as Comp | undefined
    let person = idOf(stamp?.by), via = idOf(stamp?.via)
    if (!person || !via) continue
    let agent = read(
      line`.created.via=${via}&.created.by.acts_for.person=${person}&.limit=1&.fields=entity.eid`,
    ).length
    if (!agent) continue
    out[name] = { by: agentEid(person, UNNAMED) }
    out.$was![name] = { by: token(person) }
    held.add(person)
  }
  return held.size
    ? [out, ...[...held].map((person) => agentRow(person, UNNAMED))]
    : []
}

export let releaserRule: Rule = {
  mark: 'yak/store/releaser/1',
  stores: [PLATFORM_STORE],
  live: 'all',
  find:
    line`(.deploy&.created.by.person)|(.switched.by.person)|(.app&.last_deploy.by.person)&.fields=entity.eid,created.by,created.via,switched.by,switched.via,last_deploy.by,last_deploy.via`,
  move: releaserMove,
}
