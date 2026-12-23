// Deploy hooks prove changed-bundle activation and reporting without account
// credentials, paid resources, or waiting for deployment propagation.
import { clock, equal, ok, test, throws } from '@yaks/testing'
import { deploy, fingerprint, type Hooks } from './confirm.ts'

class Failed extends Error {}

let fixture = (step = 15_000) => {
  let calls: string[] = []
  let time = clock()
  // What the hooks read is what is deployed, and from which commit: this
  // build's is `mine`, and a newer commit's build deploys through `another`.
  let live = { hash: 'old', ahead: false }
  let another = (hash: string, ahead = true) => live = { hash, ahead }
  let hooks: Hooks = {
    current: () => Promise.resolve(live),
    seen: () =>
      Promise.resolve({
        head: 'mine',
        live: [{ sha: 'live', ahead: live.ahead }],
      }),
    deploy: (hash) => {
      calls.push('deploy')
      another(hash, false)
      return Promise.resolve()
    },
    canary: () => Promise.resolve(false),
    failed: (error) => error instanceof Failed,
    report: () => Promise.resolve(void calls.push('report')),
    note: () => {},
    now: time.now,
    wait: () => time.advance(step),
  }
  return { hooks, calls, another }
}
test('unchanged bundle does not deploy; changed bundle requires a canary', async () => {
  let { hooks, calls } = fixture()
  equal(await deploy('old', hooks), false)
  equal(calls, [])
  hooks.canary = () => Promise.resolve(true)
  equal(await deploy('new', hooks), true)
  equal(calls, ['deploy'])
})
test('a missing or unavailable canary is reported after ten minutes, never rolled back', async () => {
  for (
    let probe of [
      () => Promise.resolve(false),
      () => Promise.reject(Error('tracker unavailable')),
    ]
  ) {
    let { hooks, calls } = fixture()
    hooks.canary = probe
    await throws(() => deploy('new', hooks))
    equal(calls, ['deploy', 'report'])
    equal(hooks.now(), 600_000)
  }
})
test('a failed canary is reported at once', async () => {
  let { hooks, calls } = fixture()
  hooks.canary = () => Promise.reject(new Failed('tracker canary failed'))
  await throws(() => deploy('new', hooks))
  equal(calls, ['deploy', 'report'])
  equal(hooks.now(), 0)
})
test('deployment waits for object convergence beyond one minute', async () => {
  let { hooks, calls } = fixture()
  hooks.canary = () => Promise.resolve(hooks.now() >= 360_000)
  equal(await deploy('new', hooks), true)
  equal(hooks.now(), 360_000)
  equal(calls, ['deploy'])
})
test('a build superseded by a newer deployment reports nothing', async () => {
  // A newer commit's build can deploy the same bundle again after an older
  // one replaced it, so the hash alone cannot tell.
  for (let bundle of ['newer', 'new']) {
    let { hooks, calls, another } = fixture()
    let wait = hooks.wait
    hooks.wait = () => (another(bundle), wait())
    equal(await deploy('new', hooks), false)
    equal(calls, ['deploy'])
  }
})
test('a build deploys unless a newer commit is already live', async () => {
  for (let ahead of [false, true]) {
    let { hooks, calls, another } = fixture()
    another('newer', ahead)
    hooks.canary = () => Promise.resolve(true)
    await deploy('new', hooks)
    equal(calls, ahead ? [] : ['deploy'])
  }
})

test('a deployment is its bundle and its configuration together', async () => {
  let bytes = (s: string) => new TextEncoder().encode(s)
  let code = bytes('bundle')
  let base = await fingerprint(code, bytes('MAIL_VIA = "binding"'))
  ok(base != await fingerprint(code, bytes('MAIL_VIA = "resend"')))
  ok(base != await fingerprint(bytes('bundleMAIL_VIA'), bytes(' = "binding"')))
  equal(base, await fingerprint(code, bytes('MAIL_VIA = "binding"')))
})
