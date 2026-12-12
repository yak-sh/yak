import type { Binding, Store } from '@yaks/store'
import type { ReferenceProbe } from '@yaks/platform/reference-probe'
import { digest, uploading } from '@yaks/blob/browser'
import { released } from './storefront_fixture.ts'
import { example } from './samples.ts'
import seed from './seed.json' with { type: 'json' }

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
  let { photoScope } =
    await (await visit('/author?book=new', { headers: visitor })).json()
  let { attachment } = await uploading(async (path, init) => {
    let headers = new Headers(init.headers)
    for (let [key, value] of Object.entries(visitor)) headers.set(key, value)
    headers.set('x-photo-scope', photoScope)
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

export let drawingFixture = (
  db: Store,
  binding: Binding,
  files: ReferenceProbe,
  swatch: Uint8Array<ArrayBuffer> = png,
) => {
  let images = new Map<string, Uint8Array<ArrayBuffer>>()
  let APP = {
    async fetch(path: string, init?: RequestInit) {
      if (path.startsWith('/pay/references/')) return files.fetch(path, init)
      if (path.startsWith('/pay/artifacts?')) {
        let bytes = await new Response(init?.body).bytes()
        let eid = await digest(new Blob([bytes]))
        images.set('/pay/artifacts/' + eid, bytes)
        return Response.json({ eid })
      }
      let image = images.get(path)
      if (image) return new Response(image)
      return binding.fetch(path, init)
    },
  }
  let FILES = {
    fetch: async (path: string) =>
      path === '/' + example
        ? new Response(swatch)
        : await released.fetch(path),
  }
  let draw = async (
    turn: string,
    bytes: Uint8Array<ArrayBuffer> | null = png,
  ) => {
    let builder = seed.find((row) => row.builder)!.entity.eid
    let build = crypto.randomUUID()
    let artifact = bytes ? await digest(new Blob([bytes])) : ''
    if (bytes) images.set('/blob/' + artifact, bytes)
    await db.apply([
      { entity: { eid: builder } },
      {
        entity: { eid: build },
        build: { for: turn, builder, variant: 'main' },
        ...!bytes && { failed: { reason: 'provider failure' } },
      },
      ...bytes
        ? [{
          entity: { eid: crypto.randomUUID() },
          built: { build, artifact, current: true },
        }]
        : [],
    ])
    return artifact
  }
  return { APP, FILES, draw }
}
