// The configs an upload is handed through: what each says, and that none is
// left behind.
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { globToRegExp } from '@std/path/glob-to-regexp'
import { join } from 'node:path'
import { parse } from 'smol-toml'
import { bundled, direct, fronted, serviceBound } from './bundle.ts'
import type { Hosts } from './door.ts'
import { executor, runWrangler } from './siblings.ts'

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

let modelDeployment = (
  versions: { version_id: string; percentage: number }[],
) => [{
  created_on: '2026-10-12T00:00:00Z',
  versions,
}]
let withModelConfig = async (check: (kernel: string) => Promise<void>) => {
  let root = Deno.makeTempDirSync()
  try {
    Deno.mkdirSync(join(root, 'yak'))
    Deno.mkdirSync(join(root, 'model'))
    Deno.writeTextFileSync(join(root, 'model/wrangler.toml'), 'name="model-v1"')
    let kernel = join(root, 'yak')
    Deno.writeTextFileSync(
      join(kernel, 'wrangler.toml'),
      'main="index.ts"\n[[services]]\nbinding="FILES"\nservice="yak"\nentrypoint="Files"',
    )
    await check(kernel)
    assertEquals([...Deno.readDirSync(kernel)].map((file) => file.name), [
      'wrangler.toml',
    ])
  } finally {
    Deno.removeSync(root, { recursive: true })
  }
}
// A publish that cannot change what serves: the release is frozen, or the
// build's credentials cannot deploy it.
let refused = () => Promise.resolve(1)
let model = (root: string, publish: () => Promise<number>) => ({
  root,
  executor: { config: '../model/wrangler.toml', binding: 'MODEL', publish },
})
for (
  let [name, result, available] of [
    ['unpublished', [], false],
    [
      'fully serving',
      modelDeployment([{ version_id: 'v1', percentage: 100 }]),
      true,
    ],
    [
      'split',
      modelDeployment([
        { version_id: 'v1', percentage: 50 },
        { version_id: 'v2', percentage: 50 },
      ]),
      false,
    ],
    ['malformed', null, false],
    ['unreadable', undefined, false],
  ] as const
) {
  test(`a ${name} executor deployment ${available ? 'enables' : 'leaves absent'} the kernel binding`, () =>
    withModelConfig(async (kernel) => {
      let args = ['deploy', '--message', 'commit']
      let door = model(kernel, refused)
      let bound = serviceBound(
        door,
        args,
        await executor(door, args, (config) => {
          assertEquals(config, '../model/wrangler.toml')
          return Promise.resolve(result)
        }),
      )
      try {
        let config = parse(Deno.readTextFileSync(
          join(
            kernel,
            bound.args.includes('-c') ? bound.args.at(-1)! : 'wrangler.toml',
          ),
        ))
        assertEquals(config.services, [
          { binding: 'FILES', service: 'yak', entrypoint: 'Files' },
          ...(available ? [{ binding: 'MODEL', service: 'model-v1' }] : []),
        ])
        assertEquals(bound.args.slice(0, args.length), args)
      } finally {
        bound.remove()
      }
    }))
}

test('executor activation preserves the prepared upload and removes its disposable binding config', () =>
  withModelConfig(async (kernel) => {
    let source = join(kernel, '.bundle.toml')
    Deno.writeTextFileSync(
      source,
      'main="entry.js"\nno_bundle=true\nbase_dir="bundle"',
    )
    let args = ['deploy', '--message', 'commit', '-c', source]
    let door = model(kernel, refused)
    let bound = serviceBound(
      door,
      args,
      await executor(door, args, () =>
        Promise.resolve(
          modelDeployment([{ version_id: 'v1', percentage: 100 }]),
        )),
    )
    try {
      let config = parse(
        Deno.readTextFileSync(join(kernel, bound.args.at(-1)!)),
      )
      assertEquals(config.main, 'entry.js')
      assertEquals(config.no_bundle, true)
      assertEquals(config.base_dir, 'bundle')
      assertEquals(config.services, [{ binding: 'MODEL', service: 'model-v1' }])
      assertEquals(bound.args.slice(0, -1), args.slice(0, -1))
    } finally {
      bound.remove()
      Deno.removeSync(source)
    }
  }))

test('a local dev run puts yak-front first and shares its vars with both bound Workers', () => {
  let root = Deno.makeTempDirSync()
  try {
    Deno.mkdirSync(join(root, 'query'))
    Deno.mkdirSync(join(root, 'site'))
    Deno.writeTextFileSync(
      join(root, 'wrangler.toml'),
      'name="yak"\n[vars]\nAPEX="yaks.app"\n[env.staging]\nname="yak-staging"',
    )
    Deno.writeTextFileSync(
      join(root, QUERY),
      'name="yak-query"\n[vars]\nAPEX="yaks.app"\n[env.staging]\nname="yak-query-staging"',
    )
    Deno.writeTextFileSync(
      join(root, SITE),
      'name="yak-site"\n[vars]\nAPEX="yaks.app"\n[env.staging]\nname="yak-site-staging"',
    )
    let args = ['dev', '--var', 'LOCAL_DEV:1', '--env', 'staging']
    let dev = { root, dev: [FRONT, 'wrangler.toml', QUERY, SITE] }
    let ran = fronted(dev, args)
    let [kernel, query, site] = [
      ran.args.at(-5)!,
      ran.args.at(-3)!,
      ran.args.at(-1)!,
    ]
    assertEquals(ran.args, [
      ...args,
      '-c',
      FRONT,
      '-c',
      kernel,
      '-c',
      query,
      '-c',
      site,
    ])
    for (let copy of [kernel, query, site]) {
      let config = parse(Deno.readTextFileSync(join(root, copy))) as {
        vars: unknown
        env: { staging: { vars: unknown } }
      }
      assertEquals(config.vars, { APEX: 'yaks.app', LOCAL_DEV: '1' })
      assertEquals(config.env.staging.vars, { LOCAL_DEV: '1' })
    }
    ran.remove()
    assertEquals([...Deno.readDirSync(root)].map((e) => e.name).sort(), [
      'query',
      'site',
      'wrangler.toml',
    ])
    assertEquals(
      [...Deno.readDirSync(join(root, 'query'))].map((e) => e.name),
      [
        'wrangler.toml',
      ],
    )
    assertEquals(fronted(dev, ['dev']).args, [
      'dev',
      '-c',
      'front/wrangler.toml',
      '-c',
      'wrangler.toml',
      '-c',
      QUERY,
      '-c',
      SITE,
    ])
    for (let same of [['deploy'], ['dev', '-c', 'front/wrangler.toml']]) {
      assertEquals(fronted(dev, same).args, same)
    }
  } finally {
    Deno.removeSync(root, { recursive: true })
  }
})

for (
  let [name, publish, available] of [
    ['published', () => Promise.resolve(0), true],
    ['refused', refused, false],
    ['failed', () => Promise.reject(Error('no credentials')), false],
  ] as const
) {
  test(`a production build binds a never-published executor release only once it is ${name}`, () =>
    withModelConfig(async (kernel) => {
      let served: unknown = []
      let door = model(kernel, () => {
        served = modelDeployment([{ version_id: 'v1', percentage: 100 }])
        return publish()
      })
      let bound = await executor(
        door,
        ['deploy'],
        () => Promise.resolve(served),
      )
      assertEquals(bound, available ? 'model-v1' : undefined)
    }))
}

test('a fully serving executor release is bound without publishing', () =>
  withModelConfig(async (kernel) => {
    assertEquals(
      await executor(
        model(kernel, () => {
          throw Error('a serving release must not be published again')
        }),
        ['deploy'],
        () =>
          Promise.resolve(
            modelDeployment([{ version_id: 'v1', percentage: 100 }]),
          ),
      ),
      'model-v1',
    )
  }))

test('local and staging commands leave executor activation to production builds', async () => {
  for (
    let args of [['dev'], ['deploy', '--dry-run'], [
      'deploy',
      '--env',
      'staging',
    ]]
  ) {
    assertEquals(
      await executor(model('/', refused), args, () => {
        throw Error(
          'local and staging must not inspect the production executor',
        )
      }),
      undefined,
    )
  }
})

// Prepare the disposable kernel artifact once, then check what its upload sees.
let kernelRoot = Deno.makeTempDirSync()
Deno.mkdirSync(join(kernelRoot, 'public'))
Deno.mkdirSync(join(kernelRoot, 'public/_yak'))
for (
  let file of [
    'chunk.RU7X3MKX.js',
    'pages.5f546eb460.css',
    'line.8cb224310c.svg',
  ]
) {
  Deno.writeTextFileSync(join(kernelRoot, 'public/_yak', file), 'a{}')
}
Deno.writeTextFileSync(
  join(kernelRoot, 'wrangler.toml'),
  'main="index.ts"\ntsconfig="tsconfig.json"\ncompatibility_flags=["nodejs_compat"]\nupload_source_maps=true\n[assets]\ndirectory="public"',
)
let kernelDoor = {
  root: kernelRoot,
  hosts,
  assets: {
    dir: 'public',
    under: '_yak',
    first: /^pages\./,
    modules: /\.js$/,
    key: (path: string) => path,
    bucket: 'BLOBS',
  },
  siblings: [SITE, QUERY, FRONT],
  after: [QUERY, FRONT],
}
let kernelArgs = ['deploy', '--env', 'staging', '--message', 'commit']
let kernelBundle = await bundled(kernelDoor, kernelArgs, (output, meta) => {
  Deno.writeTextFileSync(
    join(output, 'index.js'),
    'export default {};\n//# sourceMappingURL=index.js.map',
  )
  Deno.writeTextFileSync(
    join(output, 'index.js.map'),
    '{"sources":["index.ts"]}',
  )
  Deno.writeTextFileSync(join(output, 'optional.js'), 'export let lazy = 1')
  Deno.writeTextFileSync(
    meta,
    JSON.stringify({
      outputs: { [join(output, 'index.js')]: { entryPoint: 'index.ts' } },
    }),
  )
  return Promise.resolve()
})

test('a kernel upload uses its prepared bundle and retains source maps and modules', () => {
  try {
    let config = parse(Deno.readTextFileSync(kernelBundle.args.at(-1)!))
    assertEquals(kernelBundle.args.slice(0, -2), kernelArgs)
    assertEquals(config.no_bundle, true)
    assertEquals(config.tsconfig, undefined)
    assertEquals(config.find_additional_modules, true)
    assert(
      (config.rules as { type: string; globs: string[] }[]).some((rule) =>
        rule.type == 'ESModule' &&
        rule.globs.some((glob) => globToRegExp(glob).test('optional.js'))
      ),
      'the upload includes the JavaScript modules its entry imports',
    )
    assertEquals(config.compatibility_flags, ['nodejs_compat'])
    assertEquals(config.upload_source_maps, true)
    assertEquals(config.assets, {
      directory: 'public',
      run_worker_first: [
        '/*',
        '!/_yak/pages.5f546eb460.css',
        '!/_yak/chunk.RU7X3MKX.js',
        '!/_yak/line.8cb224310c.svg',
      ],
    })
    assertEquals(
      Deno.readTextFileSync(config.main as string),
      'export default {};\n//# sourceMappingURL=index.js.map',
    )
    assertEquals(
      [...Deno.readDirSync(config.base_dir as string)].map((f) => f.name)
        .sort(),
      ['index.js', 'index.js.map', 'metafile.json', 'optional.js'],
    )
  } finally {
    kernelBundle.remove()
  }
})

test('a failed kernel bundle prevents uploading and removes its output', async () => {
  let failed = false, uploaded = false
  try {
    try {
      await runWrangler(
        kernelDoor,
        kernelArgs,
        (_args, sibling) => {
          if (!sibling) uploaded = true
          return Promise.resolve(0)
        },
        async () =>
          (await bundled(
            kernelDoor,
            kernelArgs,
            () => Promise.reject(new Error('bundle failed')),
          ))
            .args,
      )
    } catch {
      failed = true
    }
    assert(failed)
    assertEquals(uploaded, false)
    assertEquals([...Deno.readDirSync(join(kernelRoot, '.wrangler'))], [])
  } finally {
    Deno.removeSync(kernelRoot, { recursive: true })
  }
})

test('every environment serves the shared chunk namespace and current named files directly', () => {
  let config = direct(
    { assets: {}, env: { staging: { assets: {} }, bare: {} } },
    ['_yak/chunk.RU7X3MKX.js', '_yak/style.0123456789.css'],
  ) as { assets: unknown; env: { staging: { assets: unknown } } }
  let first = {
    run_worker_first: [
      '/*',
      '!/_yak/chunk.RU7X3MKX.js',
      '!/_yak/style.0123456789.css',
    ],
  }
  assertEquals(config.assets, first)
  assertEquals(config.env.staging.assets, first)
})
