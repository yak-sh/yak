// Reads the app source and its imports from the release's files.
import { modules } from '@yaks/esbuild'
import { refuse } from '@yaks/tools/arguments'
import { WRAPPER } from '@yaks/platform/app-worker-config'
import { WORKER } from '@yaks/platform/file-rules'

/**
 * The modules the script carries: the app source (default `worker.js`), its
 * imports, and everything those import, read out of the app's own files by
 * `read` the way the runtime links them (@yaks/esbuild `modules`).
 *
 * A specifier naming a file the app never wrote is left out, and Cloudflare
 * refuses the upload naming the module it cannot find — a better sentence
 * than any this could invent, and the deploy is refused either way. A
 * specifier naming one of the upload's own parts is refused as the walk
 * reaches it, whether or not the app wrote that file.
 */
export let carried = async (
  read: (path: string) => Promise<Uint8Array<ArrayBuffer> | null>,
  main = WORKER,
): Promise<{ name: string; bytes: Uint8Array<ArrayBuffer> }[]> => {
  let unreserved = (name: string) => {
    if (name == WRAPPER || name == 'metadata') {
      throw refuse(
        'arguments',
        `refused module ${name}: reserved for the platform upload`,
      )
    }
    return read(name)
  }
  let { files } = await modules(unreserved, main)
  return [...files].map(([name, bytes]) => ({ name, bytes }))
}
