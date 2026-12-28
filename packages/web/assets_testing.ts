import type { Asset } from './assets.ts'

let encoded = (text: string) => new TextEncoder().encode(text)
let file = (url: URL) =>
  Deno.readFile(url).catch((error) => {
    if (
      error instanceof Deno.errors.NotFound ||
      error instanceof Deno.errors.IsADirectory
    ) return null
    throw error
  })

/** Read built or source assets without bundling browser modules. */
export let sourceAssets = (options: {
  public: URL
  scripts: Readonly<Record<string, string>>
  page(name: string): Promise<string | null>
  asset(path: string): Asset | undefined | Promise<Asset | undefined>
}) =>
async (path: string) => {
  let script = options.scripts[path]
  if (script != undefined) return encoded(script)
  if (/^\/[^/]+\.html$/.test(path)) {
    return await options.page(path.slice(1)).then((page) =>
      page == null ? null : encoded(page)
    )
  }
  let asset = await options.asset(path)
  if (asset?.file) return await file(asset.file)
  if (asset?.body) {
    let body = await asset.body()
    return typeof body == 'string' ? encoded(body) : body
  }
  if (asset?.bundle || (path.startsWith('/_') && path != '/_headers')) {
    return null
  }
  return await file(new URL('.' + path, options.public))
}
