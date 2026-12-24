import { type Catalog, toolkitText } from '@yaks/esbuild'
import { addressOf, keptIn, MODULES_AT } from '@yaks/esbuild/file'
import { bare, resolver, textImports } from '@yaks/esbuild/link'
import { rootOf, serving } from './file-rules.ts'
import { browserFiles } from './fingerprint.ts'
import type { Modules } from './hashed.ts'
import type { Files } from './versions.ts'

export let TEXT = '@yaks/esbuild/text/'

/** Browsers read text imports of public files as modules of their values.
 * These modules are shared, so an app's file enters them only when the
 * release marks it public. A private file's import stays with its server. */
export let publicTextModules = (
  modules: Pick<Modules, 'origin' | 'store'>,
  catalog: Catalog,
  files: Files,
  read: (path: string) => Promise<string | null>,
  /** what the release before's map names, whose texts are kept already */
  before: Readonly<Record<string, string>> = {},
) => {
  let within = resolver(new Set(Object.keys(files)), {})
  let publicFiles = async () => {
    let config = serving(
      await read('wrangler.jsonc') ?? await read('wrangler.json') ?? '',
    )
    let root = rootOf('', config).slice(1)
    let folder = root ? root + '/' : ''
    return new Set([...browserFiles(files, config)].flatMap(([path, asset]) => {
      let source = folder + path
      return asset.public && files[source] == asset.original ? [source] : []
    }))
  }
  let publicPaths: ReturnType<typeof publicFiles> | undefined
  let from = async (key: string) => {
    if (bare(key)) return toolkitText(catalog, key)
    let path = key.slice(2)
    if ((await (publicPaths ??= publicFiles())).has(path)) {
      return read(path)
    }
  }

  let reads = new Map<string, Promise<string | undefined>>()
  let values = new Map<string, string>()
  let named = async (key: string) => {
    let text = await from(key)
    if (text == null) return
    let code = `export default ${JSON.stringify(text)}`
    let name = await addressOf(code)
    values.set(name, code)
    return TEXT + name
  }
  let link = (path: string, code: string) =>
    textImports(code, (spec) => {
      let key = bare(spec) ? spec : within(`./${path}`, spec)
      if (!key) return
      let asked = reads.get(key) ?? named(key)
      reads.set(key, asked)
      return asked
    })
  let keep = async () => {
    let store = keptIn(modules.store)
    let imports: Record<string, string> = {}
    let graph: Record<string, string[]> = {}
    await Promise.all([...values].map(async ([name, code]) => {
      if (Object.hasOwn(before, TEXT + name)) return
      if (!await store.has(name)) await store.put(name, code)
    }))
    for (let name of [...values.keys()].sort()) {
      let url = `${modules.origin}${MODULES_AT}${name}.js`
      imports[TEXT + name] = url
      graph[url] = []
    }
    return { imports, graph }
  }
  return { link, keep }
}
