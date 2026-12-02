// Preserve unfinished backup snapshots through the shared filesystem trash.
import { trash } from '@yaks/process/trash'

let dropDuplicates = async (source: string) => {
  for (let name of ['yak.db', 'tracker.db']) {
    let path = `${source}/${name}`
    try {
      let raw = await Deno.stat(path)
      let compressed = await Deno.stat(`${source}/night/${name}.zst`)
      if (!raw.isFile || !compressed.isFile) continue
      // Legacy interrupted jobs also used .zst for incomplete writes.
      // Compare the streams before removing a unique copy.
      let checked = await new Deno.Command('bash', {
        args: [
          '-o',
          'pipefail',
          '-c',
          'zstd -dcq -- "$1" | cmp -s -- "$2" -',
          'backup-trash',
          `${source}/night/${name}.zst`,
          path,
        ],
      }).output()
      if (checked.success) await Deno.remove(path)
      else if (checked.code != 1) {
        throw new Error(`Could not compare ${path} to its compressed copy`)
      }
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error
    }
  }
}

let [root, ...sources] = Deno.args
if (!root || !sources.length) {
  throw new Error('usage: backup-trash <root> <source>…')
}
for (let source of sources) {
  await dropDuplicates(source)
  let saved = await trash(source, root)
  if (saved) console.log(`backup: retained ${source} at ${saved}`)
}
