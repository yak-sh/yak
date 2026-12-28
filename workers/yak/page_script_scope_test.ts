// The platform's scripts run in an app's page as classic scripts, in the one
// global scope the app's own classic scripts declare their names in.
import { equal, test } from '@yaks/testing'
import { createContext, runInContext } from 'node:vm'
import { make } from '@yaks/web/assets'
import { pageScript } from '@yaks/serving/page-script'
import { ASSETS } from './assets.ts'

let PUBLIC = new URL('./public/', import.meta.url)

let sources = new Map<string, string>()
let assets = {
  fetch: async (req: Request) => {
    let name = new URL(req.url).pathname.slice(1)
    let asset = ASSETS.find((asset) => asset.name == name)!
    let body = asset.bundle || asset.body || asset.file
      ? await make(asset)
      : await Deno.readFile(new URL(name, PUBLIC))
    let text = typeof body == 'string' ? body : new TextDecoder().decode(body)
    sources.set(name, text)
    return new Response(text)
  },
}
await pageScript(assets, '/a/', 1, { badge: null }, (error) => {
  throw error
})

// What `code` declares in a page's global scope. Its declarations land there
// before its first line runs, so a script that then finds no document has
// still made them.
let declared = (code: string) => {
  let context = createContext({})
  let names = () =>
    runInContext('Object.getOwnPropertyNames(globalThis)', context) as string[]
  let before = new Set(names())
  try {
    runInContext(code, context)
  } catch { /* no document here */ }
  return names().filter((name) => !before.has(name))
}

test('page scripts: none declares a name in the scope an app shares with them', () => {
  equal(sources.has('_install.js'), true)
  equal(
    [...sources].map(([name, code]) => [name, declared(code)])
      .filter(([, names]) => names.length),
    [],
  )
})
