import { type Uploaded, uploads } from '@yaks/client/uploads'
import { bindUploads } from '@yaks/ux/upload'
import { ICON_LIMIT } from '@yaks/platform/routes'

/** An icon selected in Connections goes through the shared upload queue. The
 * Connections form is the host that saves the file and returns its receipt. */
export let bindConnectionIcon = (
  root: HTMLElement,
  person: string,
  page: string,
): () => void => {
  let connection = root.dataset.connectionIcon!
  let queue = uploads({
    scope: JSON.stringify([page, person, connection, 'icon']),
    parts: false,
    ask: async (_, init) => {
      let body = new FormData()
      body.set('do', 'icon')
      body.set('connection', connection)
      let name = new Headers(init.headers).get('x-yak-name')
      body.set(
        'icon',
        init.body as Blob,
        name ? decodeURIComponent(name) : 'icon',
      )
      let response = await fetch(page, {
        method: 'POST',
        headers: { accept: 'application/json' },
        body,
        signal: init.signal,
      })
      let answer = await response.json().catch(() => null) as
        | { say?: string; upload?: Uploaded }
        | null
      if (!response.ok || !answer?.upload) {
        throw Object.assign(
          new Error(answer?.say ?? 'Could not save the icon.'),
          { status: response.ok ? 422 : response.status },
        )
      }
      return answer.upload
    },
  })
  let off = bindUploads(root, queue, {
    accept: 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml,.ico',
    label: 'Icon',
    image: { src: root.dataset.iconSrc, limit: ICON_LIMIT },
  })
  return () => {
    off()
    queue.close()
  }
}
