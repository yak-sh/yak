/// <reference lib="deno.ns" />
// The builder's workbench (T-34264), on the stand-in: a scripted container
// instead of a Cloudflare one, and everything else the code that runs in
// production — the platform's own tool table, the directory, the bucket, the
// meter, the serving door.
//
// What is proved here is the whole path a compile takes: the machine tools
// (@yaks/harness) run on the container as the person, a `.wasm` survives the
// trip into the app as bytes, the seconds land on the meter, the budget
// refuses in a sentence, and a runtime with no container bound says so rather
// than half-running.
//
// The container itself is not proved here and cannot be: both `wrangler dev`
// and `wrangler deploy --dry-run` build the image, which needs a container
// engine, and a box may have the Docker CLI and no daemon —
// `--containers-rollout=none` is what gets a dry run past it. So the last test
// here reads the deploy's own config instead (sandbox/wrangler.toml).
import { receive } from '@yaks/operator/operator-receive'
import { line } from '@yaks/query'
import { test } from '@yaks/testing'
import { fromChunks } from '@yaks/blob'
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import { parse } from 'smol-toml'
import { imaged } from '@yaks/cloudflare/image'
import { pinned as from } from '@yaks/cloudflare/toolchain'
import { directory, META_STORE, spaceOf } from './directory.ts'
import * as dirPart from './directory.ts'
import type { Env } from './env.ts'
import * as apps from './apps.ts'
import { owned } from '../../packages/directory/testing.ts'
import { type Ran, sandboxes } from '../../packages/sandbox/testing.ts'
import { preparedPlatform } from './testing.ts'
import { operators } from '../../packages/operator/testing-kernel.ts'
import { held, ledger } from '@yaks/identity/grants'
import { NO_BOX, seconds, spending } from '@yaks/sandbox/workbench'
import { NAP } from '@yaks/sandbox/cloudflare'
import { url } from '@yaks/platform/host'
import { BUILD_SECONDS } from '@yaks/platform/plans'
import { awake, destroyed, signed, swapped, workbench } from './sandbox.ts'
import { SENTINEL } from '@yaks/secrets'
import { routed, tallying, wrote } from '@yaks/workerd/hops'
import { HELD, named } from '@yaks/sandbox/cloudflare'
import { doomed } from '@yaks/directory/erase'
import { erase, trashSpace } from './erase.ts'
import { meta } from './speaks.ts'
import { type Ctx, TOOLS } from './tools.ts'
import { SECONDS } from '@yaks/platform/plans'
import { attachmentKey } from '@yaks/serving/space-file'
import { digest } from '@yaks/graph/sha256'
import { hostedOperatorMemory } from './testing.ts'
import { operatorModel } from '@yaks/operator/operator-in-memory'
import { hostedOperatorService } from './testing.ts'
import { CallError } from '@yaks/tools/errors'
import { connector, fresh, seed } from './probe.ts'

let operatorService = await hostedOperatorService()

let operatorMemory = await hostedOperatorMemory()

let platform = (secret: string, vars: Partial<Env> = {}) =>
  preparedPlatform(secret, { BUILDER: operators, ...vars })

let SECRET = 'a probe secret'
let BUDGET = BUILD_SECONDS, HOST = url({})
let LIFE = (BUDGET + NAP) / 3600
// A wasm module's first eight bytes, as escapes — the point of the ship path
// is that these survive it, and a raw NUL in a source file makes git call the
// whole file binary (bin/check-bytes.ts).
let WASM = '\0asm\x01\0\0\0'
let ADA = 'a0000000-0000-4000-8000-0000000000ad'

let dirOf = (env: Env) =>
  directory({ fetch: (r: Request) => dirPart.fetch(r, env) })

// A space with Ada in it and one app of hers — the app a compile ships into.
let seeded = async (vars: Partial<Env> = {}) => {
  let scenario = platform(SECRET, vars)
  let { env } = scenario
  let dir = dirOf(env)
  await dir.apply({
    entities: [
      { entity: { eid: ADA }, person: {} },
      {
        entity: { eid: '$space' },
        doc: { title: 'ada' },
        space: { slug: 'ada', store: 'ada' },
      },
      {
        entity: { eid: '$seat' },
        member: { space: '$space', person: ADA, role: 'owner' },
      },
    ],
  }, { 'x-yak-person': ADA, 'x-yak-role': 'owner' })
  let space = (await dir.space('ada'))!
  return {
    env,
    space,
    settled: scenario.settled,
    [Symbol.asyncDispose]: scenario[Symbol.asyncDispose],
  }
}

// A workbench needs its container binding and space data alone.
let bare = (answer?: (cmd: string) => Ran | void) => {
  let box = sandboxes(answer)
  let env = { WORKBENCH: box.WORKBENCH }
  let space = spaceOf({
    entity: { eid: ADA },
    space: { slug: 'ada', store: 'ada' },
  })
  return { box, env, space }
}

let ctxOf = (env: Env, spend = spending()): Ctx => ({
  env,
  dir: dirOf(env),
  person: ADA,
  spend,
})

let tool = (name: string) => {
  let t = TOOLS.find((one) => one.name == name)
  if (!t) throw new Error(`no tool ${name}`)
  return t
}

// A file of this worker's, read from disk — the Dockerfile and the pages that
// have to agree with it.
let at = (name: string) =>
  Deno.readTextFileSync(new URL(`./${name}`, import.meta.url))

// The base image's Dockerfile, read once for every test that checks it.
let baseFile = at('sandbox/base/Dockerfile')

// Every `ARG <NAME>_VERSION=` the image pins, as name → version. This is the
// one list; the tool description and the two pages that quote it are checked
// against it rather than against each other.
let VERSIONS = /^ARG (\w+)_VERSION=(\S+)$/gm

let pinned = () =>
  new Map(
    [...baseFile.matchAll(VERSIONS)]
      .map(([, name, version]) => [name, version] as const),
  )

// The whole workbench, wired: a space, an app, and a scripted container.
let bench = async (answer: (cmd: string) => Ran | void = () => {}) => {
  let box = sandboxes((cmd) => cmd.startsWith('chmod ') ? {} : answer(cmd))
  let scenario = await seeded({ WORKBENCH: box.WORKBENCH } as Partial<Env>)
  let { env } = scenario
  let ctx = ctxOf(env)
  await tool('app_new').run(ctx, {
    blank: true,
    slug: 'chess',
    title: 'Chess',
    access: 'public',
  })
  return { ...scenario, ctx, box }
}

// This case owns its workbench, including the mutable listing. Loading the
// module again makes a fresh one; the case closes it even if a check fails.
let machine = await (async () => {
  // The build leaves a .js and a .wasm in pkg/, which the globs find, and a
  // site in dist/, a page per route and its assets, which the listing walks.
  let dist = ['about/index.html', '_astro/app.js']
  let fixture = await bench((cmd) =>
    cmd.startsWith('find ')
      ? {
        stdout: cmd.includes('./dist')
          ? dist.map((f) => `0\t./dist\t${f}\n`).join('')
          : '0\t./pkg/chess.js\t\n1\t./pkg/chess_bg.wasm\t\n',
      }
      : { stdout: 'Finished `release` profile', stderr: 'warning: unused' }
  )
  fixture.box.files.set('/workspace/pkg/chess.js', 'export default init')
  fixture.box.files.set('/workspace/pkg/chess_bg.wasm', WASM)
  fixture.box.files.set('/workspace/dist/about/index.html', '<h1>About</h1>')
  fixture.box.files.set('/workspace/dist/_astro/app.js', 'boot()')
  await fixture.settled()
  return { ...fixture, dist }
})()

test('the machine tools write, run and read, and a ship copies out', async () => {
  await using fixture = machine
  let { ctx, box, env, space, dist } = fixture

  await tool('sandbox_write').run(ctx, {
    path: 'src/lib.rs',
    content: 'pub fn best_move() {}',
  })
  assertEquals(box.files.get('/workspace/src/lib.rs'), 'pub fn best_move() {}')

  let ran = await tool('sandbox_shell').run(ctx, {
    command: 'cargo build --release --target wasm32-unknown-unknown',
  })
  assertStringIncludes(ran.text, 'exited 0')
  assertStringIncludes(ran.text, 'Finished `release` profile')
  assertStringIncludes(ran.text, 'warning: unused')
  assert(box.ran.some((c) => c.startsWith('cargo build')))

  let read = await tool('sandbox_read').run(ctx, { path: 'src/lib.rs' })
  assertEquals(read.text, 'pub fn best_move() {}')

  // The artifact, shipped: both files land beside index.html under their own
  // names, and the tool says where.
  let shipped = await tool('sandbox_ship').run(ctx, {
    app: 'chess',
    paths: ['pkg/*.js', 'pkg/*.wasm'],
  })
  assertStringIncludes(shipped.text, 'shipped 2 files')
  assertStringIncludes(shipped.text, 'chess.js, chess_bg.wasm')
  // The site keeps its folders, under the folder of the app it was sent to.
  await tool('sandbox_ship').run(ctx, {
    app: 'chess',
    paths: ['dist'],
    into: 'site',
  })
  await tool('app_deploy').run(ctx, {
    app: 'chess',
    message: 'Release the chess app.',
  })

  // The release serves them — the .wasm as application/wasm, whole (files.ts
  // MIME), which is what makes the ship path a bytes path.
  let js = await apps.fetch(
    new Request('https://ada.yaks.app/chess/chess.js'),
    env,
  )
  assertEquals(js.status, 200)
  assertEquals(await js.text(), 'export default init')
  let wasm = await apps.fetch(
    new Request('https://ada.yaks.app/chess/chess_bg.wasm'),
    env,
  )
  assertEquals(wasm.headers.get('content-type'), 'application/wasm')
  assertEquals(await wasm.text(), WASM)
  let site = (path: string) =>
    apps.fetch(new Request(`https://ada.yaks.app/chess/site/${path}`), env)
  assertStringIncludes(await (await site('about/')).text(), '<h1>About</h1>')
  assertEquals(await (await site('_astro/app.js')).text(), 'boot()')

  // A new build shipped to replace the folder leaves none of the last one.
  dist.splice(0, dist.length, 'about/index.html', '_astro/app2.js')
  box.files.set('/workspace/dist/_astro/app2.js', 'boot2()')
  let staged = await tool('app_files').run(ctx, {
    app: 'chess',
    path: 'notes.txt',
    content: 'Keep working in this draft',
  })
  let reconnected: Ctx = {
    ...ctx,
    who: {
      person: ADA,
      via: 'oauth',
      agent: 'claude-ai',
      instrument: crypto.randomUUID(),
    },
  }
  let again = await tool('sandbox_ship').run(reconnected, {
    app: 'chess',
    paths: ['dist'],
    into: 'site',
    replace: true,
  })
  assertEquals(again.value, {
    draft: (staged.value as { draft: string }).draft,
  })
  assertStringIncludes(again.text, 'deleted 1 the build no longer makes')
  let listed = await tool('app_files').run(ctx, { app: 'chess', op: 'list' })
  let held = (listed.value as { files: { path: string }[] }).files
    .map((f) => f.path)
  assert(held.includes('site/_astro/app2.js'), listed.text)
  assert(!held.includes('site/_astro/app.js'), listed.text)
  assert(held.includes('chess.js'), listed.text)

  dist.splice(1)
  let trimmed = await tool('sandbox_ship').run(reconnected, {
    app: 'ada/chess',
    draft: (staged.value as { draft: string }).draft,
    paths: ['dist'],
    into: 'site',
    replace: true,
  })
  assertStringIncludes(trimmed.text, 'the draft already held as built')
  assertStringIncludes(
    trimmed.text,
    'deleted 1 the build no longer makes: site/_astro/app2.js',
  )

  // Every one of those touched the same container, under the space's own id.
  assertEquals([...box.alive], [named(space.eid, ADA)])
})

let mixedBox = sandboxes((cmd) =>
  cmd.startsWith('find ')
    ? { stdout: '0\t./dist\tindex.html\n0\t./dist\trecords.bin\n' }
    : {}
)
let mixedKernel = await fresh({ WORKBENCH: mixedBox.WORKBENCH })
let mixedOwner = await seed(mixedKernel, [{
  slug: 'shipping',
  apps: ['site'],
}])
let mixedAgent = connector(mixedKernel, mixedOwner.cookie)

test('a mixed sandbox ship serves large files as blobs and stages draft files', async () => {
  let chunk = new Uint8Array(1024 * 1024).fill(0xff)
  let tail = new Uint8Array([0xef, 0xbb, 0xbf, 0x00, 0xff])
  let size = 32 * chunk.length + tail.length
  mixedBox.files.set('/workspace/dist/index.html', '<h1>Records</h1>')
  mixedBox.streams.set('/workspace/dist/records.bin', () => ({
    size,
    stream: fromChunks((async function* () {
      for (let i = 0; i < 32; i++) yield chunk
      yield tail
    })()),
  }))
  let target = { space: 'shipping', app: 'site' }
  let result = await mixedAgent.answer('sandbox_ship', {
    ...target,
    paths: ['dist'],
    into: 'build',
  })
  let { draft, blobs: [blob] } = result.value as {
    draft: string
    blobs: { path: string; url: string; bytes: number }[]
  }
  assert(draft)
  assertEquals([blob.path, blob.bytes], ['build/records.bin', size])
  assertStringIncludes(result.text, blob.url)
  let at = new URL(blob.url)
  let found = await mixedKernel.at(at.host, at.pathname, {
    headers: { range: 'bytes=-5', cookie: mixedOwner.cookie },
  })
  assertEquals(found.status, 206)
  assertEquals(await found.bytes(), tail)
  let draftFiles = await mixedAgent.answer('app_files', {
    ...target,
    op: 'list',
    draft,
  })
  assertStringIncludes(draftFiles.text, 'build/index.html')
  assert(!draftFiles.text.includes('records.bin'))
})

test('sandbox_exec, as the directory listed it, runs its cmd and answers as sandbox_shell does', async () => {
  let { ctx, box } = await bench(() => ({
    stdout: 'Finished\n',
    stderr: 'error: no main\n',
    exitCode: 101,
  }))
  let ran = await tool('sandbox_exec').run(ctx, {
    cmd: 'cargo build',
    timeout: 30,
  })
  assertStringIncludes(ran.text, 'exited 101\nFinished\nerror: no main')
  assertEquals(box.ran, ['cargo build'])
})

let fullOutput = Array.from(
  { length: 80 },
  (_, n) => `${n}: ${'wide output '.repeat(20)}`,
).join('\n')
let fullSandbox = await bench(() => ({
  stdout: fullOutput,
  stderr: 'last error',
}))
let fullShell = await tool('sandbox_shell').run(fullSandbox.ctx, {
  command: 'print all output',
})
let fullProcess = fullShell.text.match(/^process (\S+)/)![1]
fullSandbox.box.files.set('/workspace/output.txt', fullOutput)

test('sandbox_shell preserves every output line and wide text', () => {
  assertStringIncludes(fullShell.text, fullOutput + '\nlast error')
})

test('sandbox_shell recovers the original process output without starting another command', async () => {
  let { ctx, box } = await bench(() => ({ stdout: 'saved output' }))
  let shell = tool('sandbox_shell')
  let args = { command: 'produce a file' }
  let call = crypto.randomUUID()
  let original = await shell.run({ ...ctx, call }, args)
  let found = await shell.recover!({ ...ctx, call }, args)
  assertEquals(found?.text, original.text)
  assertStringIncludes(found!.text, 'saved output')
  assertEquals(box.ran.filter((line) => line == args.command), [args.command])
})

test('sandbox_wait preserves every output line and wide text', async () => {
  let out = await tool('sandbox_wait').run(fullSandbox.ctx, {
    process: fullProcess,
  })
  assertStringIncludes(out.text, fullOutput + '\nlast error')
})

test('sandbox_read preserves the complete file text', async () => {
  let out = await tool('sandbox_read').run(fullSandbox.ctx, {
    path: 'output.txt',
  })
  assertEquals(out.text, fullOutput)
})

test('a ship that matches nothing says what to look at', async () => {
  let { ctx } = await bench((cmd) =>
    cmd.startsWith('find ') ? { stdout: '', exitCode: 1 } : {}
  )
  let said = await assertRejects(() =>
    tool('sandbox_ship').run(ctx, { app: 'chess', paths: ['pkg/*.wasm'] })
  )
  assertStringIncludes(String(said), 'nothing in the sandbox matches')
})

test('a picture a command is still writing is refused, then ships once whole', async () => {
  let { ctx, box } = await bench((cmd) =>
    cmd.startsWith('find ') ? { stdout: '0\t./crop.png\t\n' } : {}
  )
  let whole = Uint8Array.fromBase64(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  )
  let written = whole.slice(0, 50)
  box.streams.set('/workspace/crop.png', () => ({
    size: written.length,
    stream: new Blob([written]).stream(),
  }))
  let ship = () =>
    tool('sandbox_ship').run(ctx, { app: 'chess', paths: ['crop.png'] })
  let said = String(await assertRejects(ship))
  assertStringIncludes(said, 'it ends inside its IDAT chunk')
  assertStringIncludes(said, 'A sandbox command may still be writing it')
  assert(!said.includes('sandbox_ship'))
  written = whole
  assertStringIncludes((await ship()).text, 'shipped 1 file')
})

test('a path that is not one is refused before the shell sees it', async () => {
  let { ctx, box } = await bench()
  for (let path of ['pkg/../../etc/passwd', 'a; rm -rf /', '$(whoami)']) {
    await assertRejects(
      () => tool('sandbox_ship').run(ctx, { app: 'chess', paths: [path] }),
      Error,
      'a path inside the sandbox',
    )
  }
  assertEquals(box.ran, [])
})

test('an Operator attachment is written into the sandbox as its bytes', async () => {
  let { ctx, box, env, space } = await bench()
  let id = await digest(WASM)
  await env.BLOBS.put(attachmentKey(space, id), WASM)
  let service = operatorService(
    env,
    { person: ADA, space: space.eid, role: 'owner' },
    operatorModel((req) =>
      Promise.resolve({
        id: crypto.randomUUID(),
        model: req.model,
        items: [],
      })
    ),
    operatorMemory(),
  )
  env.BUILDER = service.binding
  await receive(service.store, {
    person: ADA,
    space: space.eid,
    channel: 'chat',
    files: [{
      key: attachmentKey(space, id),
      name: 'input.wasm',
      mime: 'application/wasm',
    }],
  }, 'Read this')
  let wrote = await tool('sandbox_write').run(ctx, {
    path: 'in/people.csv',
    attachment: id,
  })
  assertEquals(wrote.text, 'wrote in/people.csv')
  assertEquals(box.files.get('/workspace/in/people.csv'), WASM)
  for (
    let [args, said] of [
      [{ attachment: 'f'.repeat(64) }, 'ada keeps no attachment'],
      [{ attachment: 'ada/.operator/' + id }, 'is not an attachment id'],
      [{ attachment: id, content: 'both' }, 'one of content or attachment'],
      [{}, 'one of content or attachment'],
    ] as const
  ) {
    await assertRejects(
      () => tool('sandbox_write').run(ctx, { path: 'x', ...args }),
      CallError,
      said,
    )
  }
})

test('a read of a path that holds no file is refused, for the caller to correct', async () => {
  let { ctx } = await bench((cmd) =>
    cmd.includes('k=missing') ? { stdout: 'missing \n' } : {}
  )
  await assertRejects(
    () => tool('sandbox_read').run(ctx, { path: 'people.csv' }),
    CallError,
    'No file at /workspace/people.csv: nothing is there',
  )
})

test('a command that outlives its call is a process wait and stop reach', async () => {
  let { ctx } = await bench((cmd) =>
    cmd == 'deno task dev'
      ? { running: true, stdout: 'listening on :8000' }
      : { stdout: 'built', exitCode: 3 }
  )
  let said = (await tool('sandbox_shell').run(ctx, {
    command: 'deno task dev',
    timeout: 1,
  })).text
  assertStringIncludes(said, 'still running (pid')
  assertStringIncludes(said, 'listening on :8000')
  let id = /^process (\S+) /.exec(said)![1]
  assertStringIncludes(
    (await tool('sandbox_stop').run(ctx, { process: id })).text,
    `process ${id} exited`,
  )

  let done = /^process (\S+) /.exec(
    (await tool('sandbox_shell').run(ctx, { command: 'make' })).text,
  )![1]
  assertEquals(
    (await tool('sandbox_wait').run(ctx, { process: done })).text,
    `process ${done} exited 3\nbuilt`,
  )
  assertEquals(
    (await tool('sandbox_wait').run(ctx, { process: 'nope' })).text,
    'no such process: nope',
  )
})

test('a member who cannot write is not given the workbench', async () => {
  let box = sandboxes()
  let { env } = await seeded({ WORKBENCH: box.WORKBENCH } as Partial<Env>)
  let BOB = 'b0000000-0000-4000-8000-0000000000b0'
  await dirOf(env).apply({
    entities: [
      { entity: { eid: BOB }, person: {} },
      {
        entity: { eid: '$seat' },
        member: {
          space: (await dirOf(env).space('ada'))!.eid,
          person: BOB,
          role: 'viewer',
        },
      },
    ],
  }, { 'x-yak-person': ADA, 'x-yak-role': 'owner' })

  let ctx: Ctx = { env, dir: dirOf(env), person: BOB, spend: spending() }
  await assertRejects(
    () => tool('sandbox_shell').run(ctx, { space: 'ada', command: 'whoami' }),
    Error,
    'not a writer of ada',
  )
  assertEquals(box.ran, [])
})

test('no container bound is a sentence, not a stack trace', async () => {
  let { env } = await seeded()
  let ctx = ctxOf(env)
  await assertRejects(
    () => tool('sandbox_shell').run(ctx, { command: 'whoami' }),
    Error,
    NO_BOX,
  )
  // And nothing was counted for a container that never existed.
  assertEquals((await dirOf(env).space('ada'))!.meter?.seconds, undefined)
  assertEquals(seconds(ctx.spend!), 0)
})

test('the budget refuses in a sentence, and only after it is spent', async () => {
  let { env, space } = bare()
  let clock = 0
  let now = () => clock

  // The first call starts the clock; a call one second past the budget is the
  // one that is refused, and the container is never asked for.
  let spend = spending()
  await workbench(env, space, ADA, spend, { now })
  assertEquals(spend.since, 0)
  clock = BUDGET * 1000 + 1
  let said = await assertRejects(
    () => workbench(env, space, ADA, spend, { now }),
    Error,
    `each build gets ${BUDGET}`,
  )
  assertStringIncludes(said.message, 'Your deployed changes are still live')
  assertStringIncludes(said.message, 'continue in a new build')
})

// The sandbox's sign-in (T-34387): every command runs with a placeholder for
// a grant of the caller's in its environment, one grant for the whole
// container, which the kernel swaps in on the way to this platform alone, and
// the grant dies with the container.

// A request the container sends, as the kernel lets it out (sandbox.ts
// `swapped`): what came back, and the credential it left with, if it left.
// `git` sends it as Basic, the way a clone from `https://x:$YAKS_TOKEN@…` does.
let sent = async (
  env: Env,
  container: string,
  to: string,
  bearer: string,
  git = false,
) => {
  let out: Request | undefined
  let res = await swapped(
    env,
    container,
    new Request(to, {
      headers: {
        authorization: git
          ? `Basic ${btoa(`x:${bearer}`)}`
          : `Bearer ${bearer}`,
      },
    }),
    (r, init) => {
      out = new Request(r, init)
      return Promise.resolve(new Response('ok'))
    },
  )
  let said = out?.headers.get('authorization')?.split(' ')[1]
  return {
    status: res.status,
    bearer: said && (git ? atob(said).slice('x:'.length) : said),
  }
}

test('every command is signed in as the caller, with one grant', async () => {
  let { box, env, space } = await bench(() => ({ stdout: 'ok' }))
  // No `spend` on the Ctx, so each of these is its own build as far as the
  // tools are concerned: what makes the two say one grant is the ledger row
  // the container wears, not a memory inside one call.
  let lone: Ctx = { env, dir: dirOf(env), person: ADA }
  await tool('sandbox_shell').run(lone, { command: 'rustc --version' })
  await tool('sandbox_shell').run(lone, { command: 'cargo build' })

  let invocations = box.env.filter((_, i) =>
    ['rustc --version', 'cargo build'].includes(box.ran[i])
  )
  let [first, second] = invocations
  assertEquals(first.YAKS_HOST, HOST)
  assert(first.YAKS_TOKEN?.startsWith(SENTINEL), 'a placeholder, not a token')
  assertEquals(second.YAKS_TOKEN, first.YAKS_TOKEN)
  // A writeFile is not a command, and asks for no grant.
  assertEquals(invocations.length, 2)

  // And on its way here it opens the door as Ada, narrowed to her space, for
  // about as long as the container can live.
  let book = ledger(env.OAUTH_KV, dirOf(env))!
  assertEquals((await book.ids(ADA)).length, 1)
  let { bearer } = await sent(
    env,
    named(space.eid, ADA),
    `${HOST}/mcp`,
    first.YAKS_TOKEN,
  )
  let grant = await held(bearer!, SECRET, book)
  assertEquals(grant?.person, ADA)
  assertEquals(grant?.space, 'ada')
  assertEquals(grant?.spaceEid, space.eid)
  let hours = (grant!.exp - Math.floor(Date.now() / 1000)) / 3600
  assert(Math.abs(hours - LIFE) < 0.01, `${hours} hours is about ${LIFE}`)
})

// Bug 860dea81: a command whose container wore no live grant minted one, and
// that write was counted as one that could move a seat, so the call's answer
// read the caller's seat and the space's apps again after the command.
test('minting a container grant moves no route, so the answer keeps its seat', async () => {
  let { env, space } = await bench(() => ({ stdout: 'ok' }))
  let container = named(space.eid, ADA)
  await tallying(new Map(), async () => {
    let seat = routed(META_STORE), writes = wrote(META_STORE)!
    let said = await signed(env, container, space, ADA)
    assert(said.YAKS_TOKEN?.startsWith(SENTINEL), 'a grant was worn')
    assert(wrote(META_STORE)! > writes, 'its row was written')
    assertEquals(routed(META_STORE), seat)
  })
})

test('destroying the container revokes what it was wearing', async () => {
  let { box, env, space } = await bench(() => ({ stdout: 'ok' }))
  let lone: Ctx = { env, dir: dirOf(env), person: ADA }
  let mine = named(space.eid, ADA)
  await tool('sandbox_shell').run(lone, { command: 'ls' })
  let placeholder = box.env.at(-1)!.YAKS_TOKEN
  let token = (await sent(env, mine, `${HOST}/mcp`, placeholder)).bearer!
  let book = ledger(env.OAUTH_KV, dirOf(env))!
  assert(await held(token, SECRET, book), 'live while the container is')

  // Destroy is the door a space being erased (erase.ts) comes through, and
  // it need not be holding the grant to end it.
  assertEquals(await destroyed(env, space, ADA), true)
  assertEquals(await held(token, SECRET, book), null)
  assertEquals((await sent(env, mine, `${HOST}/mcp`, placeholder)).status, 403)

  // The next wake mints a fresh one rather than saying the dead one again.
  await tool('sandbox_shell').run(lone, { command: 'ls' })
  let next = (await sent(env, mine, `${HOST}/mcp`, box.env.at(-1)!.YAKS_TOKEN))
    .bearer!
  assert(next != token, 'a new grant for a new container')
  assert(await held(next, SECRET, book))
})

// The deploy's own half, which no test on this box can run: `wrangler deploy`
// builds the container image and needs an engine to do it, and this machine
// has the Docker CLI and no daemon. A dry-run here gets as far as bundling the
// Worker and then refuses at the CLI — so what is held instead is the config,
// and above all the one thing that rots silently: the image tag and the SDK
// version are two halves of one release, and the SDK warns at startup rather
// than failing when they disagree.
test('the deploy names the container, and the image is the SDK version', () => {
  let conf = parse(at('sandbox/wrangler.toml')) as {
    containers: {
      class_name: string
      image: string
      image_build_context: string
      instance_type: string
    }[]
    durable_objects: {
      bindings: { name: string; class_name: string; script_name?: string }[]
    }
    migrations: { tag: string; new_sqlite_classes?: string[] }[]
    name: string
  }

  assertEquals(conf.containers.map((c) => c.class_name), [
    'Workbench',
    'Coder',
  ])
  let [box] = conf.containers
  assert(box.image.startsWith('registry.cloudflare.com/'))
  // rustc on a sixteenth of a core would spend the whole budget on one crate,
  // and the image does not fit in `lite`'s disk.
  assertEquals(box.instance_type, 'standard-2')

  // The migration that creates each, and the kernel's binding it is reached
  // through.
  let kernel = parse(at('wrangler.toml')) as typeof conf
  for (let name of ['Workbench', 'Coder']) {
    assert(
      conf.migrations.some((m) => m.new_sqlite_classes?.includes(name)),
      `a migration declares the ${name} object`,
    )
    assert(
      kernel.durable_objects.bindings.some((b) =>
        b.name == name.toUpperCase() && b.class_name == name &&
        b.script_name == conf.name
      ),
      `${name.toUpperCase()} is bound to yak-sandbox's ${name} class`,
    )
  }

  let pinned = JSON.parse(at('package.json')) as {
    dependencies: Record<string, string>
  }
  let tag = /^FROM docker\.io\/cloudflare\/sandbox:(\S+)$/m.exec(baseFile)
  assert(tag, 'the base is FROM the sandbox image')
  assertEquals(tag[1], pinned.dependencies['@cloudflare/sandbox'])
  assert(
    at('sandbox/coder/Dockerfile').includes(
      `FROM docker.io/cloudflare/sandbox:${tag[1]} AS server`,
    ),
    'the coder image carries the same control server',
  )
  // Pinned and checksummed like everything else it downloads.
  assert(/^ARG DENO_VERSION=\d+\.\d+\.\d+$/m.test(baseFile), 'deno is pinned')
  assert(/^ARG DENO_SHA256=[0-9a-f]{64}$/m.test(baseFile), 'and checksummed')
})

// The image builds FROM the toolchain base (base.ts, T-38057), and the tag it
// names is the base Dockerfile's own hash: edit the base and this names the
// FROM line to write.
let baseImage = from(at('sandbox/wrangler.toml'))!

// The base's pin is checked above; its image door controls Docker operations.
test('a deploy builds and pushes the base only when it is missing', async () => {
  let image = baseImage
  let calls = async (held: string[], dry = false) => {
    let ran: string[] = []
    await imaged({
      ref: image,
      context: new URL('./sandbox/base', import.meta.url).pathname,
      pull: true,
      wrangler: ['wrangler'],
      dry,
      has: (ref) => Promise.resolve(held.includes(ref)),
      go: (cmd) => {
        ran.push(cmd.slice(0, 2).join(' '))
        let account = image.split('/')[1]
        let creds = { username: 'v1', password: 'p', account_id: account }
        return Promise.resolve({ ok: true, out: JSON.stringify(creds) })
      },
    })
    return ran.filter((l) => !/^(wrangler|docker login)/.test(l))
  }
  assertEquals(await calls([image]), [])
  assertEquals(await calls([]), ['docker build', 'docker push'])
  assertEquals(await calls([], true), ['docker build'])
})

// The image is not Rust-specific (T-34516). What holds that is this list plus
// the rule under it: nothing is fetched into the image without a sha256 to
// check it against, because a floating toolchain is a build that worked
// yesterday and there is nobody here to debug it.
test('a toolchain apiece, pinned, and every download checksummed', () => {
  let file = baseFile
  let versions = pinned()
  for (
    let want of [
      'RUST',
      'PYTHON',
      'GO',
      'ZIG',
      'DENO',
      'WASM_BINDGEN',
      'BINARYEN',
    ]
  ) {
    assert(versions.has(want), `${want} is pinned`)
  }
  for (let [, sha] of file.matchAll(/^ARG \w+_SHA256=(\S+)$/gm)) {
    assert(/^[0-9a-f]{64}$/.test(sha), `${sha} is a sha256`)
  }

  // One `sha256sum -c` per downloaded file. rustup is the exception and is
  // written as a `curl | sh` for exactly that reason: it verifies its own
  // manifests and there is no file on disk to hash.
  let got = [...file.matchAll(/curl -fsSL -o /g)].length
  let checked = [...file.matchAll(/\| sha256sum -c -/g)].length
  assertEquals(got, checked, 'every download is hashed before it is used')
  assert(got >= 6, `${got} downloads, one per pinned artifact`)

  // Zig is also the C and C++ path to wasm — the smallest that can be, at 396
  // MB unpacked against wasi-sdk 34's 635 MB and Emscripten 6.0.9's 1.5 GB —
  // so no second clang is carried for it.
  assertStringIncludes(file, 'wasm32-freestanding')
})

test('sandbox_shell names what is in the image, and where the rest comes from', () => {
  let said = tool('sandbox_shell').description
  for (let [name, version] of pinned()) {
    assert(said.includes(version), `${name} ${version} is named`)
  }
  for (
    let want of ['Rust', 'Python', 'pip', 'Go', 'Zig', 'zig cc', 'Deno', 'Node']
  ) {
    assertStringIncludes(said, want)
  }
  // And the other half of the promise: the image is a floor, not a ceiling,
  // and nothing a command adds outlives the container.
  assertStringIncludes(said, 'apt-get install')
})

// The guide's page and the limits page, read once, as read rather than as
// wrapped: the formatter may break a line anywhere.
let [guide, tech] = [
  '../../plugins/yaks-app/public/docs/sandbox.md',
  '../../plugins/yaks-app/public/docs/technical.md',
]
  .map((page) => at(page).replace(/\s+/g, ' '))

test('the guide and the limits page say the same image', () => {
  for (let [name, version] of pinned()) {
    assert(guide.includes(version), `sandbox.md names ${name} ${version}`)
    assert(tech.includes(version), `technical.md names ${name} ${version}`)
  }
  for (let page of [guide, tech]) {
    assertStringIncludes(page, 'apt')
    assertStringIncludes(page, 'one minute of inactivity')
  }
})

// This connector case owns a seeded platform, separate from the two-space case.
let loneConnector = await (async () => {
  let box = sandboxes(() => ({ stdout: 'ok' }))
  let seed = await seeded({ WORKBENCH: box.WORKBENCH } as Partial<Env>)
  return { ...seed, box }
})()

test('a lone connector call pays for itself and leaves the container', async () => {
  await using fixture = loneConnector
  let { env, space, box } = fixture
  // No `spend` on the Ctx: this is somebody's own agent over the connector,
  // not a build we are running.
  let ctx: Ctx = { env, dir: dirOf(env), person: ADA }
  await tool('sandbox_shell').run(ctx, { command: 'ls' })

  // It is counted — a second at least, since the call rounds up — and the
  // container is still there for the next call.
  assert(((await dirOf(env).space('ada'))!.meter?.seconds ?? 0) >= 1)
  assertEquals([...box.alive], [named(space.eid, ADA)])
})

// D-131886: a free space holds one sandbox awake at a time, whoever wakes
// it, and each space counts its own.
//
// Ada's two spaces, with Bob a member of both, seeded as the file loads so
// the case times only the holds it checks. It is the case's own: the case
// deletes a space for good and closes the platform as it ends.
let BOB = 'b0000000-0000-4000-8000-00000000000b'
let twoSpaces = await (async () => {
  let box = sandboxes()
  let seed = await seeded({ WORKBENCH: box.WORKBENCH } as Partial<Env>)
  let dir = dirOf(seed.env)
  await owned({ dir, person: ADA }, 'ada2', 'Two')
  let other = (await dir.space('ada2'))!
  await dir.apply({
    entities: [
      { entity: { eid: ADA }, email: { address: 'ada@bot.yak.sh' } },
      {
        entity: { eid: BOB },
        person: {},
        email: { address: 'bob@bot.yak.sh' },
      },
      ...[seed.space, other].map((s) => ({
        entity: { eid: `$bob-${s.slug}` },
        member: { space: s.eid, person: BOB, role: 'owner' },
      })),
    ],
  }, { 'x-yak-person': ADA, 'x-yak-role': 'owner' })
  // What the seeding left running ends here, not inside the next case.
  await seed.settled()
  return { ...seed, box, other }
})()

test('a free space holds one sandbox awake, and each space counts its own', async () => {
  await using fixture = twoSpaces
  let { env, box, space, other } = fixture
  let ada = ctxOf(env)
  let bob: Ctx = { ...ctxOf(env), person: BOB }
  await tool('sandbox_shell').run(ada, { space: 'ada', command: 'ls' })
  let no = await assertRejects(
    () => tool('sandbox_exec').run(bob, { space: 'ada', cmd: 'ls' }),
    Error,
    'ada has 1 sandbox awake for other members',
  )
  assertEquals((no as { code?: string }).code, 'limit')
  assertStringIncludes(no.message, 'free plan, the space can have 1 awake')
  assertStringIncludes(no.message, 'still use your apps and edit their files')
  assertStringIncludes(no.message, 'Try again after')
  assertStringIncludes(
    no.message,
    'the Plus plan in Settings',
  )
  await tool('sandbox_shell').run(bob, { space: 'ada2', command: 'ls' })
  // On the Plus plan, two; and once a place has lapsed, another wakes.
  let now = Date.now()
  await awake(env, { ...space, tier: 'plus' }, BOB, now)
  await awake(env, space, ADA, now + (HELD + 1) * 1000)
  await awake(env, other, BOB, now)

  // Erasing the space gives back every place in it at once, Ada's included,
  // and takes every member's container with it.
  let who = { person: ADA, role: 'owner' } as const
  await trashSpace(env, ada.dir, space, who)
  let trashed = await ada.dir.at(space.eid)
  assert(trashed?.trashed)
  await erase(env, ada.dir, await doomed(ada.dir, trashed), who)
  assertEquals(await ada.dir.space('ada'), null)
  assert(![...box.alive].some((n) => n.includes(space.eid)))
  assertEquals(await meta(env).query(line`.lent.within=${space.eid}`), [])
})

test("the month of sandbox time is the space's, and it refuses", async () => {
  let { env, space, ctx } = await bench()
  await dirPart.stamp(env, {
    entities: [{
      entity: { eid: space.eid },
      meter: {
        month: new Date().toISOString().slice(0, 7),
        seconds: SECONDS.free,
      },
    }],
  })
  let no = await assertRejects(
    () =>
      tool('sandbox_exec').run({ ...ctx, spend: undefined }, {
        cmd: 'ls',
      }),
    Error,
    'compute seconds per month',
  )
  assertStringIncludes(no.message, 'resets on the 1st')
  assertStringIncludes(no.message, 'deploy plain HTML, CSS and JavaScript')
  assertStringIncludes(no.message, 'the Plus plan in Settings')
})
