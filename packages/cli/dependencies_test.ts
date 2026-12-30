import { memory } from '@yaks/file/memory'
import { test } from '@yaks/testing'
import * as io from '@yaks/file/io'
import { assertEquals, assertRejects } from '@std/assert'
import { runPnpm, stale } from './dependencies.ts'

let checkout = (wanted?: string, installed?: string) => {
  let root = memory()
  if (wanted != null) io.writeTextFileSync(`${root}/pnpm-lock.yaml`, wanted)
  if (installed != null) {
    io.mkdirSync(`${root}/node_modules/.pnpm`, { recursive: true })
    io.writeTextFileSync(`${root}/node_modules/.pnpm/lock.yaml`, installed)
  }
  return root
}

test('a checkout is stale until node_modules holds its lockfile', () => {
  for (
    let [wanted, installed, want] of [
      ['a', 'a', false],
      ['---\npnpm: 12\n\n---\na', 'a', false],
      ['a', 'b', true],
      ['a', undefined, true],
      [undefined, undefined, false],
    ] as [string | undefined, string | undefined, boolean][]
  ) {
    let root = checkout(wanted, installed)
    assertEquals(stale(root), want, `${wanted} installed as ${installed}`)
  }
})

// Starts only the programs a computer has, as a spawn does.
let computer = (...has: string[]) => {
  let ran: string[][] = []
  let start = (program: string, args: string[]) => {
    if (!has.includes(program)) {
      return Promise.reject(
        Object.assign(new Error(`spawn ${program} ENOENT`), { code: 'ENOENT' }),
      )
    }
    ran.push([program, ...args])
    let none = new Uint8Array()
    return Promise.resolve({
      success: true,
      code: 0,
      signal: null,
      stdout: none,
      stderr: none,
    })
  }
  return { ran, start }
}

test('a computer without pnpm runs the pinned one through npm', async () => {
  let root = checkout('a')
  io.writeTextFileSync(`${root}/package.json`, '{"pnpmVersion":"1.2.3"}')
  let ran = async (...has: string[]) => {
    let { ran, start } = computer(...has)
    await runPnpm(['install'], root, undefined, start)
    return ran
  }
  assertEquals(await ran('pnpm', 'npm'), [['pnpm', 'install']])
  assertEquals(await ran('npm'), [
    ['npm', 'exec', '--yes', '--package=pnpm@1.2.3', '--', 'pnpm', 'install'],
  ])
  await assertRejects(() => ran(), Error, 'needs pnpm 1.2.3')
})
