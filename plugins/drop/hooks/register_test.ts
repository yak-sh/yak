import { equal, test } from '@yaks/testing'
import { register } from './register.js'
import { TOOLS } from './tools.js'

type Hook = (...args: unknown[]) => unknown

// The mod loaded by an engine whose environment holds `env`, its cache already
// expired: what it registered, the timers it set and the commands it ran.
let loaded = async (env: Record<string, string>) => {
  let hooks: Record<string, Hook> = {}
  let did = { tools: 0, timers: 0, ran: 0 }
  register((name: string, ...rest: unknown[]) => {
    hooks[name] = rest.at(-1) as Hook
  })
  let $ = {
    env: { get: (k: string) => Promise.resolve(env[k]) },
    command: { register: () => Promise.resolve() },
    tool: { register: () => Promise.resolve(did.tools++) },
    clock: {
      now: () => Promise.resolve(1000),
      after: () => (did.timers++, { cancel: () => {} }),
    },
    ui: { log: () => {} },
    session: {
      id: () => Promise.resolve('s'),
      usage: () => Promise.resolve({ context: {} }),
    },
    process: {
      run: () => {
        did.ran++
        return Promise.resolve({
          exitCode: 0,
          stdout: '{"calls":[],"summaries":[]}',
        })
      },
    },
  }
  let next = (e: unknown) => e
  await hooks['session.start']($, {}, next)
  await hooks['session.measure']($, { promptCache: { expiresAt: 0 } }, next)
  await hooks['session.compact']($, { trigger: 'auto', messages: [] }, next)
  return did
}

test('a session gets the context tools, and yak is asked what leaves', async () => {
  equal(await loaded({}), { tools: TOOLS.length, timers: 1, ran: 1 })
})

test('in a harness step the mod offers no tools and asks yak nothing', async () => {
  equal(await loaded({ YAK_MODEL_STEP: '1' }), { tools: 0, timers: 0, ran: 0 })
})
