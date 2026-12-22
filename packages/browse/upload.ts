// The files this page keeps: each sent to its store's blob door (@yaks/blob),
// the one a comment or a body links.
import { uploading } from '@yaks/blob/browser'
import type { Upload } from '@yaks/ux/attaching'
import { apiPath, hosting } from './hosting.ts'

let send = uploading(async (path, init) => {
  let answer = await fetch(apiPath(`/${path}`), init)
  let said = await answer.json().catch(() => ({}))
  if (answer.ok) return said
  throw Object.assign(
    new Error(said.message ?? `The server answered ${answer.status}`),
    { status: answer.status },
  )
})

let upload: Upload = async (file) => (await send(file)).url

/** Keeps a file and answers its address; absent in a terminal, which is
 * given no files. */
export let uploader = (): Upload | undefined =>
  hosting().terminal ? undefined : upload
