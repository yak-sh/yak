// T-8923, one time: a task @yaks/heal closed held its bug's resolved or
// archived time as the mark's own `at`. That time is copied to
// `completed.resolved` or `cancelled.archived`; `at` stays as it is. Heal's
// marks are the ones naming no writer, since 2026-10-11 when it began closing
// tasks, on a task about a tracker's bug. A second run finds nothing. The next
// commit deletes this.
//
//   deno run -A bin/backfill-closed.ts CONFIG check|apply [LIMIT]
//
// Applying saves the marks as they stood to .scratch/closed-<mark>-<ms>.json,
// then compares every row it moved with them.
import { compose } from '@yaks/cli/host'
import type { Bundle, Comp } from '@yaks/graph'
import { token } from '@yaks/graph/sha256'
import { absent, and, fields, ge, or, present } from '@yaks/query'
import { read } from '../packages/cli/config.ts'

let [config, mode = 'check', limit = 'Infinity'] = Deno.args
if (!config || !['check', 'apply'].includes(mode)) {
  throw Error('Usage: backfill-closed.ts CONFIG check|apply [LIMIT]')
}
let SINCE = '2026-10-11'
let BATCH = 50
let host = await compose(read(config), ['graph'])
let g = host.graph
try {
  for (
    let [mark, time] of [['completed', 'resolved'], ['cancelled', 'archived']]
  ) {
    let edges = await g.read(and(
      present('about'),
      present('edge.from.task'),
      present(`edge.from.${mark}`),
      absent(`edge.from.${mark}.by`),
      absent(`edge.from.${mark}.via`),
      ge(`edge.from.${mark}.at`, SINCE),
      g.vocab.comp('bug')
        ? or(absent('edge.to.doc'), present('edge.to.bug'))
        : absent('edge.to.doc'),
      fields('edge'),
    ))
    let eids = [
      ...new Set(
        edges.filter((b) => b.edge).map((b) => String((b.edge as Comp).from)),
      ),
    ]
    let tasks: Bundle[] = []
    for (let i = 0; i < eids.length; i += 500) {
      tasks.push(...await g.get(eids.slice(i, i + 500), [mark]))
    }
    let owed = tasks.filter((b) => {
      let m = b[mark] as Comp | undefined
      return m?.at && !m.by && !m.via && !m[time]
    })
    console.log(JSON.stringify({ mark, tasks: eids.length, owed: owed.length }))
    if (mode != 'apply') continue
    owed = owed.slice(0, Number(limit))
    await Deno.mkdir('.scratch', { recursive: true })
    await Deno.writeTextFile(
      `.scratch/closed-${mark}-${Date.now()}.json`,
      JSON.stringify(owed),
    )
    let moved = 0
    for (let i = 0; i < owed.length; i += BATCH) {
      let batch = owed.slice(i, i + BATCH)
      await g.apply(
        batch.map((b) => {
          let at = (b[mark] as Comp).at
          return {
            entity: { eid: b.entity.eid },
            [mark]: { [time]: at },
            $was: { [mark]: { at: token(at) } },
          }
        }),
        { trusted: true },
      )
      moved += batch.length
    }
    let wrong: string[] = []
    for (let i = 0; i < owed.length; i += 500) {
      let was = owed.slice(i, i + 500)
      let now = new Map(
        (await g.get(was.map((b) => b.entity.eid), [mark]))
          .map((b) => [b.entity.eid, b[mark] as Comp | undefined]),
      )
      for (let b of was) {
        let old = b[mark] as Comp, m = now.get(b.entity.eid)
        if (
          m?.[time] != old.at || m?.at != old.at || m?.by || m?.via ||
          m?.reason != old.reason
        ) wrong.push(b.entity.eid)
      }
    }
    console.log(JSON.stringify({ mark, moved, wrong }))
  }
} finally {
  await host.close()
}
