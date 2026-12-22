import { idb, stash } from '@yaks/client'

/** The browser's own durable components use the same person boundary.
 * @param {string} scope
 * @param {() => Promise<string | null>} identity
 * @returns {import('@yaks/client').Vault}
 */
export let appVault = (
  scope,
  identity,
) => {
  let open = identity().then((person) => ({
    disk: idb({ name: `yaks-local:${scope}:${person ?? 'anonymous'}` }),
  }))
  let vault = open.then(async ({ disk }) => {
    try {
      return { disk, rows: await disk.load() }
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== 'SecurityError') {
        throw error
      }
      return { disk: stash(), rows: [] }
    }
  })
  return {
    load: async () => (await vault).rows,
    save: async (rows) => (await vault).disk.save(rows),
    drop: async (eids) => (await vault).disk.drop(eids),
    clear: async () => (await vault).disk.clear(),
  }
}

/** The rows these vaults keep, whoever's they are.
 * @param {string[]} names
 * @returns {Promise<Set<string>>}
 */
export let keptEids = async (names) => {
  let rows = await Promise.all(names.map((name) => idb({ name }).load()))
  return new Set(rows.flat().map((row) => row.eid))
}
