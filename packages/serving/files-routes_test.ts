// A release served on this machine loads its scripts as yaks.app releases
// them as modules of their own: each compiled alone at its own path, named
// in its page's import map, and preloaded.
import { afterAll, equal, match, ok, test } from '@yaks/testing'
import { queried, servedAppModule } from '@yaks/esbuild/file'
import { fileAt } from './files-routes.ts'
import { folder, modulesOf, reader } from '@yaks/release/released'

let dir = new URL('./fixtures/modules', import.meta.url).pathname
let kept = Deno.makeTempDirSync({ prefix: 'yaks-modules-' })
afterAll(() => Deno.remove(kept, { recursive: true }))
let modules = modulesOf(dir, kept)
let reporter = () => Promise.resolve({ text: '', hash: '' })
let get = (path: string, lent = modules) =>
  fileAt(reader(dir), new Request(`http://host${path}`), reporter, lent)
// The page as yaks.app serves it while its pack is not kept yet.
let unpacked = { ...modules, pack: undefined }

test('a page names each of its modules by its compiled name, and preloads what its first imports', async () => {
  let page = await (await get('/', unpacked)).text()
  let map = JSON.parse(
    /<script type="importmap">(.*?)<\/script>/.exec(page)![1],
  ).imports
  let main = map['/main.ts'], lib = map['/lib/n.ts']
  // It starts a worker, so it is kept again naming that, apart from the batch.
  match(main, /^\/main\.js\?v=[a-f0-9]{64}$/)
  match(lib, /^\/lib\/n\.js\?v=[a-f0-9]{64}&in=[a-f0-9]{64}$/)
  ok(page.includes(`src="${main}"`), page)
  ok(
    page.includes(
      `<link rel="modulepreload" href="${lib.replace('&', '&amp;')}">`,
    ),
    page,
  )
  // A module answers there, its imports as written, immutable, and at the
  // path it was written at, which pages already open still name.
  let got = await get(lib)
  equal((await get(lib.replace('.js?', '.ts?'))).status, 200)
  equal(
    [got.headers.get('cache-control'), await got.text()],
    ['public, max-age=31536000, immutable', 'export let n = 1\n'],
  )
  ok((await (await get(main)).text()).includes("from './lib/n.ts'"))
  // Kept where yaks.app keeps it, with the rest its release compiled in the
  // batch its address names, which nobody reads at /__m/.
  let { name, batch } = queried(new URL(lib, 'http://host').searchParams)!
  ok(await servedAppModule(folder(kept), { name, batch }))
  equal((await get(`/__m/${name}.js`)).status, 404)
  equal((await get(`/__m/${batch}.json`)).status, 404)
})

test('a module nobody kept, and a package module nobody compiled, answer nothing', async () => {
  equal((await get(`/main.ts?v=${'0'.repeat(64)}`)).status, 404)
  equal((await get(`/__m/${'0'.repeat(64)}.js`)).status, 404)
})

test('a module worker loads at its own address as linked, since no map reaches it', async () => {
  let grow = await (await get('/grow.ts')).text()
  let lib = /from '\.(\/lib\/n\.ts\?v=[a-f0-9]{64})'/.exec(grow)
  ok(lib, grow)
  equal(await (await get(lib![1])).text(), 'export let n = 1\n')
})

test('a packed page loads its own modules as one file, which starts its worker packed', async () => {
  let page = await (await get('/')).text()
  let map = JSON.parse(
    /<script type="importmap">(.*?)<\/script>/.exec(page)![1],
  ).imports
  let main = map['/main.ts']
  match(main, /^\/pack-0\.js\?v=[a-f0-9]{64}$/)
  ok(page.includes(`src="${main}"`), page)
  ok(!page.includes('modulepreload'), page)
  let packed = await (await get(main)).text()
  ok(
    /=1;/.test(packed.replaceAll(' ', '')) && !packed.includes('./lib/n.ts'),
    packed,
  )
  // It names its worker's pack, kept for good, at the worker's own path.
  let grow = /"\.(\/grow\.ts\?v=[a-f0-9]{64})"/.exec(packed)
  ok(grow, packed)
  let worker = await get(grow![1])
  equal(
    [worker.status, worker.headers.get('cache-control')],
    [200, 'public, max-age=31536000, immutable'],
  )
  let code = await worker.text()
  ok(!/\b(?:import|from)\b/.test(code), code)
  // Until the page is packed it starts the linked worker.
  let plain = await (await get(
    /src="(\/main\.js[^"]*)"/.exec(await (await get('/', unpacked)).text())![1],
  )).text()
  let linked = /\/grow\.ts\?v=[a-f0-9]{64}/.exec(plain)![0]
  equal(await (await get(linked)).text(), await (await get('/grow.ts')).text())
  ok(/new URL\("\.\/main\.ts",\s*import\.meta\.url\)/.test(packed), packed)
})
