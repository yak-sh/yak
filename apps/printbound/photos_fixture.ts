import { uploading } from '@yaks/blob/browser'
export let png = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4XmMAgv8AAQQBALcYKIEAAAAASUVORK5CYII=',
  ),
  (c) => c.charCodeAt(0),
)

export let upload = async (
  visit: (path: string, init: RequestInit) => Promise<Response>,
  visitor: Record<string, string>,
  data: Uint8Array<ArrayBuffer> = png,
) => {
  let draft = crypto.randomUUID()
  let root = '/photos/' + draft + '/'
  let { group } = await (await visit(root + 'scope', { headers: visitor }))
    .json()
  let { attachment } = await uploading(async (path, init) => {
    let headers = new Headers(init.headers)
    for (let [key, value] of Object.entries(visitor)) headers.set(key, value)
    headers.set('x-photo-group', group)
    headers.set('x-photo-consent', 'yes')
    if (init.body instanceof Blob) {
      headers.set('content-length', String(init.body.size))
    }
    let r = await visit(root + path, { ...init, headers })
    if (!r.ok) throw Error(await r.text())
    return r.json()
  })(new Blob([data]), { parts: true })
  return {
    attachment: attachment!,
    group,
    draft,
    references: JSON.stringify({ draft, photos: [attachment], consent: true }),
  }
}
