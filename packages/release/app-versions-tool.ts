import type { Comp } from '@yaks/graph'
import type { Answer, AppWork } from './app-tools.ts'
import type { Reach } from '@yaks/platform/tool-reach'
import {
  deployedOver,
  indented,
  KEEP,
  whatChanged,
} from '@yaks/platform/versions'

/** Release history, including the release each version went out over. */
export let versions = async (
  reach: Reach,
  work: AppWork,
  args: Comp,
): Promise<Answer> => {
  let { space, app } = await reach.app(args, false, true)
  let [all, moves] = await Promise.all([
    work.directory.deployIndex(app),
    work.directory.switches(app),
  ])
  if (!all.length) {
    return {
      text: `${space.slug}/${app.slug} has not been deployed`,
      space,
    }
  }
  let page = all.slice(0, KEEP)
  let bases = page.map((v, i) => deployedOver(all, moves, v) ?? all[i + 1])
  let shown = [...new Set([...page, ...bases])]
    .filter((v): v is typeof all[number] => !!v)
  let numbers = new Map(all.map((v) => [v.eid, v.version]))
  // Who moved it, as the person reads it: "you", or the name they go by
  // here, or an agent's for its person (stamps.ts `writers`). An eid is
  // nobody's name.
  let [whole, writers] = await Promise.all([
    work.directory.deploysAt(shown),
    work.directory.writers(
      moves.flatMap((m) => m.switched?.by ? [String(m.switched.by)] : []),
    ),
  ])
  // What each changed over the version it went out over, from the
  // manifests their rows carry: a release records every file it names,
  // so the list reads no Git tree (bug c02ee7b4).
  let clauses = page.map((at, i) =>
    whatChanged(
      bases[i] ? whole.get(bases[i].eid)!.files : null,
      whole.get(at.eid)!.files,
    )
  )
  let movers = new Map(writers)
  if (work.person && movers.has(work.person)) movers.set(work.person, 'you')
  // The newest KEEP, and the count says how many there are: an app keeps
  // every version it ever deployed (versions.ts), so the list is a page
  // and the older ones are still there to roll back to by number.
  return {
    text: [
      `${space.slug}/${app.slug}: ${all.length} ${
        all.length == 1 ? 'version' : 'versions'
      }${all.length > KEEP ? `, newest ${KEEP}` : ''}`,
      // Each says what it changed over the version it went out over,
      // which a deploy after a rollback makes older than the number below.
      ...page.map((at, i) => {
        let v = whole.get(at.eid)!
        let over = deployedOver(all, moves, at)
        return `- v${v.version}${v.version == app.version ? ' (live)' : ''}${
          v.version == app.published?.version ? ' (offered)' : ''
        }${v.at ? ` ${v.at}` : ''} — ${clauses[i]}${
          over && over != all[i + 1] ? ` (over v${over.version})` : ''
        }${v.commit ? ` [${v.commit}]` : ''}${
          v.message ? `\n${indented(v.message)}` : ''
        }`
      }),
      ...moves.sort((a, b) =>
        String(b.switched?.at).localeCompare(String(a.switched?.at))
      ).slice(0, KEEP).map((row) => {
        let move = row.switched!
        let to = `v${numbers.get(String(move.to))}`
        // A release made again where it stands (a recompile, a recovery)
        // moved nothing; "moved v22 → v22" reads as a puzzle.
        return (move.from == move.to
          ? `- ${to} released again`
          : `- moved ${
            move.from ? `v${numbers.get(String(move.from))}` : 'undeployed'
          } → ${to}`) +
          ` ${move.at}${
            move.by ? ` by ${movers.get(move.by) ?? 'someone'}` : ''
          }`
      }),
    ].join('\n'),
    space,
  }
}
