import { equal, test, throws } from '@yaks/testing'
import { compile } from './sqlite.ts'

// Starts only the programs a computer has, as a spawn does.
let ran = async (...has: string[]) => {
  let ran: string[][] = []
  await compile(['-O2', 'a.c'], '/work', (program, args) => {
    if (!has.includes(program)) {
      return Promise.reject(new Deno.errors.NotFound(program))
    }
    ran.push([program, ...args])
    return Promise.resolve()
  })
  return ran
}

test('a computer without a C compiler builds SQLite with Zig', async () => {
  equal(await ran('cc', 'zig'), [['cc', '-O2', 'a.c']])
  equal(await ran('zig'), [['zig', 'cc', '-mcpu=baseline', '-O2', 'a.c']])
  await throws(() => ran(), 'neither cc nor zig')
})
