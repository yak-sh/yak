import { equal, test } from '@yaks/testing'
import { servingAuthority } from './app-serving-authority.ts'
import { EPOCH } from './directory-copy.ts'
import { within } from '@yaks/workerd/defects'

let app = '00000000-0000-4000-8000-000000000001'
let trips = 0
let authority = servingAuthority({
  read: (word) => word === 'app' ? app : null,
  write: () => {},
  hold: () => {},
  copy: () => null,
  directory: () => null,
  now: () => 0,
  transport: () => ({
    fetch: () =>
      Promise.resolve(++trips).then(() =>
        Response.json([{
          entity: { eid: app },
          app: { access: 'private' },
        }], { headers: { [EPOCH]: '3' } })
      ),
  }),
  vouch: () => {},
  atomic: (run) => run(),
  bind: () => {},
  mode: () => {},
})

test('the app retains its editor standing on recheck without a member row', async () => {
  let headers = { 'x-yak-app': app, 'x-yak-role': 'editor' }
  let forApp = new Request('https://app.test', {
    headers: { ...headers, 'x-yak-person': app },
  })
  let forStranger = new Request('https://app.test', {
    headers: {
      ...headers,
      'x-yak-person': '00000000-0000-4000-8000-000000000002',
    },
  })
  await authority.recheck(forApp)
  await authority.recheck(forStranger)
  equal(forApp.headers.get('x-yak-role'), 'editor')
  equal(forStranger.headers.get('x-yak-role'), null)
})

test('one invocation rechecking a reader on many sockets asks the directory once', async () => {
  let reader = () =>
    new Request('https://app.test', {
      headers: { 'x-yak-app': app, 'x-yak-person': app },
    })
  let invocation = () =>
    within({}, {}, () =>
      Promise.all(Array.from({ length: 26 }, () => {
        let req = reader()
        return authority.recheck(req).then(() => req.headers.get('x-yak-role'))
      })))
  trips = 0
  equal(await invocation(), Array(26).fill('editor'))
  equal(trips, 1)
  await invocation()
  equal(trips, 2)
})

test('an app that accepted a revision refuses a directory put back below it', async () => {
  let at = 0
  let words: Record<string, string> = { app, policy: '3', access: 'private' }
  let learn = (revision: string) => {
    let store = servingAuthority({
      read: (word) => words[word] ?? null,
      write: (word, value) => void (words[word] = value),
      hold: () => {},
      copy: () => ({}),
      directory: () => ({}),
      now: () => at += 20_000,
      transport: () => ({
        fetch: () =>
          Promise.resolve(
            Response.json([{
              entity: { eid: app },
              app: { access: 'private' },
            }], { headers: { [EPOCH]: revision } }),
          ),
      }),
      vouch: () => {},
      atomic: (run) => run(),
      bind: () => {},
      mode: () => {},
    })
    return store.learn(
      new Request('https://app.test', {
        headers: { 'x-yak-app': app, 'x-yak-policy': revision },
      }),
    ).then(() => 200, (e) => e.status)
  }
  equal(await learn('1'), 503)
  equal(await learn('4'), 200)
  equal(words.policy, '4')
})
