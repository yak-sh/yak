// The registry check and Docker login share credentials, but neither depends
// on the other. A deploy overlaps their I/O and settles both before proceeding
// or failing so the wrapper never exits while its Docker child is running.
import { equal, ok, test, throws, tick } from '@yaks/testing'
import { based, tag } from './toolchain.ts'

let credentials = JSON.stringify({
  username: 'v1',
  password: 'p',
  account_id: '0f9613dfd3f0451df0bd0f12a1372ea3',
})
let root = await Deno.makeTempDir()
let ref = 'registry.cloudflare.com/0f9613dfd3f0451df0bd0f12a1372ea3/box:' +
  tag('FROM scratch')
await Deno.mkdir(`${root}/base`)
await Deno.writeTextFile(`${root}/base/Dockerfile`, 'FROM scratch')
await Deno.writeTextFile(`${root}/wrangler.toml`, `image = "${ref}"\n`)
let pending = <T>() => {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  let promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

test('sandbox base overlaps registry HEAD with Docker login', async () => {
  let login = pending<{ ok: boolean; out: string }>()
  let started = pending<void>()
  let checked = pending<void>()
  let calls: string[][] = []
  let deploy = based({
    root,
    wrangler: ['wrangler'],
    go: (cmd, input) => {
      calls.push(cmd)
      if (cmd[0] == 'wrangler') {
        return Promise.resolve({ ok: true, out: credentials })
      }
      equal(cmd.slice(0, 2), ['docker', 'login'])
      equal(input, 'p')
      started.resolve()
      return login.promise
    },
    has: (_ref, password) => {
      equal(password, 'p')
      checked.resolve()
      return Promise.resolve(true)
    },
  })
  let settled = false
  deploy.finally(() => settled = true)
  await started.promise
  await tick()
  // Under the serial implementation HEAD cannot start until this login ends.
  let concurrent = await Promise.race([
    checked.promise.then(() => true),
    tick().then(() => false),
  ])
  login.resolve({ ok: true, out: '' })
  let image = await deploy
  ok(concurrent, 'HEAD starts while login remains in flight')
  ok(settled)
  equal(calls.map((cmd) => cmd.slice(0, 2).join(' ')), [
    'wrangler containers',
    'docker login',
  ])
  equal(
    image,
    ref,
  )
})

test('sandbox base waits for Docker login when registry HEAD fails', async () => {
  let login = pending<{ ok: boolean; out: string }>()
  let started = pending<void>()
  let checked = pending<void>()
  let done = false
  let failure = based({
    root,
    wrangler: ['wrangler'],
    go: (cmd) => {
      if (cmd[0] == 'wrangler') {
        return Promise.resolve({ ok: true, out: credentials })
      }
      started.resolve()
      return login.promise
    },
    has: () => {
      checked.resolve()
      return Promise.reject(new Error('registry 403'))
    },
  }).then(() => {
    done = true
  }, (error) => {
    done = true
    throw error
  })
  // Attach the rejection check before yielding, so it owns the failure.
  let checkedFailure = throws(() => failure, 'registry 403')
  await started.promise
  await tick()
  equal(done, false)
  login.resolve({ ok: true, out: '' })
  await checked.promise
  await checkedFailure
})

test('a pin its Dockerfile does not hash to is refused', async () => {
  let stale = await Deno.makeTempDir()
  await Deno.mkdir(`${stale}/base`)
  await Deno.writeTextFile(`${stale}/base/Dockerfile`, 'FROM changed')
  await Deno.writeTextFile(`${stale}/wrangler.toml`, `image = "${ref}"\n`)
  await throws(() => based({ root: stale, wrangler: ['wrangler'] }), 'names')
  await Deno.remove(stale, { recursive: true })
  await Deno.remove(root, { recursive: true })
})
