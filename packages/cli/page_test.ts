import { memory } from '@yaks/file/memory'
import * as io from '@yaks/file/io'
import { test, tick } from '@yaks/testing'
import { assertEquals, assertMatch } from '@std/assert'
import {
  ahead,
  type Body,
  type Build,
  type Built,
  bundle,
  compiled,
  imports,
  keep,
  kept,
  split,
} from './page.ts'
import { close } from './held.ts'

let get = (handle: (r: Request) => Promise<Response>) =>
  handle(new Request('http://x/x'))

// Answers each make from the list in turn: a string is the body, an Error a
// failure, and `hang` a make that settles only once aborted (and notes it).
let makes = (...plan: (string | Error | 'hang')[]) => {
  let seen = { tries: 0, aborted: false }
  let make = (signal: AbortSignal): Promise<Body> => {
    let next = plan[seen.tries++]
    if (next == 'hang') {
      return new Promise((_, reject) =>
        signal.onabort = () => {
          seen.aborted = true
          reject(new Error('aborted'))
        }
      )
    }
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next)
  }
  return { seen, make }
}

test('a body that never comes is given up on, and made again', async () => {
  let { seen, make } = makes('hang', 'made')
  let handle = kept('/x', 'text/plain', make, { limit: 0 })
  assertEquals((await get(handle)).status, 500)
  assertEquals(seen.aborted, true)
  assertEquals(await (await get(handle)).text(), 'made')
})

test('a body made early starts when its host starts it, and only once', async () => {
  let { seen, make } = makes('made')
  let start: (() => Promise<unknown>) | undefined
  let handle = kept('/x', 'text/plain', make, { early: (m) => start = m })
  await tick()
  assertEquals(seen.tries, 0)
  await start!()
  assertEquals(seen.tries, 1)
  assertEquals(await (await get(handle)).text(), 'made')
  assertEquals(seen.tries, 1)
})

test('a body started early that fails is made again by the first request', async () => {
  let { seen, make } = makes(new Error('no'), 'made')
  let handle = kept('/x', 'text/plain', make, { early: (m) => void m() })
  await tick()
  assertEquals(await (await get(handle)).text(), 'made')
  assertEquals(seen.tries, 2)
})

test('a make still going when its host closes is ended', async () => {
  let { seen, make } = makes('hang')
  let closing = new AbortController()
  let handle = kept('/x', 'text/plain', make, { closing: closing.signal })
  let answer = get(handle)
  closing.abort()
  await tick()
  assertEquals(seen.aborted, true)
  assertEquals((await answer).status, 500)
})

test('a closing process lets a make it stopped settle, and leaves one still going', async () => {
  let ended = (closing: Promise<void>) => {
    let done = false
    void closing.then(() => done = true)
    return async () => (await tick(), done)
  }
  let going = Promise.withResolvers<Body>()
  let answer = get(kept('/x', 'text/plain', () => going.promise))
  assertEquals(await ended(close())(), true)
  going.resolve('made')
  assertEquals(await (await answer).text(), 'made')

  let stopped = Promise.withResolvers<Body>()
  let given = get(kept('/x', 'text/plain', () => stopped.promise, { limit: 0 }))
  assertEquals((await given).status, 500)
  let closed = ended(close())
  assertEquals(await closed(), false)
  stopped.reject(new Error('stopped'))
  assertEquals(await closed(), true)
})

test('a body once made is kept, and revalidated by its hash', async () => {
  let { seen, make } = makes('made')
  let handle = kept('/x', 'text/plain', make)
  let first = await get(handle)
  assertEquals(await first.text(), 'made')
  let second = await get(handle)
  assertEquals(await second.text(), 'made')
  assertEquals(second.headers.get('etag'), first.headers.get('etag'))
  let again = await handle(
    new Request('http://x/x', {
      headers: { 'if-none-match': first.headers.get('etag')! },
    }),
  )
  assertEquals([again.status, seen.tries], [304, 1])

  let bytes = new TextEncoder().encode('made')
  let binary = kept('/x', 'text/plain', () => Promise.resolve(bytes))
  let before = await get(binary)
  let tag = before.headers.get('etag')!
  bytes.fill(0)
  let after = await get(binary)
  assertEquals(await after.text(), 'made')
  assertEquals(after.headers.get('etag'), tag)
  assertEquals(
    (await binary(
      new Request('http://x/x', {
        headers: { 'if-none-match': tag },
      }),
    )).status,
    304,
  )
})

let compiling = (rebuild: Build['rebuild']) => {
  let seen = { cancelled: 0, disposed: 0 }
  let build: Build = {
    rebuild,
    cancel: () => {
      seen.cancelled++
      return Promise.resolve()
    },
    dispose: () => {
      seen.disposed++
      return Promise.resolve()
    },
  }
  return { seen, build }
}

test('a completed build releases its context and ignores later cancellation', async () => {
  let stop = new AbortController()
  let { seen, build } = compiling(() =>
    Promise.resolve({ outputFiles: [{ path: '/built.js', text: 'built' }] })
  )
  assertEquals(await compiled(build, stop.signal), 'built')
  stop.abort()
  assertEquals(seen, { cancelled: 0, disposed: 1 })
})

test('a cancelled build releases its context without returning its output', async () => {
  let stop = new AbortController()
  let done!: (value: Built) => void
  let { seen, build } = compiling(() =>
    new Promise((resolve) => {
      done = resolve
    })
  )
  let answer = compiled(build, stop.signal).catch((e) => e.message)
  stop.abort()
  done({ outputFiles: [{ path: '/built.js', text: 'incomplete' }] })
  assertEquals(await answer, 'browser bundle was stopped')
  assertEquals(seen, { cancelled: 1, disposed: 1 })
})

test('a failed build releases its context', async () => {
  let { seen, build } = compiling(() => Promise.reject(new Error('broken')))
  assertEquals(await compiled(build).catch((e) => e.message), 'broken')
  assertEquals(seen.disposed, 1)
})

// Modules held in memory, at paths under this package, as esbuild reads them.
let held = (files: Record<string, string>) => {
  let at = (name: string) => new URL(`./held/${name}`, import.meta.url)
  let texts = new Map(
    Object.entries(files).map(([name, text]) => [at(name).pathname, text]),
  )
  let plugin: import('esbuild').Plugin = {
    name: 'held',
    setup: (build) => {
      build.onResolve({ filter: /./ }, ({ path, importer }) => {
        let from = path.startsWith('.') ? `file://${importer}` : at('')
        let found = new URL(path, from).pathname
        return texts.has(found) ? { path: found } : undefined
      })
      build.onLoad({ filter: /./ }, ({ path }) => {
        let contents = texts.get(path)
        if (contents == null) return
        return {
          contents,
          loader: path.endsWith('.tsx') ? 'tsx' : 'ts',
          resolveDir: new URL('../', at('')).pathname,
        }
      })
    },
  }
  return { at, opts: { plugins: [plugin] } }
}

test('a bundled page compiles its JSX against React', async () => {
  let { at, opts } = held({ 'page.tsx': 'export let page = <><b>hi</b></>\n' })
  let code = await bundle(at('page.tsx'), undefined, opts)
  let url = `data:text/javascript;base64,${btoa(code)}`
  let { page } = await import(url)
  assertEquals(page.props.children.type, 'b')
  assertEquals(page.props.children.props.children, 'hi')
})

test('pages bundled together run what they share from one chunk at the site root', async () => {
  let { at, opts } = held({
    'shared.ts': `export let shared = () => 'one copy'\n`,
    'a.ts':
      `import { shared } from './shared.ts'\nconsole.log('a', shared())\n`,
    'b.ts':
      `import { shared } from './shared.ts'\nconsole.log('b', shared())\n`,
  })
  let made = await split(
    { '_a.js': at('a.ts'), '_b.js': at('b.ts') },
    undefined,
    opts,
  )
  let [chunk, ...more] = Object.keys(made.chunks)
  assertEquals(more, [])
  assertEquals(imports(made.entries['_a.js']), [chunk])
  assertEquals(imports(made.entries['_b.js']), [chunk])
  assertEquals(made.chunks[chunk].includes('one copy'), true)
  assertEquals(made.entries['_a.js'].includes('one copy'), false)
})

// Run entries of a split build in turn, each chunk once, as a page would.
let ran = async (
  made: Awaited<ReturnType<typeof split>>,
  ...names: string[]
) => {
  let log: string[] = []
  let key = `ran${crypto.randomUUID()}`
  let held = globalThis as unknown as Record<string, unknown>
  held[key] = (line: string) => log.push(line)
  let url = (code: string): string =>
    'data:text/javascript,' + encodeURIComponent(
      `let say=globalThis[${JSON.stringify(key)}];` +
        code.replace(
          /(["'])\/(_yak\/chunk[^"']+)\1/g,
          (_, _q, at) => JSON.stringify(url(made.chunks[at])),
        ),
    )
  for (let name of names) await import(url(made.entries[name]))
  delete held[key]
  return log
}

test('scripts that share different parts load a few chunks, each run once, and never another script they did not import', async () => {
  let { at, opts } = held({
    'x.ts': `say('x')\nexport let it = () => 'from x'\n`,
    'y.ts': `say('y')\nexport let it = () => 'from y'\n`,
    'z.ts': `say('z')\nexport let it = () => 'from z'\n`,
    'a.ts':
      `import { it } from './x.ts'\nsay('a ' + it())\nexport let made = () => 'of a'\n`,
    'b.ts':
      `import './m.ts'\nimport { it } from './y.ts'\nimport { it as z } from './z.ts'\nsay('b ' + it() + z())\n`,
    'm.ts':
      `import { made } from './a.ts'\nsay('m ' + made())\nexport let it = () => 'from m'\n`,
    'e.ts': `import { it } from './m.ts'\nsay('e ' + it())\n`,
    'c.ts':
      `import { it } from './x.ts'\nimport { it as y } from './y.ts'\nsay('c ' + it() + y())\n`,
    'd.ts':
      `import { it } from './z.ts'\nimport { it as x } from './x.ts'\nsay('d ' + it() + x())\n`,
  })
  let made = await split(
    Object.fromEntries(
      ['a', 'b', 'c', 'd', 'e'].map((n) => [`_${n}.js`, at(`${n}.ts`)]),
    ),
    undefined,
    opts,
  )
  assertEquals((await ran(made, '_c.js')).toSorted(), [
    'c from xfrom y',
    'x',
    'y',
  ])
  // A shared module that imports a script runs after it.
  assertEquals(
    (await ran(made, '_e.js')).filter((line) => !/^[yz]$/.test(line)),
    ['x', 'a from x', 'm of a', 'e from m'],
  )
  assertEquals((await ran(made, '_d.js')).includes('a from x'), false)
  let all = await ran(made, '_a.js', '_b.js', '_c.js', '_d.js')
  assertEquals(all.toSorted(), [
    'a from x',
    'b from yfrom z',
    'c from xfrom y',
    'd from zfrom x',
    'm of a',
    'x',
    'y',
    'z',
  ])
})

test('a bundled page carries a package it reaches only by a dynamic import', async () => {
  let code = await bundle({
    code: `export let load = () => import('@std/yaml')`,
    at: new URL('./.page.ts', import.meta.url),
  })
  assertEquals(code.includes('a document separator is expected'), true)
})

test('a shared browser package leaves only the specifiers its import map names', async () => {
  let at = new URL('./.page.ts', import.meta.url)
  let code = await bundle(
    {
      at,
      code:
        `import React from 'react'; import { jsx } from 'react/jsx-runtime'; console.log(React.version, jsx('div', {}));`,
    },
    undefined,
    { external: ['react'] },
  )
  assertMatch(code, /from\s*["']react["']/)
  assertEquals(/from\s*["']react\/jsx-runtime["']/.test(code), false)
})

test('a body made ahead is found under its key, and only there', async () => {
  let dir = new URL(`file://${memory()}/made/`)
  await keep(dir, 'canvas', 'made')
  // As a JSON import answers: the module, or that there is none.
  let load = async (url: URL) => {
    try {
      return { default: JSON.parse(await io.readTextFile(url)) }
    } catch {
      throw Object.assign(new Error(), { code: 'ERR_MODULE_NOT_FOUND' })
    }
  }
  assertEquals(await ahead('canvas', dir, load), 'made')
  assertEquals(await ahead('other', dir, load), undefined)
})

test('a written entry keeps the module it stands at when it imports it', async () => {
  let { at, opts } = held({
    'main.ts': `globalThis.document.title = 'mounted'\n`,
  })
  let main = at('main.ts')
  let code = await bundle(
    { code: `import ${JSON.stringify(main.href)}`, at: new URL('../x', main) },
    undefined,
    opts,
  )
  assertMatch(code, /mounted/)
})
