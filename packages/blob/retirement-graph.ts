// A referrer cancels its files' previous retirement in the same transaction.
import { after } from '@yaks/fp'
import { type Bundle, dead, type Plugin } from '@yaks/graph'
import { hook } from '@yaks/graph/plugin'
import { line } from '@yaks/query'
import { addressed } from './pin.ts'

/** Hashes in a written row or release manifest, including the file replaced. */
export let referenced = (row: Bundle): string[] => {
  let write = row.written as { sha?: string; was?: string } | undefined
  let deploy = row.deploy as { files?: string } | undefined
  return [
    write?.sha,
    write?.was,
    ...Object.values(JSON.parse(deploy?.files ?? '{}')),
  ]
    .filter((sha): sha is string => typeof sha == 'string' && !!sha)
    .map(addressed)
}

export let reclaimFiles = (): Plugin => ({
  name: 'yak/file-retirement',
  admission: () => true,
  hooks: {
    rules: hook(
      [
        'written',
        'deploy',
        'app',
        'space',
        'visit',
        'switched',
        '$delete',
        'tombstone',
      ],
      (bundles, tx) => {
        let touched = bundles.filter((b) =>
          'written' in b || 'deploy' in b || 'app' in b || 'space' in b ||
          'visit' in b || 'switched' in b ||
          dead(b)
        )
        if (!touched.length) return bundles
        return after(
          tx.get(touched.map((b) => b.entity.eid), [
            'written',
            'deploy',
            'app',
            'switched',
            'space',
            'visit',
          ]),
          (rows) => {
            let keys = new Set([...rows, ...touched].flatMap(referenced))
            let prefixes = new Set<string>()
            for (let row of [...rows, ...touched]) {
              if (row.app) prefixes.add(`/.releases/${row.entity.eid}/`)
              for (let comp of [row.deploy, row.switched]) {
                let app = (comp as { app?: string } | undefined)?.app
                if (typeof app == 'string') prefixes.add(`/.releases/${app}/`)
              }
            }
            let owners = new Set(
              touched.filter((b) =>
                'app' in b || 'space' in b || 'visit' in b || dead(b)
              )
                .map((b) => b.entity.eid),
            )
            if (!keys.size && !prefixes.size && !owners.size) return bundles
            return after(tx.read(line`.file_retirement`), (retirements) => {
              let out = [...bundles]
              for (let row of retirements) {
                let retired = row.file_retirement as {
                  keys: string[]
                  owner?: string | { eid: string }
                }
                if (retired.owner) {
                  if (
                    owners.has(
                      typeof retired.owner == 'string'
                        ? retired.owner
                        : retired.owner.eid,
                    )
                  ) {
                    out.push({
                      entity: row.entity,
                      file_retirement: { at: null },
                    })
                  }
                  continue
                }
                let keep = retired.keys.filter((key) =>
                  !keys.has(key) &&
                  ![...prefixes].some((prefix) => key.includes(prefix))
                )
                if (keep.length == retired.keys.length) continue
                out.push({
                  entity: row.entity,
                  ...keep.length
                    ? { file_retirement: { keys: keep } }
                    : { $delete: true },
                } as Bundle)
              }
              return out
            })
          },
        )
      },
    ),
  },
})
