import { equal, test, throws } from '@yaks/testing'
import type { Diagnostic } from 'typescript-native/unstable/async'
import {
  type API,
  check,
  diagnostics,
  format,
  pooled,
  type Program,
} from './check-source.ts'

let error = (code: number, fileName?: string, pos = 0): Diagnostic => ({
  code,
  fileName,
  pos,
  end: pos + 1,
  category: 1,
  text: `failure ${code}`,
})

let rig = () => {
  let calls: string[] = []
  let program: Program = {
    getProgramDiagnostics: () => Promise.resolve([error(1), error(2)]),
    getConfigFileParsingDiagnostics: () => Promise.resolve([error(3)]),
    getSyntacticDiagnostics: (f) => {
      calls.push(`parse ${f}`)
      return Promise.resolve([error(4, f)])
    },
    getBindDiagnostics: (f) => {
      calls.push(`bind ${f}`)
      return Promise.resolve([error(5, f)])
    },
    getSemanticDiagnostics: (f) => {
      calls.push(`types ${f}`)
      return Promise.resolve([error(6, f), error(5, f)])
    },
  }
  return { program, calls }
}

test('native source checking retains project errors and every diagnostic phase of selected sources', async () => {
  let { program, calls } = rig()
  equal((await diagnostics(program, ['a.ts', 'b.ts'])).found, [
    error(1),
    error(2),
    error(3),
    error(4, 'a.ts'),
    error(5, 'a.ts'),
    error(6, 'a.ts'),
    error(4, 'b.ts'),
    error(5, 'b.ts'),
    error(6, 'b.ts'),
  ])
  equal(calls, [
    'parse a.ts',
    'bind a.ts',
    'types a.ts',
    'parse b.ts',
    'bind b.ts',
    'types b.ts',
  ])
})

test('a check out of time keeps what it found and names the sources it left', async () => {
  let { program } = rig()
  let late = Promise.withResolvers<void>()
  let checked = await diagnostics(
    {
      ...program,
      getSemanticDiagnostics: (f) => {
        if (f == 'a.ts') return Promise.resolve([error(6, f)])
        late.resolve()
        return new Promise(() => {})
      },
    },
    ['a.ts', 'b.ts', 'c.ts'],
    late.promise,
  )
  equal(checked.left, ['b.ts', 'c.ts'])
  equal(checked.found.at(-1), error(6, 'a.ts'))
})

test('a project still opening when time is out leaves every source and closes', async () => {
  let closed = false
  let checked = await check(
    {
      updateSnapshot: () => new Promise(() => {}),
      close: () => {
        closed = true
        return Promise.resolve()
      },
    },
    '/c/tsconfig.json',
    ['a.ts'],
    Promise.resolve(),
  )
  equal([checked, closed], [{ found: [], left: ['a.ts'] }, true])
})

test('a native source check opens its configured project and closes after diagnostics', async () => {
  let { program } = rig(), calls: unknown[] = []
  await check(
    {
      updateSnapshot: (params) => {
        calls.push(params)
        return Promise.resolve({
          getProject: (config) => {
            calls.push(config)
            return { program }
          },
        })
      },
      close: () => {
        calls.push('closed')
        return Promise.resolve()
      },
    },
    '/c/tsconfig.json',
    ['a.ts'],
  )
  equal(calls, [
    { openProjects: ['/c/tsconfig.json'] },
    '/c/tsconfig.json',
    'closed',
  ])
})

test('a native compiler closes when opening or checking fails', async () => {
  let { program } = rig()
  for (
    let getProject of [
      () => undefined,
      () => ({
        program: {
          ...program,
          getProgramDiagnostics: () =>
            Promise.reject(new Error('check failed')),
        },
      }),
    ]
  ) {
    let closed = false
    await throws(() =>
      check(
        {
          updateSnapshot: () => Promise.resolve({ getProject }),
          close: () => {
            closed = true
            return Promise.resolve()
          },
        },
        '/c/config.json',
        ['a.ts'],
      ), /Cannot open|check failed/)
    equal(closed, true)
  }
})

test('native diagnostics retain file positions, nested explanations and global errors', () => {
  let d = { ...error(1, '/c/a.ts', 5), messageChain: [error(2)] }
  equal(
    format(d, () => 'a\n123x', '/c'),
    'a.ts(2,4): error TS1: failure 1\n  failure 2',
  )
  equal(format(error(3), () => '', '/c'), 'error TS3: failure 3')
})

test('native diagnostic positions count UTF-16 characters across non-ASCII text', () => {
  let text = "// 🐂 café\nlet café = '🐂'; let count: number = café\n"
  let d = error(2322, '/c/a.ts', text.indexOf('count'))
  equal(format(d, () => text, '/c'), 'a.ts(2,22): error TS2322: failure 2322')
})

test('checks running at once share a compiler, which the last one closes', async () => {
  let made = 0, closed = 0
  let take = pooled((): API => {
    made++
    return {
      updateSnapshot: () =>
        Promise.resolve({ getProject: () => ({ program: rig().program }) }),
      close: () => {
        closed++
        return Promise.resolve()
      },
    }
  })
  let a = take(), b = take()
  await a.close()
  equal([made, closed], [1, 0])
  await b.close()
  equal([made, closed], [1, 1])
  await take().close()
  equal([made, closed], [2, 2])
})

test('projects opened at once wait for the compiler to start, so one serves all', async () => {
  let asked: string[][] = []
  let started = Promise.withResolvers<void>()
  let take = pooled((): API => ({
    updateSnapshot: async ({ openProjects }) => {
      asked.push(openProjects)
      await started.promise
      return { getProject: () => ({ program: rig().program }) }
    },
    close: () => Promise.resolve(),
  }))
  let open = (config: string) =>
    take().updateSnapshot({ openProjects: [config] })
  let both = Promise.all([open('a.json'), open('b.json')])
  await Promise.resolve()
  equal(asked, [[]])
  started.resolve()
  await both
  equal(asked, [[], ['a.json'], ['b.json']])
})
