// The kernel's half of a listen stream joined to the Wire's, over a watch that
// hands each line straight to the log.
import { equal, test } from '@yaks/testing'
import { log } from '@yaks/mcp/stream'
import type { Door } from '@yaks/durable-object/door'
import { newsIn, newsOf } from './connector-news.ts'

let TOOLS = 'notifications/tools/list_changed'

let started = () => {
  let held = new Map<string, unknown>()
  let own = log({
    keys: {
      get: <T>(key: string) => Promise.resolve(held.get(key) as T | undefined),
      put: (key, value) => Promise.resolve(void held.set(key, value)),
    },
    mark: 'r1',
  })
  let listen = async (asked: Parameters<typeof own.roster>[0]) => {
    let heard: string[] = []
    let answered: Promise<unknown> = Promise.resolve()
    let stop = newsOf({
      wire: (() => {}) as unknown as Door,
      asked,
      rostered: (asked) => {
        let answer = own.roster(asked)
        answered = answer
        return answer
      },
      watch: (_door, _at, line, sink) => newsIn(own, line, sink)!,
    }, (method) => heard.push(method))
    await answered
    await Promise.resolve()
    return { heard, stop }
  }
  return { own, listen }
}

let asked = (version: string, names: string[]) => ({
  session: '',
  agent: 'Claude "Code"',
  version,
  names,
})

test('an open listen stream hears the first call after a release', async () => {
  let { own, listen } = started()
  await own.roster({ ...asked('1', ['about']), init: true })
  let { heard, stop } = await listen(asked('1', ['about']))
  equal(heard, [])
  await own.roster(asked('2', ['about', 'mail_send']))
  await own.roster(asked('2', ['about', 'mail_send']))
  equal(heard, [TOOLS])
  stop()
  await own.tell({ method: TOOLS })
  equal(heard, [TOOLS])
})

test('a listen stream opened with an old list is told at once', async () => {
  let { own, listen } = started()
  await own.roster({ ...asked('1', ['about']), init: true })
  let { heard } = await listen(asked('2', ['about', 'mail_send']))
  equal(heard.includes(TOOLS), true)
})

test('a line of another kind is not news', () => {
  equal(newsIn(started().own, '.connectedActivity&*', () => {}), undefined)
})
