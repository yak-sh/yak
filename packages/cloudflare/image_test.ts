// An image is built and pushed once for its source, and what refuses it
// refuses the deploy.
import { equal, ok, test, throws } from '@yaks/testing'
import { imaged } from './image.ts'

let credentials = JSON.stringify({
  username: 'v1',
  password: 'p',
  account_id: '0f9613dfd3f0451df0bd0f12a1372ea3',
})
test('source-addressed images build and push once, and failures refuse the image', async () => {
  let held = new Set<string>(), calls: string[][] = []
  let failing = ''
  let ensure = (name: string) =>
    imaged({
      wrangler: ['wrangler'],
      name,
      context: '/compiler',
      dockerfile: '/worker/Dockerfile',
      has: (ref) => Promise.resolve(held.has(ref)),
      go: (cmd) => {
        calls.push(cmd)
        if (cmd[0] == 'wrangler') {
          return Promise.resolve({ ok: true, out: credentials })
        }
        if (cmd[1] == 'push' && !failing) {
          held.add(cmd[2])
        }
        return Promise.resolve({ ok: cmd[1] != failing, out: '' })
      },
    })
  let first = await ensure('compiler:inputs-one')
  await ensure('compiler:inputs-one')
  equal(calls.filter((c) => c[1] == 'build').length, 1)
  equal(calls.filter((c) => c[1] == 'login').length, 1)
  equal(calls.filter((c) => c[1] == 'push'), [['docker', 'push', first]])
  await ensure('compiler:inputs-two')
  equal(calls.filter((c) => c[1] == 'build').length, 2)
  ok(calls.find((c) => c[1] == 'build')!.includes('/worker/Dockerfile'))
  for (let failure of ['login', 'build', 'push']) {
    failing = failure
    await throws(() => ensure('compiler:inputs-' + failure), 'failed')
  }
})

test('registry credentials ride out an unreached Cloudflare API, and a refusal stops the image', async () => {
  let answers: { ok: boolean; out: string; err?: string }[] = [], waits = 0
  let ensure = () =>
    imaged({
      wrangler: ['wrangler'],
      name: 'compiler:inputs-one',
      context: '/compiler',
      has: () => Promise.resolve(true),
      wait: () => Promise.resolve(void waits++),
      go: (cmd) =>
        Promise.resolve(
          cmd[0] == 'wrangler' ? answers.shift()! : { ok: true, out: '' },
        ),
    })
  let unreached = { ok: false, out: '', err: '✘ [ERROR] fetch failed\n' }
  answers = [unreached, unreached, { ok: true, out: credentials }]
  equal(
    await ensure(),
    'registry.cloudflare.com/0f9613dfd3f0451df0bd0f12a1372ea3/compiler:inputs-one',
  )
  equal(waits, 2)
  answers = [{ ok: false, out: '', err: '✘ [ERROR] Not authorized\n' }]
  await throws(ensure, 'wrangler containers exited 1')
  equal(waits, 2)
})

test('an image push is sent again, three times at most', async () => {
  let push = async (...answers: boolean[]) => {
    let pushes = 0
    let got = await imaged({
      wrangler: ['wrangler'],
      name: 'compiler:inputs-one',
      context: '/compiler',
      has: () => Promise.resolve(false),
      go: (cmd) =>
        Promise.resolve({
          ok: cmd[1] != 'push' || answers[pushes++],
          out: cmd[0] == 'wrangler' ? credentials : '',
          err:
            'failed commit on ref "layer": Put "https://r.test/u": net/http: timeout awaiting response headers\n',
        }),
    }).then(() => 'pushed', (e) => e.message.split(' failed ')[1])
    return [pushes, got]
  }
  equal(await push(false, false, true), [3, 'pushed'])
  equal(await push(false, false, false, true), [
    3,
    'three times: timeout awaiting response headers',
  ])
})

test('a base stage is pushed once under its own name, then stands in for the stage', async () => {
  let repo = 'registry.cloudflare.com/0f9613dfd3f0451df0bd0f12a1372ea3/'
  let held = new Set<string>(), calls: string[][] = []
  let ensure = (name: string) =>
    imaged({
      wrangler: ['wrangler'],
      name,
      base: 'app:base-one',
      context: '/packages',
      has: (ref) => Promise.resolve(held.has(ref)),
      go: (cmd) => {
        calls.push(cmd)
        if (cmd[1] == 'push') held.add(cmd[2])
        return Promise.resolve({ ok: true, out: credentials })
      },
    })
  let pushed = () => calls.filter((c) => c[1] == 'push').map((c) => c[2])
  await ensure('app:inputs-one')
  equal(pushed(), [repo + 'app:base-one', repo + 'app:inputs-one'])
  calls = []
  await ensure('app:inputs-two')
  equal(pushed(), [repo + 'app:inputs-two'])
  let [build, ...others] = calls.filter((c) => c[1] == 'build')
  equal(others, [])
  equal(
    build[build.indexOf('--build-context') + 1],
    `base=docker-image://${repo}app:base-one`,
  )
})
