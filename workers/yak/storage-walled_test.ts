import { equal, test } from '@yaks/testing'

let code = await Deno.readTextFile(
  new URL('./public/storage.js', import.meta.url),
)
let mount = 'https://ada.yaks.app/vale/~k3f9x2ab7q1z/'

// The page's globals once the script has run in it, with a browser Worker that
// only keeps what it was started from.
let page = (origin: string) => {
  class Native {
    constructor(public script: string | URL, public options?: WorkerOptions) {}
  }
  let globals = {
    origin,
    Worker: Native,
    localStorage: {},
    sessionStorage: {},
  }
  new Function('globalThis', 'document', code)(globals, {
    currentScript: { src: `${mount}api/storage.js` },
    baseURI: mount,
    getElementById: () => null,
  })
  return { Native, Worker: globals.Worker }
}

test("a walled page starts its app's workers from a line that loads them", async () => {
  let { Native, Worker } = page('null')
  let source = async (script: string | URL, options?: WorkerOptions) => {
    let worker = new Worker(script, options)
    equal(worker instanceof Native, true)
    equal(worker.options, options)
    return await (await fetch(worker.script)).text()
  }
  equal(
    await source(new URL('grow.ts?v=1', mount), { type: 'module' }),
    `import "${mount}grow.ts?v=1"`,
  )
  // Chrome starts no module worker from an opaque origin's blob (T-10338).
  let grow = new Worker(new URL('grow.ts', mount), { type: 'module' })
  equal(new URL(grow.script).protocol, 'data:')
  equal(await source('./old.js'), `importScripts("${mount}old.js")`)
  // One the app made itself, or another host's, is the browser's to answer.
  for (
    let own of ['blob:null/a', 'data:text/javascript,1', 'https://b.dev/w.js']
  ) {
    equal(new Worker(own).script, own)
  }
})

test('a module worker started so runs its script before its messages', async () => {
  let script = 'data:text/javascript,' + encodeURIComponent(
    'await 0; onmessage = (e) => postMessage(e.data + 1)',
  )
  let at = 'data:text/javascript,' +
    encodeURIComponent(`import ${JSON.stringify(script)}`)
  let worker = new Worker(at, { type: 'module' })
  let answer = new Promise((done) => worker.onmessage = (e) => done(e.data))
  worker.postMessage(1)
  equal(await answer, 2)
  worker.terminate()
})

test('a page with an origin of its own keeps the browser’s Worker', () => {
  let { Native, Worker } = page('https://ada.yaks.app')
  equal(Worker, Native)
})

test('a save reads its answer to the end, so the request closes', async () => {
  let read = Promise.withResolvers<boolean>()
  let globals = {
    origin: 'https://ada.yaks.app',
    localStorage: {} as Record<string, string>,
  }
  Object.defineProperty(globals, 'localStorage', {
    configurable: true,
    get: () => {
      throw new Error('denied')
    },
  })
  let answer = {
    text: () => {
      read.resolve(true)
      return Promise.resolve('{}')
    },
  }
  new Function('globalThis', 'document', 'fetch', 'addEventListener', code)(
    globals,
    {
      currentScript: { src: `${mount}api/storage.js` },
      baseURI: mount,
      getElementById: () => ({ textContent: '{"saves":true}' }),
    },
    () => Promise.resolve(answer),
    () => {},
  )
  globals.localStorage.theme = 'dark'
  equal(await read.promise, true)
})
