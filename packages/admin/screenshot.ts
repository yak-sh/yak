import * as fs from '@yaks/file/io'
import { CallError } from '@yaks/tools/errors'

/** Stream a private screenshot to a new file. Drain the frame even if
 * the directory is gone so the browser can finish its reply. */
export let receiveScreenshot = async (
  path: string | undefined,
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): Promise<boolean> => {
  using file = path == null ? undefined : await fs.open(path, {
    createNew: true,
    write: true,
    mode: 0o600,
  }).catch(async (e) => {
    if (fs.isNotFound(e)) return undefined
    await body.cancel()
    if (fs.isAlreadyExists(e)) {
      throw new CallError('screenshot', `${path} already exists.`)
    }
    throw e
  })
  await body.pipeTo(
    new WritableStream<Uint8Array>({
      async write(chunk) {
        if (!file) return
        for (let at = 0; at < chunk.length;) {
          let wrote = await file.write(chunk.subarray(at))
          if (!wrote) throw new Error('Could not write the screenshot')
          at += wrote
        }
      },
    }),
    { signal },
  )
  return file != null
}
