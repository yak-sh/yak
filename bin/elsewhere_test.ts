// A run elsewhere starts from this checkout exactly as it stands, on a machine
// that fetches what it lacks; and anything short of a started run leaves the
// caller to run it here.
import { equal, ok, test, throws } from '@yaks/testing'
import { localConnector } from '@yaks/machine/connectors'
import { NEED, roomOf } from '@yaks/machine/room'
import {
  admit,
  elsewhere,
  type Git,
  git,
  machine,
  prepare,
  readAgain,
  scoped,
  stage,
  work,
} from './elsewhere.ts'

let root = await Deno.makeTempDir()
let at = (dir: string): Git => (args, env) => git(['-C', dir, ...args], env)
let say = (dir: string, ...args: string[]) =>
  at(dir)(args).then((b) => new TextDecoder().decode(b).trim())
let put = (path: string, data: string | Uint8Array) =>
  typeof data == 'string'
    ? Deno.writeTextFile(path, data)
    : Deno.writeFile(path, data)

// Origin, the machine's bare clone of it, and a checkout of it with work of
// every kind on a commit the machine's clone has not fetched.
let origin = `${root}/origin`, home = `${root}/home`, local = `${root}/local`
await git(['init', '-q', '-b', 'main', origin])
await Deno.mkdir(`${origin}/bin`)
await put(`${origin}/bin/workspace-dependencies`, '#!/bin/sh\necho installed\n')
await Deno.chmod(`${origin}/bin/workspace-dependencies`, 0o755)
await put(`${origin}/kept.txt`, 'one\n')
await put(`${origin}/gone.txt`, 'gone\n')
await say(origin, 'add', '-A')
await say(origin, 'commit', '-qm', 'first')
await Deno.mkdir(`${home}/runs`, { recursive: true })
await git(['clone', '-q', '--bare', origin, `${home}/repo.git`])
await say(
  `${home}/repo.git`,
  'config',
  'remote.origin.fetch',
  '+refs/heads/*:refs/heads/*',
)
await put(`${origin}/later.txt`, 'later\n')
await say(origin, 'add', '-A')
await say(origin, 'commit', '-qm', 'later')
await git(['clone', '-q', origin, local])
let from = await say(local, 'rev-parse', 'HEAD')
await say(local, 'switch', '-qc', 'topic')
await put(`${local}/committed.txt`, 'committed\n')
await say(local, 'add', '-A')
await say(local, 'commit', '-qm', 'topic')
await put(`${local}/staged.txt`, 'staged\n')
await say(local, 'add', 'staged.txt')
await put(`${local}/kept.txt`, 'one\ntwo\n')
await Deno.remove(`${local}/gone.txt`)
let binary = Uint8Array.of(0, 159, 146, 150, 255, 10)
await put(`${local}/untracked.bin`, binary)
let status = await say(local, 'status', '--porcelain')

// The machine: bash with the temporary home as its HOME.
let machineHere = await localConnector(async (command, args, input) => {
  let child = new Deno.Command(command, {
    args,
    env: { HOME: home, DENO_DIR: `${home}/downloads` },
    stdin: 'piped',
    stdout: 'piped',
    stderr: 'piped',
  }).spawn()
  let writer = child.stdin.getWriter()
  await writer.write(new TextEncoder().encode(input))
  await writer.close()
  let { success, stdout, stderr } = await child.output()
  let text = (b: Uint8Array) => new TextDecoder().decode(b)
  if (!success) throw new Error(text(stderr))
  return text(stdout)
}).connect('local://')

let diff = await work(from, at(local))
let run = (await machineHere.execute(prepare('r1', from, diff))).trim()
let tree = `${run}/tree`
let read = (name: string) => Deno.readTextFile(`${tree}/${name}`)

test('a run there starts from the checkout as it stands, fetching the commit it builds on', async () => {
  equal(run, `${home}/runs/r1`)
  equal(await say(tree, 'rev-parse', 'HEAD'), from)
  equal(
    await Promise.all(['committed.txt', 'staged.txt', 'kept.txt'].map(read)),
    ['committed\n', 'staged\n', 'one\ntwo\n'],
  )
  equal(await Deno.readFile(`${tree}/untracked.bin`), binary)
  await throws(() => Deno.stat(`${tree}/gone.txt`))
  equal(await Deno.readTextFile(`${run}/dependencies.log`), 'installed\n')
  equal(await Deno.readLink(`${run}/deno/npm`), `${home}/downloads/npm`)
})

test('making the run there leaves the checkout and its index as they were', async () => {
  equal(await say(local, 'status', '--porcelain'), status)
})

test('a commit the machine cannot fetch refuses the run', async () => {
  let missing = 'f'.repeat(40)
  await throws(() => machineHere.execute(prepare('r2', missing, diff)))
})

test('a scoped run reuses its checkout with a fresh patch and no leftover files', async () => {
  let first = await machineHere.execute(stage('scoped-1', diff))
  let warm = (await machineHere.execute(scoped('scoped-1', from, 'pwd'))).trim()
  equal(warm, `${home}/scoped-run/tree`)
  equal(await Deno.readTextFile(warm + '/kept.txt'), 'one\ntwo\n')
  equal(await Deno.readTextFile(first + '/dependencies.log'), 'installed\n')
  await put(warm + '/leftover.txt', 'scratch')
  await put(`${home}/scoped-run/deno/compiled`, 'warm cache')
  let runtime = `${warm}/.cache/deno-test-no-lazy-source-positions-gc-stack-60`
  await Deno.mkdir(runtime, { recursive: true })
  await put(`${runtime}/v8_code_cache_v2`, 'runtime cache')
  await put(`${warm}/.cache/leftover.txt`, 'unrelated cache')

  await machineHere.execute(stage('scoped-2', new Uint8Array()))
  let reused = (await machineHere.execute(scoped('scoped-2', from, 'pwd')))
    .trim()
  equal(reused, warm)
  equal(await Deno.readTextFile(reused + '/kept.txt'), 'one\n')
  equal(
    await Deno.readTextFile(`${home}/scoped-run/deno/compiled`),
    'warm cache',
  )
  equal(await Deno.readTextFile(`${runtime}/v8_code_cache_v2`), 'runtime cache')
  await throws(() => Deno.stat(reused + '/leftover.txt'))
  await throws(() => Deno.stat(reused + '/.cache/leftover.txt'))
  await throws(() => Deno.stat(reused + '/untracked.bin'))
})

test('a scoped run with the shared checkout in use starts in its own tree', async () => {
  let dir = await machineHere.execute(stage('scoped-elsewhere', diff))
  let tree = await machineHere.execute(
    'mkdir -p "$HOME/scoped-run"\nexec 7>"$HOME/scoped-run/lock"\nflock 7\n' +
      scoped('scoped-elsewhere', from, 'printf "%s\\n" "$PWD" "$DENO_DIR"'),
  )
  let [path, cache] = tree.trim().split('\n')
  equal(path, dir + '/tree')
  equal(cache, dir + '/deno')
  equal(await Deno.readTextFile(path + '/kept.txt'), 'one\ntwo\n')
})

let config = (named?: string): Git => (args) =>
  args[0] == 'config' && named != undefined
    ? Promise.resolve(new TextEncoder().encode(named + '\n'))
    : Promise.reject(new Error('no such key'))

test('YAK_MACHINE names the machine, even as here, before the clone does', async () => {
  let env = (value?: string) => () => value
  equal(await machine(config('ssh://a'), env()), 'ssh://a')
  equal(await machine(config('ssh://a'), env('ssh://b')), 'ssh://b')
  equal(await machine(config('ssh://a'), env('')), undefined)
  equal(await machine(config(), env()), undefined)
})

let withRoom =
  (runs: number): NonNullable<Parameters<typeof admit>[2]> =>
  async (transport) =>
    roomOf(
      await transport.execute(
        `printf '%s\\n' 'MemAvailable: 99999999 kB' 'some avg10=0.00' 'SliceMemory: ${
          Math.floor(runs * NEED.memory)
        }'`,
      ),
    )

test('a runner waits when the slice is short of room even if the host is free', async () => {
  equal(await admit(machineHere, 'slice', withRoom(0.75)), false)
  equal(await admit(machineHere, 'slice', withRoom(1.25)), true)
  await Deno.remove(`${home}/runs/slice/reserved`)
})

test('concurrent runs reserve their startup room and abandoned claims expire', async () => {
  let ids = ['start-1', 'start-2', 'start-3']
  let results = await Promise.all(
    ids.map((id) => admit(machineHere, id, withRoom(2.25))),
  )
  equal(results.filter(Boolean).length, 2)
  equal(await admit(machineHere, 'later', withRoom(2.25)), false)
  let expired = new Date(Date.now() - NEED.settle - 5_000)
  await Promise.all(
    ids.filter((_, i) => results[i]).map((id) =>
      Deno.utime(`${home}/runs/${id}/reserved`, expired, expired)
    ),
  )
  equal(await admit(machineHere, 'later', withRoom(2.25)), true)
})

test('a remote run receipt can be read after a dropped connection', async () => {
  let attempts = 0
  let paused: number[] = []
  let value = await readAgain(() => {
    if (++attempts < 3) return Promise.reject(new Error('connection lost'))
    return Promise.resolve('receipt')
  }, (ms) => Promise.resolve(void paused.push(ms)))
  equal([value, attempts, paused], ['receipt', 3, [250, 500]])
})

// Anything short of a started run is said once, and leaves the run here. The
// machine has room, whatever this one has.
let roomy = {
  execute: (script: string) =>
    script.includes("printf 'Reserved: ")
      ? Promise.resolve(
        'MemAvailable: 99999999 kB\nsome avg10=0.00\nReserved: 0\n',
      )
      : machineHere.execute(script),
}
let fallback = async (connect: () => Promise<typeof roomy>) => {
  let said: string[] = []
  let code = await elsewhere(['true'], {
    // The topic's own commit, which origin never had.
    from: () => say(local, 'rev-parse', 'HEAD'),
    named: () => Promise.resolve('local://'),
    run: at(local),
    connect,
    say: (line) => said.push(line),
  })
  return { code, said }
}

test('a machine that cannot be reached, or cannot take the work, leaves the run here', async () => {
  for (
    let connect of [
      () => Promise.reject(new Error('unreachable')),
      () => Promise.resolve(roomy),
    ]
  ) {
    let { code, said } = await fallback(connect)
    equal(code, undefined)
    equal(said.length, 1)
    ok(said[0].endsWith('running here'), said[0])
  }
})

test('a run whose command comes to nothing makes the machine ready and runs none', async () => {
  let scripts: string[] = []
  let code = await elsewhere(Promise.resolve(undefined), {
    from: () => say(local, 'rev-parse', 'HEAD~1'),
    diff: () => Promise.resolve(new Uint8Array()),
    named: () => Promise.resolve('local://'),
    connect: () =>
      Promise.resolve({
        execute: (script: string) => {
          scripts.push(script)
          return roomy.execute(script)
        },
      }),
    whole: false,
  })
  equal(code, undefined)
  // Room claimed, the change staged, and both cleared.
  equal(scripts.length, 3)
  ok(scripts[2].includes('rm -rf'))
})

// A scoped run that finds no room there runs here at once: the gate does not
// wait on a shared machine for work it can do here.
test('a scoped run with no room there runs here at once, without waiting', async () => {
  let paused: number[] = []
  let full = {
    execute: (script: string) =>
      script.includes("printf 'Reserved: ")
        ? Promise.resolve('MemAvailable: 0 kB\nsome avg10=0.00\nReserved: 0\n')
        : machineHere.execute(script),
  }
  let said: string[] = []
  let code = await elsewhere(['true'], {
    from: () => say(local, 'rev-parse', 'HEAD'),
    named: () => Promise.resolve('local://'),
    run: at(local),
    connect: () => Promise.resolve(full),
    whole: false,
    say: (line) => said.push(line),
    pause: (ms) => {
      paused.push(ms)
      if (paused.length > 3) throw new Error('kept waiting')
      return Promise.resolve()
    },
  })
  equal(code, undefined)
  equal(paused, [])
  equal(said.length, 1)
  ok(said[0].endsWith('running here'), said[0])
})
