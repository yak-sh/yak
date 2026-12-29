// Adapter for the app store's editor-authenticated public file door.
import type { Files } from './publish.ts'
import { POSTED, type Row } from './posts.ts'

export type Ask = (path: string, init?: RequestInit) => Promise<Response>

let read = async (ask: Ask, path: string, init?: RequestInit) => {
  let response = await ask(path, init)
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(
      `Blog store ${init?.method ?? 'GET'} ${
        path.split('?')[0]
      } returned ${response.status}.`,
    )
  }
  return response
}

let fileAt = (path: string) =>
  '/public/' + path.split('/').map(encodeURIComponent).join('/')

export let publicFiles = (
  ask: Ask,
  lent: Pick<Files, 'png' | 'picture'>,
): Files => ({
  list: async () => await (await read(ask, '/public')).json(),
  put: async (path, body) => {
    let response = await read(ask, fileAt(path), {
      method: 'PUT',
      headers: { 'content-type': body.type },
      body,
    })
    await response.body?.cancel()
  },
  drop: async (path) => {
    let response = await ask(fileAt(path), { method: 'DELETE' })
    await response.body?.cancel()
    if (!response.ok && response.status !== 404) {
      throw new Error(`Could not unpublish ${path} (${response.status}).`)
    }
  },
  ...lent,
})

/** Reads one bounded page beyond the supported blog size rather than silently
 * treating posts omitted by a limit as unpublished. */
export let postedRows = async (ask: Ask): Promise<Row[]> => {
  let response = await read(
    ask,
    '/query?' + new URLSearchParams({ q: `${POSTED} .limit=1001` }),
  )
  let rows = await response.json()
  if (!Array.isArray(rows) || rows.length > 1000) {
    throw new Error('Expected at most 1,000 posted rows.')
  }
  return rows
}
