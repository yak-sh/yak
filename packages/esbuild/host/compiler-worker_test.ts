// The compiler Worker's doors over a stand-in for its object's binding.
import { equal, test } from '@yaks/testing'
import { compilerDoor, type Env, shelfDoor } from './compiler-worker.ts'

let calls: string[] = []
let env: Env = {
  COMPILER: {
    getByName: (name) => ({
      fetch: () => Promise.resolve(new Response('compiled')),
      warm: () => Promise.resolve(void calls.push(`warm ${name}`)),
      take: (key) => {
        calls.push(`take ${name} ${key}`)
        return Promise.resolve(new TextEncoder().encode('kept').buffer)
      },
      keep: () => Promise.resolve(),
    }),
  },
}

test('stripping a module wakes no container', async () => {
  calls.length = 0
  let js = await compilerDoor(env).strip('a.ts', 'let a: number = 1')
  equal(js.includes('number'), false)
  equal(calls, [])
})

test('warming and the shelf reach the one object that holds both', async () => {
  calls.length = 0
  await compilerDoor(env).warm()
  let key = `npm/tarball/${'a'.repeat(64)}`
  let kept = await shelfDoor(env).fetch(new Request(`http://shelf/${key}`))
  equal(await kept.text(), 'kept')
  equal(calls, [
    'warm cf-singleton-container',
    `take cf-singleton-container ${key}`,
  ])
})
