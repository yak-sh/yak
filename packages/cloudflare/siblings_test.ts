// The Workers deployed with the main one: their order, and which upload.
import { test } from '@yaks/testing'
import type { CommandOutput } from '@yaks/process/command'
import { assert, assertEquals, assertRejects } from '@std/assert'
import { Buffer } from 'node:buffer'
import { dirname, join, relative } from 'node:path'
import { parse } from 'smol-toml'
import type { Reads, Version } from './deployed.ts'
import type { Hosts } from './door.ts'
import type { imaged } from './image.ts'
import {
  hostStep,
  mainStep,
  prepareSibling,
  runWrangler,
  siblingImages,
  siblings,
  uploadSibling,
} from './siblings.ts'
import { UPDATE_MODE } from './steps.ts'
import { images, served, siblingMessage } from './upload.ts'

let QUERY = 'query/wrangler.toml'
let FRONT = 'front/wrangler.toml'
let SITE = 'site/wrangler.toml'
let hosts: Hosts = {
  owners: () => ({}),
  bind: () => false,
  kinds: () => [],
  entry: () => '',
  config: () => ({ name: '', services: [] }),
}
let at = (root: string) => ({
  root,
  image: 'app',
  siblings: [
    'outbound/wrangler.toml',
    'esbuild/wrangler.toml',
    SITE,
    QUERY,
    FRONT,
  ],
  after: [QUERY, FRONT],
  refreshed: [FRONT],
  bundled: [QUERY, SITE],
  bundle: () => Promise.reject(Error('no Worker here bundles itself')),
  hosts,
  assets: {
    dir: 'public',
    under: '_app',
    first: /\.css$/,
    modules: /\.js$/,
    key: (path: string) => path,
    bucket: 'BLOBS',
  },
})
let door = at('/')

test('wrangler: a deploy of the kernel also deploys its siblings', () => {
  for (
    let argv of [
      ['deploy', '--message', 'm'],
      ['deploy', '--env', 'staging'],
      ['--env', 'staging', 'deploy', '--containers-rollout=none'],
      ['deploy', '--containers-rollout', 'immediate', '--message', 'm'],
    ]
  ) {
    assertEquals(
      siblings(door, argv),
      door.siblings.map((c) => [...argv, '-c', c]),
    )
  }
  for (
    let args of [
      ['dev'],
      ['--env', 'staging', 'dev'],
      ['deploy', '-c', 'other.toml'],
      ['deploy', '--config=other.toml'],
    ]
  ) assertEquals(siblings(door, args), [])
})

test("a sibling's images are its Dockerfiles and their build contexts", async () => {
  let root = Deno.makeTempDirSync()
  try {
    let write = (path: string, text = path) => {
      Deno.mkdirSync(dirname(join(root, path)), { recursive: true })
      Deno.writeTextFileSync(join(root, path), text)
    }
    write(
      'w/wrangler.toml',
      '[[containers]]\nimage = "./Dockerfile"\nimage_build_context = "../ctx"\n' +
        '[[env.staging.containers]]\nimage = "registry.example/x:1"\n' +
        '[[env.lab.containers]]\nimage = "../box"\n',
    )
    for (let path of ['ctx/a.ts', 'ctx/lib/b.ts', 'box/run.sh']) write(path)
    for (let path of ['w/Dockerfile', 'box/Dockerfile']) {
      write(path, 'FROM deno\nCOPY . .')
    }
    assertEquals(Object.keys(images('w/wrangler.toml', root)).sort(), [
      'box/Dockerfile',
      'box/run.sh',
      'ctx/a.ts',
      'ctx/lib/b.ts',
      'w/Dockerfile',
    ])
    // What a Dockerfile's ignore file leaves out of its context is no input.
    write('w/Dockerfile.dockerignore', 'lib\n')
    assertEquals(
      Object.keys(images('w/wrangler.toml', root)).includes(
        'ctx/lib/b.ts',
      ),
      false,
    )
    // Nor is a file no line of the Dockerfile copies.
    write('w/Dockerfile', 'FROM deno\nCOPY *.ts ./')
    write('ctx/README.md')
    assertEquals(
      Object.keys(images('w/wrangler.toml', root))
        .filter((path) => path.startsWith('ctx/')),
      ['ctx/a.ts'],
    )
    // A sibling's static assets are part of its upload, so its digest.
    write(
      'a/wrangler.toml',
      '[assets]\ndirectory = "./public"\n' +
        '[env.lab.assets]\ndirectory = "../shared"\n',
    )
    for (let path of ['a/public/_cli/current.json', 'shared/x.txt']) {
      write(path)
    }
    assertEquals(Object.keys(served('a/wrangler.toml', root)).sort(), [
      'a/public/_cli/current.json',
      'shared/x.txt',
    ])
    assertEquals(served('w/wrangler.toml', root), {})
  } finally {
    Deno.removeSync(root, { recursive: true })
  }
  await checkCompilerImages()
  await checkSiblingPreparation()
})

test('dependencies and Site overlap, then the kernel and query Worker promote in order before the public gateway', async () => {
  let started: { args: string[]; unpinned?: boolean }[] = []
  let dependencies = siblings(door, ['deploy', '--env', 'staging']).filter((
    args,
  ) => ![QUERY, FRONT].includes(args.at(-1)!))
  let waits = dependencies.map(() => Promise.withResolvers<number>())
  let kernel = Promise.withResolvers<number>(),
    promoting = Promise.withResolvers<void>(),
    query = Promise.withResolvers<number>(),
    querying = Promise.withResolvers<void>()
  let deploy = runWrangler(
    door,
    ['deploy', '--env', 'staging'],
    (args, unpinned) => {
      started.push({ args, unpinned })
      if (!unpinned) {
        promoting.resolve()
        return kernel.promise
      }
      if (args.at(-1) == QUERY) {
        querying.resolve()
        return query.promise
      }
      return args.at(-1) == FRONT
        ? Promise.resolve(0)
        : waits[started.length - 1].promise
    },
  )
  try {
    await Promise.resolve()
    assertEquals(
      started.map((call) => call.args),
      dependencies,
    )
    assertEquals(
      started.map((call) => call.unpinned),
      dependencies.map(() => true),
    )
    for (let wait of waits.slice(0, -1)) wait.resolve(0)
    await Promise.resolve()
    assertEquals(started.length, dependencies.length)
    waits.at(-1)!.resolve(0)
    await promoting.promise
    assertEquals(started.length, dependencies.length + 1)
    assertEquals(started[dependencies.length], {
      args: ['deploy', '--env', 'staging'],
      unpinned: undefined,
    })
    kernel.resolve(0)
    await querying.promise
    assertEquals(started.length, dependencies.length + 2)
    assertEquals(started.at(-1), {
      args: ['deploy', '--env', 'staging', '-c', QUERY],
      unpinned: true,
    })
    query.resolve(0)
    assertEquals(await deploy, 0)
    assertEquals(started.at(-1), {
      args: ['deploy', '--env', 'staging', '-c', FRONT],
      unpinned: true,
    })
  } finally {
    for (let wait of waits) wait.resolve(0)
    kernel.resolve(0)
    query.resolve(0)
    await deploy
  }
})

for (let failure of [7, Error('process wait failed')]) {
  test(`a sibling ${typeof failure == 'number' ? 'exit' : 'rejection'} waits for the other siblings and never deploys the kernel`, async () => {
    let other = Promise.withResolvers<number>()
    let starts = 0, ended = false
    let deploy = runWrangler(door, ['deploy'], (_args, unpinned) => {
      assert(unpinned, 'kernel must not start')
      return ++starts == 1
        ? typeof failure == 'number'
          ? Promise.resolve(failure)
          : Promise.reject(failure)
        : other.promise
    })
    let outcome = deploy.then((code) => ({ code }), (error) => ({ error }))
    void outcome.then(() => {
      ended = true
    })
    try {
      await Promise.resolve()
      assertEquals(starts, door.siblings.length - 2)
      assertEquals(ended, false)
      other.resolve(0)
      assertEquals(
        await outcome,
        typeof failure == 'number' ? { code: failure } : { error: failure },
      )
    } finally {
      other.resolve(0)
      await outcome
    }
  })
}

for (let failing of ['kernel', QUERY]) {
  test(`a failed ${failing} promotion leaves the public gateway deployment alone`, async () => {
    let front = false
    let code = await runWrangler(door, ['deploy'], (args, sibling) => {
      let worker = sibling ? args.at(-1) : 'kernel'
      if (worker == FRONT) front = true
      return Promise.resolve(worker == failing ? 7 : 0)
    })
    assertEquals({ code, front }, { code: 7, front: false })
  })
}

test('a wrangler command with no sibling deploy runs once with its own pinned identity', async () => {
  let called: unknown[] = []
  let code = await runWrangler(door, ['tail'], (args, unpinned) => {
    called.push({ args, unpinned })
    return Promise.resolve(3)
  })
  assertEquals(code, 3)
  assertEquals(called, [{ args: ['tail'], unpinned: undefined }])
})

test('base preparation overlaps sibling uploads and gates the kernel', async () => {
  let base = Promise.withResolvers<string[]>(),
    sibling = Promise.withResolvers<number>()
  let prepared = false, kernel = false
  let deploy = runWrangler(door, ['deploy'], async (_args, unpinned) => {
    if (unpinned) return await sibling.promise
    kernel = true
    return 0
  }, () => {
    prepared = true
    return base.promise
  })
  await Promise.resolve()
  assert(prepared)
  sibling.resolve(0)
  await Promise.resolve()
  assertEquals(kernel, false)
  base.resolve(['deploy'])
  assertEquals(await deploy, 0)
  assert(kernel)
})

let checkCompilerImages = async () => {
  let root = Deno.makeTempDirSync()
  try {
    let write = (path: string, body: string) => {
      Deno.mkdirSync(dirname(join(root, path)), { recursive: true })
      Deno.writeTextFileSync(join(root, path), body)
    }
    write(
      'esbuild/wrangler.toml',
      'main = "index.ts"\n[[containers]]\nimage = "./Dockerfile"\nimage_build_context = "../compiler"\n[[env.staging.containers]]\nimage = "./Dockerfile"\nimage_build_context = "../compiler"\n',
    )
    write('esbuild/Dockerfile', 'FROM deno\nCOPY . .')
    write('compiler/compile.ts', 'compiler')
    write('esbuild/index.ts', 'catalog v1')
    let names: string[] = [], bases: (string | undefined)[] = []
    let ensure = (
      options: Parameters<typeof imaged>[0],
    ) => {
      names.push(options.name!)
      bases.push(options.base)
      return Promise.resolve('registry.cloudflare.com/account/' + options.name)
    }
    let compile = async () => {
      let image = await siblingImages(at(root), 'esbuild/wrangler.toml', ensure)
      try {
        let text = Deno.readTextFileSync(join(root, image.config))
        assert(text.includes('registry.cloudflare.com/account/'))
        assert(!text.includes('image_build_context'))
        assert(text.includes('index.ts'))
        assertEquals(dirname(image.config), 'esbuild')
      } finally {
        image.remove()
      }
    }
    await compile()
    write('esbuild/index.ts', 'catalog v2')
    await compile()
    assertEquals(names[0], names[1])
    write('compiler/compile.ts', 'compiler v2')
    await compile()
    assert(names[2] != names[1])
    write('esbuild/Dockerfile', 'FROM new-deno\nCOPY . .')
    await compile()
    assert(names[3] != names[2])
    let config = join(root, 'esbuild/wrangler.toml')
    Deno.writeTextFileSync(
      config,
      Deno.readTextFileSync(config).replace(
        '[[env.staging.containers]]\nimage = "./Dockerfile"\nimage_build_context = "../compiler"',
        '[[env.staging.containers]]\nimage = "./Dockerfile"\nimage_build_context = "../other"',
      ),
    )
    write('other/compile.ts', 'other compiler')
    await compile()
    assertEquals(names.length, 6)
    assert(
      names[4] != names[5],
      'each Dockerfile/context pair has its own image',
    )
    assertEquals(bases.filter(Boolean), [], 'no base stage, no base image')
    // The base stage is named apart from the code copied over it.
    write(
      'esbuild/Dockerfile',
      'FROM deno AS base\nCOPY lock ./\nFROM base\nCOPY *.ts ./',
    )
    write('compiler/lock', 'lock v1')
    await compile()
    write('compiler/compile.ts', 'compiler v3')
    await compile()
    assert(names[6] != names[8])
    assert(bases[6])
    assertEquals(bases[6], bases[8])
    write('compiler/lock', 'lock v2')
    await compile()
    assert(bases[8] != bases[10])
  } finally {
    Deno.removeSync(root, { recursive: true })
  }
}

// A kernel bundle and its assets, and what the door runs to deploy commit
// `commit` while a version made with `serving` (a message) is all that serves.
let built = Deno.makeTempDirSync()
let put = (path: string, text: string) => {
  Deno.mkdirSync(dirname(join(built, path)), { recursive: true })
  Deno.writeTextFileSync(join(built, path), text)
}
for (
  let [path, text] of [
    ['wrangler.toml', 'name = "yak"'],
    ['public/style.css', 'a{}'],
    ['out/index.js', 'export default {}'],
    ['out/chunk.js', 'export let lazy = 1'],
    ['out/index.js.map', '{}'],
    ['out/metafile.json', '{}'],
  ]
) put(path, text)
let kernelDeploy = (
  commit: string,
  serving?: string,
  { executor, flags = [] }: {
    executor?: string
    flags?: readonly string[]
  } = {},
) => {
  let argv = ['deploy', ...flags, '--message', commit]
  let read: Reads = {
    deployments: () =>
      Promise.resolve(
        serving == null ? [] : [{
          created_on: '2026-11-07T20:54:14Z',
          versions: [{ version_id: 'v1', percentage: 100 }],
          annotations: { 'workers/message': serving },
        }],
      ),
    version: () => Promise.resolve(undefined),
  }
  let args = [...argv, '-c', 'bundle.toml']
  return mainStep(
    at(built),
    argv,
    { args, output: join(built, 'out'), executor },
    read,
  )
}
let uploaded = await kernelDeploy('a')
let made = uploaded[uploaded.indexOf('--message') + 1]
// Whether commit b reuses the version commit a made, `path` holding `text`.
let reuses = async (
  path?: string,
  text = '',
  options?: Parameters<typeof kernelDeploy>[2],
) => {
  let at = path && join(built, path)
  let was = at && (() => {
    try {
      return Deno.readTextFileSync(at)
    } catch {
      return undefined
    }
  })()
  if (path) put(path, text)
  try {
    return (await kernelDeploy('b', made, options))[0] == 'versions'
  } finally {
    if (at) was == null ? Deno.removeSync(at) : put(path!, was)
  }
}

test("a kernel upload's version carries the digest of its inputs", () => {
  assertEquals(uploaded.toSpliced(2, 1), [
    'deploy',
    '--message',
    '-c',
    'bundle.toml',
  ])
  assert(/^a\ninputs:[a-f0-9]{64}$/.test(made), made)
})

test('a commit whose kernel inputs are unchanged deploys the serving version under its own message', async () => {
  assertEquals(await kernelDeploy('b', made), [
    'versions',
    'deploy',
    'v1@100%',
    '--yes',
    '--message',
    `b\n${made.split('\n')[1]}`,
  ])
})

// The Store host's deploy while `serving` (a message) is live: a
// summary cut to 50 characters, its version's annotation whole.
let hostDeploy = (
  serving: string | undefined,
  digest = 'd'.repeat(64),
  update?: string[],
) =>
  hostStep(
    {
      deployments: () =>
        Promise.resolve(
          serving == null ? [] : [{
            created_on: '2026-12-04T15:27:54Z',
            versions: [{ version_id: 'v1', percentage: 100 }],
            annotations: { 'workers/message': serving.slice(0, 50) },
          }],
        ),
      version: (_, id) =>
        Promise.resolve({ id, annotations: { 'workers/message': serving! } }),
    },
    'store.toml',
    { digest, commit: 'c'.repeat(40) },
    update,
  )
let hostServing = siblingMessage('f'.repeat(64), 'a'.repeat(40))

test('a Store host deploy defers object updates unless production is failing', async () => {
  let changed = 'd'.repeat(64)
  let deferred = [
    'deploy',
    '-c',
    'store.toml',
    '--message',
    siblingMessage(changed, 'c'.repeat(40)),
  ]
  assertEquals(await hostDeploy(hostServing), deferred)
  let immediate = [UPDATE_MODE, 'immediate']
  assertEquals(
    await hostDeploy(hostServing, changed, immediate),
    [...deferred, ...immediate],
  )
})

test('a Store host whose inputs serve already deploys nothing', async () => {
  let digest = 'f'.repeat(64)
  assertEquals(
    await hostDeploy(hostServing, digest),
    null,
  )
})

test('a changed module, asset, config, flag or executor uploads; a source map or metafile does not', async () => {
  let seen = []
  for (
    let [path, text, options] of [
      ['out/index.js', 'export default 1'],
      ['out/chunk.js', 'export let lazy = 2'],
      ['public/style.css', 'b{}'],
      ['public/_web/new.js', ''],
      ['wrangler.toml', 'name = "yak"\nworkers_dev = false'],
      [undefined, '', { flags: ['--var', 'A:1'] }],
      [undefined, '', { executor: 'yak-model' }],
      ['out/index.js.map', '{"sources":[]}'],
      ['out/metafile.json', '{"inputs":{}}'],
    ] as const
  ) seen.push(await reuses(path, text, options))
  assertEquals(seen, [
    false,
    false,
    false,
    false,
    false,
    false,
    false,
    true,
    true,
  ])
})

test("a long subject is cut so the message keeps its digest within Cloudflare's 1,000 characters", async () => {
  let long = await kernelDeploy('c'.repeat(2000))
  let message = long[long.indexOf('--message') + 1]
  assertEquals(message.length, 1000)
  assert(message.endsWith(`\n${made.split('\n')[1]}`), message)
  assertEquals((await kernelDeploy('b', message))[0], 'versions')
})

test('a dry run uploads as asked', async () => {
  let args = await kernelDeploy('b', made, { flags: ['--dry-run'] })
  assertEquals(args.at(-3), 'b')
})

let checkSiblingPreparation = async () => {
  let root = Deno.makeTempDirSync()
  let encoder = new TextEncoder()
  let result = (stdout = '', code = 0): CommandOutput => ({
    success: code == 0,
    code,
    signal: null,
    stdout: encoder.encode(stdout),
    stderr: encoder.encode(''),
  })
  try {
    Deno.mkdirSync(join(root, 'outbound'))
    Deno.writeTextFileSync(
      join(root, 'outbound/wrangler.toml'),
      'main="worker.ts"\nupload_source_maps=true\ncompatibility_flags=["nodejs_compat"]\n[assets]\ndirectory="./public"\n[[containers]]\nimage="./Dockerfile"\n[env.staging.vars]\nLABEL="stage"',
    )
    Deno.writeTextFileSync(join(root, 'outbound/Dockerfile'), 'FROM deno')
    // A sibling's assets are its own: none of the kernel's sheets (T-150316).
    Deno.mkdirSync(join(root, 'outbound/public'))
    Deno.writeTextFileSync(join(root, 'outbound/public/a.json'), '{}')
    let args = [
      'deploy',
      '--env',
      'staging',
      '--message',
      'a'.repeat(40) + ' subject',
      '--containers-rollout=none',
      '-c',
      'outbound/wrangler.toml',
    ]
    let live: unknown = [], digest = '', called = false
    let version: Version | Error | undefined
    let versionReads = 0
    let query = (argv: string[]) => {
      if (argv.includes('--dry-run')) {
        assert(argv.includes('--containers-rollout=none'))
        let to = argv[argv.indexOf('--outdir') + 1]
        for (
          let name of ['worker.js', 'worker.js.map', 'extra.wasm', 'README.md']
        ) {
          Deno.writeTextFileSync(join(to, name), name)
        }
        Deno.writeTextFileSync(
          argv[argv.indexOf('--metafile') + 1],
          JSON.stringify({
            outputs: {
              [relative(join(root, 'outbound'), join(to, 'worker.js'))]: {
                entryPoint: 'worker.ts',
              },
            },
          }),
        )
        return Promise.resolve(result())
      }
      throw Error(`unexpected Wrangler ${argv.join(' ')}`)
    }
    let read: Reads = {
      deployments: (config, env) => {
        assertEquals([config, env], [
          'outbound/wrangler.toml',
          ['--env', 'staging'],
        ])
        return Promise.resolve(live)
      },
      version: (config, id, env) => {
        assertEquals([config, id, env], [
          'outbound/wrangler.toml',
          'v',
          ['--env', 'staging'],
        ])
        versionReads++
        if (version instanceof Error) return Promise.reject(version)
        assert(
          version,
          'full deployment annotations need no extra version read',
        )
        return Promise.resolve(version)
      },
    }
    let prepared = await prepareSibling(at(root), args, {
      wrangler: [],
      query,
      read,
    })
    try {
      let message = prepared.args[prepared.args.indexOf('--message') + 1]
      assertEquals(message.split('\n')[1], 'a'.repeat(40))
      digest = Buffer.from(message.split('\n')[0].slice(7), 'base64url')
        .toString('hex')
      let finish = Promise.withResolvers<number>()
      let uploading = Promise.withResolvers<void>()
      let artifact = ''
      let sent = uploadSibling(at(root), prepared, (argv, unpinned) => {
        called = true
        uploading.resolve()
        assert(unpinned)
        artifact = argv[argv.indexOf('-c') + 1]
        assertEquals(
          argv.filter((_, i) => i != argv.indexOf('-c') + 1),
          prepared.args.filter((_, i) => i != prepared.args.indexOf('-c') + 1),
        )
        let config = parse(Deno.readTextFileSync(artifact))
        assertEquals(config.no_bundle, true)
        assertEquals(config.minify, false)
        assertEquals(config.find_additional_modules, true)
        assertEquals(config.upload_source_maps, true)
        assertEquals(config.compatibility_flags, ['nodejs_compat'])
        assertEquals(config.env, { staging: { vars: { LABEL: 'stage' } } })
        assertEquals(config.assets, { directory: './public' })
        assertEquals(Deno.readTextFileSync(config.main as string), 'worker.js')
        assertEquals(
          Deno.readTextFileSync(
            join(config.base_dir as string, 'worker.js.map'),
          ),
          'worker.js.map',
        )
        assertEquals(
          Deno.readTextFileSync(join(config.base_dir as string, 'extra.wasm')),
          'extra.wasm',
        )
        return finish.promise
      }).then((code) => ({ code }), (error) => ({ error }))
      await Promise.race([uploading.promise, sent])
      try {
        assert(
          Deno.statSync(artifact).isFile,
          'upload retains its config while pending',
        )
        assert(
          Deno.statSync(join(prepared.bundle!.output, 'worker.js.map')).isFile,
          'upload retains its source maps while pending',
        )
      } finally {
        finish.resolve(3)
      }
      assertEquals(await sent, { code: 3 })
      assertEquals(
        [...Deno.readDirSync(join(root, 'outbound'))].map((file) => file.name)
          .toSorted(),
        ['Dockerfile', 'public', 'wrangler.toml'],
      )
      assert(called)
      let ensured = false
      await uploadSibling(
        at(root),
        {
          ...prepared,
          args: prepared.args.filter((arg) =>
            arg != '--containers-rollout=none'
          ),
        },
        (argv) => {
          let config = argv[argv.indexOf('-c') + 1]
          assert(config.startsWith(join(root, 'outbound/.bundle-')))
          assert(
            Deno.readTextFileSync(config).includes(
              'registry.cloudflare.com/account/compiler:held',
            ),
          )
          return Promise.resolve(0)
        },
        {
          wrangler: [],
          ensure: (options) => {
            ensured = true
            assertEquals(options.dockerfile, join(root, 'outbound/Dockerfile'))
            return Promise.resolve(
              'registry.cloudflare.com/account/compiler:held',
            )
          },
        },
      )
      assert(ensured)
      // An image that cannot be made leaves the version serving, and says so;
      // a Worker with nothing serving fails its deploy.
      let kept: string[] = []
      let unmade = (serves: boolean) =>
        uploadSibling(
          at(root),
          {
            ...prepared,
            serves,
            args: prepared.args.filter((arg) =>
              arg != '--containers-rollout=none'
            ),
          },
          () => Promise.reject(Error('nothing to upload')),
          {
            wrangler: [],
            ensure: () => Promise.reject(Error('push failed')),
            keeps: (why) => kept.push(why),
          },
        )
      assertEquals(await unmade(true), 0)
      assertEquals(kept, [
        'outbound/wrangler.toml keeps serving its last version: push failed',
      ])
      await assertRejects(() => unmade(false), Error, 'push failed')
      assertEquals(
        [...Deno.readDirSync(join(root, 'outbound'))].map((file) => file.name)
          .toSorted(),
        ['Dockerfile', 'public', 'wrangler.toml'],
      )
    } finally {
      prepared.remove()
    }
    live = [{
      created_on: '2026-10-10T16:00:00Z',
      annotations: {
        'workers/message': siblingMessage(digest, 'commit').slice(0, 50),
      },
      versions: [{ version_id: 'v', percentage: 100 }],
    }]
    prepared = await prepareSibling(at(root), args, {
      wrangler: [],
      query,
      read,
    })
    try {
      called = false
      assertEquals(
        await uploadSibling(at(root), prepared, () => {
          called = true
          return Promise.resolve(3)
        }),
        0,
      )
      assertEquals(called, false)
    } finally {
      prepared.remove()
    }
    assertEquals(versionReads, 0)
    live = [{
      created_on: '2026-10-10T16:00:00Z',
      annotations: {
        'workers/message': ('a'.repeat(40) + '\ninputs:' + digest).slice(0, 50),
      },
      versions: [{ version_id: 'v', percentage: 100 }],
    }]
    version = {
      id: 'v',
      annotations: { 'workers/message': 'commit\ninputs:' + digest },
    }
    prepared = await prepareSibling(at(root), args, {
      wrangler: [],
      query,
      read,
    })
    try {
      let uploads = 0
      assertEquals(
        await uploadSibling(at(root), prepared, () => {
          uploads++
          return Promise.resolve(7)
        }),
        0,
      )
      assertEquals(uploads, 0)
      assertEquals(versionReads, 1)
    } finally {
      prepared.remove()
    }
    let failure = Error('bundle read failed')
    let finish = Promise.withResolvers<unknown>()
    let reading = Promise.withResolvers<void>()
    let output = ''
    let failed = prepareSibling(at(root), args, {
      wrangler: [],
      query: (argv) => {
        output = argv[argv.indexOf('--outdir') + 1]
        return Promise.reject(failure)
      },
      read: {
        ...read,
        deployments: () => {
          reading.resolve()
          return finish.promise.then((result) => {
            assert(
              Deno.statSync(output).isDirectory,
              'reads finish before cleanup',
            )
            return result
          })
        },
      },
    }).then((value) => ({ value }), (error) => ({ error }))
    try {
      await reading.promise
      for (let i = 0; i < 4; i++) await Promise.resolve()
      assert(Deno.statSync(output).isDirectory, 'pending read retains output')
      finish.resolve([])
      assertEquals(await failed, { error: failure })
      assertEquals([...Deno.readDirSync(join(root, '.wrangler'))], [])
    } finally {
      finish.resolve([])
      await failed
    }
  } finally {
    Deno.removeSync(root, { recursive: true })
  }
}

test('an unchanged gateway re-promotes its serving version to refresh kernel service bindings', async () => {
  let root = Deno.makeTempDirSync(), live: unknown = []
  Deno.mkdirSync(join(root, 'front'))
  Deno.writeTextFileSync(join(root, FRONT), 'main="worker.ts"')
  let args = ['deploy', '-c', FRONT]
  let read: Reads = {
    deployments: () => Promise.resolve(live),
    version: () => {
      throw Error('complete annotations need no version read')
    },
  }
  let query = (argv: string[]): Promise<CommandOutput> => {
    let to = argv[argv.indexOf('--outdir') + 1]
    Deno.writeTextFileSync(join(to, 'worker.js'), 'export default {}')
    Deno.writeTextFileSync(
      argv[argv.indexOf('--metafile') + 1],
      JSON.stringify({
        outputs: { [join(to, 'worker.js')]: { entryPoint: 'worker.ts' } },
      }),
    )
    return Promise.resolve({
      success: true,
      code: 0,
      signal: null,
      stdout: new Uint8Array(),
      stderr: new Uint8Array(),
    })
  }
  try {
    let first = await prepareSibling(at(root), args, {
      wrangler: [],
      query,
      read,
    })
    let message = first.args[first.args.indexOf('--message') + 1]
    first.remove()
    live = [{
      created_on: '2026-11-09T12:00:00Z',
      annotations: { 'workers/message': message },
      versions: [{ version_id: 'front-v1', percentage: 100 }],
    }]
    let same = await prepareSibling(at(root), args, {
      wrangler: [],
      query,
      read,
    })
    try {
      let calls: string[][] = []
      assertEquals(
        await uploadSibling(at(root), same, (argv) => {
          calls.push(argv)
          return Promise.resolve(0)
        }),
        0,
      )
      assertEquals(calls, [[
        'versions',
        'deploy',
        'front-v1@100%',
        '--yes',
        '-c',
        FRONT,
        '--message',
        message,
      ]])
    } finally {
      same.remove()
    }
  } finally {
    Deno.removeSync(root, { recursive: true })
  }
})
