// Rewrite clone packs before the directory loses the rows identifying each
// app's paths. Collect unreferenced objects after those rows have gone.
import type { Exclusions } from '@yaks/backup/exclusions'
import type { Objects } from '@yaks/blob'
import { collectGit } from '@yaks/git/app-collect'
import {
  eraseAppGit,
  type GitStorage,
  type Held,
  heldInGit,
  writes,
} from '@yaks/git/app-source'
import type { Comp, Graph } from '@yaks/graph'
import { purgeEntities } from '@yaks/graph/trash'
import type { ReadRow } from '@yaks/platform/directory-client'
import { bites } from '@yaks/fp'
import { line } from '@yaks/query'
import { directoryRows } from './directory.ts'

export let readDirectory = (graph: Graph): ReturnType<typeof directoryRows> =>
  directoryRows({
    query: async (q) =>
      (await graph.read(q)).map((row) => ({
        ...row,
        policy: { revision: 0 },
      })) as ReadRow[],
    apply: () => Promise.reject(new Error('restore inventory is read only')),
  })

let refs = (graph: Graph): Held => ({
  read: async (q) => await graph.read(q),
  write: async (rows) => await graph.apply(rows, { trusted: true }),
})

export let gitForRestore = (
  directory: Graph,
  objects: Graph,
  blobs: Objects,
  origin: (slug: string) => string,
): {
  rewrite(exclusions: Exclusions): Promise<void>
  collect(now: number): Promise<void>
  held(shas: string[]): Promise<Set<string>>
} => {
  let reader = readDirectory(directory)
  let dir = refs(directory)
  let loan: GitStorage & { origin: typeof origin } = {
    store: () => writes(refs(objects)),
    purge: async (eids) => await purgeEntities(objects, eids),
    blobs: () => blobs,
    raw: () => blobs,
    origin,
  }
  return {
    async rewrite({ addresses, omits }) {
      let gone = [
        ...new Set(
          addresses.filter(({ kind }) => kind === 'app').map(({ id }) => id),
        ),
      ]
      if (!gone.length) return
      let spaces = (await reader.all()).filter((space) =>
        !omits('space', space.eid)
      )
      let by = new Map(spaces.map((space) => [space.eid, space]))
      let locations = new Map<string, Set<string>>()
      let place = (app: string, space: string) =>
        locations.set(app, (locations.get(app) ?? new Set()).add(space))
      for (let some of bites(gone, 50)) {
        for (
          let row of await dir.read(
            line`.entity.eid=${some}&.app&.fields=app.space`,
          )
        ) {
          let space = (row.app as Comp | undefined)?.space
          if (space) place(row.entity.eid, String(space))
        }
        for (
          let row of await dir.read(
            line`.app_transfer.app=${some}&.app_transfer_answer&.fields=app_transfer.app,app_transfer.from`,
          )
        ) {
          let { app, from } = row.app_transfer as { app: string; from: string }
          place(app, from)
        }
      }
      for (let [app, spaces] of locations) {
        for (let eid of spaces) {
          let space = by.get(eid)
          if (space) await eraseAppGit(loan, dir, space, app, async () => {})
        }
      }
    },
    async collect(now) {
      // No concurrent writers to protect in an isolated restore.
      await collectGit(loan, dir, now, undefined, 0)
      await collectGit(loan, dir, now, undefined, 0)
    },
    held: async (shas) => await heldInGit(loan, dir, await reader.all(), shas),
  }
}
