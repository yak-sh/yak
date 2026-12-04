import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import {
  addressOf,
  compiledFiles,
  compiledName,
  type Keep,
  sourcesOf,
} from './file.ts'
import { compiled } from './strip.ts'

let kept = () => {
  let held = new Map<string, string>()
  let asked: string[] = []
  let keep: Keep = {
    has: (name) => (asked.push(name), Promise.resolve(held.has(name))),
    put: (name, code) => (held.set(name, code), Promise.resolve()),
  }
  return { held, asked, keep }
}

let counting = () => {
  let ran: string[] = []
  return {
    ran,
    compile: (
      path: string,
      source: string,
    ) => (ran.push(path), compiled(path, source)),
  }
}

test('a file is compiled once, whichever app or path holds it', async () => {
  let { held, keep } = kept()
  let { ran, compile } = counting()
  let one = await compiledFiles(
    await sourcesOf([{ path: 'a/x.ts', source: 'export let n: number = 1' }]),
    keep,
    compile,
  )
  let two = await compiledFiles(
    await sourcesOf([{ path: 'b/y.ts', source: 'export let n: number = 1' }]),
    keep,
    compile,
  )
  assertEquals(ran, ['a/x.ts'])
  assertEquals(one.get('a/x.ts'), two.get('b/y.ts'))
  assertEquals(held.get(one.get('a/x.ts')!), 'export let n = 1')
})

test('output the release before kept is taken at its word', async () => {
  let { asked, keep } = kept()
  let { ran, compile } = counting()
  let files = [
    { path: 'main.ts', source: "import './view.ts'\nlet a: number = 1" },
    { path: 'view.ts', source: 'export let b = 2' },
  ]
  let before = await compiledFiles(await sourcesOf(files), keep, compile)
  asked.length = ran.length = 0
  let edited = [files[0], { path: 'view.ts', source: 'export let b = 3' }]
  let after = await compiledFiles(await sourcesOf(edited), keep, compile, {
    known: new Set(before.values()),
  })
  assertEquals(ran, ['view.ts'])
  assertEquals(asked, [after.get('view.ts')])
  assertEquals(after.get('main.ts'), before.get('main.ts'))
  assertEquals(
    after.get('view.ts'),
    await compiledName('view.ts', await addressOf('export let b = 3')),
  )
})
