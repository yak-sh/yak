// The one seam of the wrangler door worth a test: when it decides
// `node_modules` is behind the lockfile. Running `npm ci` is an impure edge —
// `deno task deploy:yak` from a worktree with no node_modules is the proof.
//
import { clock, test } from '@yaks/testing'
import type { CommandOutput } from '@yaks/process/command'
import { assert, assertEquals } from '@std/assert'
import { dirname, join, relative } from 'node:path'
import { Buffer } from 'node:buffer'
import { parse } from 'smol-toml'
import { globToRegExp } from '@std/path/glob-to-regexp'
import {
  bundled,
  executor,
  FRONT,
  fronted,
  guard,
  hostStep,
  images,
  kernelStep,
  modelBound,
  preflight,
  prepareSibling,
  QUERY,
  readiness,
  runStep,
  runWrangler,
  sameServing,
  sameUpload,
  seen,
  served,
  siblingImages,
  siblingMessage,
  SIBLINGS,
  siblings,
  SITE,
  staged,
  stagedDeploy,
  UPDATE_MODE,
  updateMode,
  uploadDigest,
  uploadSibling,
  urgency,
  warmDashboard,
} from './wrangler.ts'
import type { Reads, Version } from '@yaks/cloudflare/deployed'
import { pendingFixes } from '@yaks/admin/deploy-fixes'
import { DASHBOARD_WARM_VERSION } from '@yaks/platform/routes'

let apiFailure =
  'A request to the Cloudflare API (/accounts/a/workers/scripts/yak) failed.'
let malformed = (status: number) =>
  `Received a malformed response from the API\n<!DOCTYPE html>\nGET /accounts/a/workers/scripts/yak/subdomain -> ${status} Gateway Timeout`
let responseLog = (status: number) =>
  `--- 2026-10-12T10:00:00.000Z debug\n-- START CF API RESPONSE: Server response ${status}\n---`

test('a Wrangler step retries a Cloudflare gateway failure with the same upload arguments', async () => {
  let args = ['deploy', '-c', '.bundle.toml', '--message', 'commit']
  let calls: string[][] = [], waits: number[] = []
  let code = await runStep(args, (argv) => {
    calls.push(argv)
    return Promise.resolve({
      code: calls.length == 1 ? 1 : 0,
      output: malformed(504),
    })
  }, {
    wait: (ms) => {
      waits.push(ms)
      return Promise.resolve()
    },
  })
  assertEquals({ code, calls: calls.length }, { code: 0, calls: 2 })
  assertEquals(calls, [args, args])
  assert(waits.length == 1 && waits[0] > 0)
})

test('a Wrangler deploy outlasts minutes of Cloudflare API failures, and another command tries once', async () => {
  let run = async (args: string[], fails: number) => {
    let calls = 0, waited = 0
    let code = await runStep(args, () =>
      Promise.resolve({
        code: ++calls <= fails ? 1 : 0,
        output: apiFailure,
        log: `${responseLog(500)}\n${apiFailure}`,
      }), {
      wait: (ms) => {
        waited += ms
        return Promise.resolve()
      },
    })
    return { code, calls, minutes: Math.floor(waited / 60_000) }
  }
  assertEquals(await run(['deploy'], 9), { code: 0, calls: 10, minutes: 8 })
  assertEquals(await run(['whoami'], 1), { code: 1, calls: 1, minutes: 0 })
})

for (let status of [500, 502, 503, 504, 524, 599]) {
  test(`a Wrangler deploy retries a JSON API ${status} with no HTTP status on the console`, async () => {
    let calls = 0
    let code = await runStep(['deploy'], () =>
      Promise.resolve({
        code: ++calls == 1 ? 1 : 0,
        output: apiFailure,
        log: `${responseLog(200)}\n${responseLog(status)}\n${apiFailure}`,
      }), { wait: () => Promise.resolve() })
    assertEquals({ code, calls }, { code: 0, calls: 2 })
  })
}

test("a deploy's triggers wait out Cloudflare throttling its queues read", async () => {
  let output =
      'A request to the Cloudflare API (/accounts/a/queues) failed.\n  Please wait and consider throttling your request speed [code: 971]',
    calls = 0
  let code = await runStep(
    ['triggers', 'deploy', '-c', 'b.toml'],
    () => Promise.resolve({ code: ++calls == 1 ? 1 : 0, output }),
    {
      wait: () => Promise.resolve(),
    },
  )
  assertEquals({ code, calls }, { code: 0, calls: 2 })
})

test('a container deployment retries the SDK API failure that omits the resource name', async () => {
  let output = 'A request to the Cloudflare API failed.', calls = 0
  let code = await runStep(['deploy'], () =>
    Promise.resolve({
      code: ++calls == 1 ? 1 : 0,
      output,
      log: `${responseLog(503)}\n${output}`,
    }), { wait: () => Promise.resolve() })
  assertEquals({ code, calls }, { code: 0, calls: 2 })
})

test('a consumed asset completion token starts a fresh Wrangler upload', async () => {
  let args = ['deploy', '--env', 'staging', '-c', '.bundle.toml']
  let calls: string[][] = []
  let code = await runStep(args, (argv) => {
    calls.push(argv)
    return Promise.resolve({
      code: calls.length == 1 ? 1 : 0,
      output:
        `[ERROR] ${apiFailure}\nCompletion token has already been consumed [code: 100312]`,
      log: responseLog(400),
    })
  }, { wait: () => Promise.resolve() })
  assertEquals({ code, calls }, { code: 0, calls: [args, args] })
})

for (
  let [name, output] of [
    [
      'a version not yet readable after its upload',
      `Uploaded yak (11.30 sec)\n✘ [ERROR] A request to the Cloudflare API (/accounts/a/workers/scripts/yak/versions/v1) failed.\n\n  The requested Worker version could not be found, please check the ID being passed and try again. [code: 100146]`,
    ],
    [
      'a Worker Cloudflare briefly says is missing',
      `✘ [ERROR] A request to the Cloudflare API (/accounts/a/workers/scripts/yak/versions?deployable=true) failed.\n\n  This Worker does not exist on your account. [code: 10007]`,
    ],
    [
      'a container application internal error',
      `╭ Deploy a container application deploy changes to your application\n│\n\n✘ [ERROR] There has been an internal error\n\n\nIf you think this is a bug then please create an issue`,
    ],
    [
      'a request that never reached the API',
      `▲ [WARNING] A fetch request failed, likely due to a connectivity issue.\n\n✘ [ERROR] fetch failed\n\n\nIf you think this is a bug then please create an issue`,
    ],
    [
      'an asset upload session refused',
      `✘ [ERROR] Received a malformed response from the API\n\n\n\n✘ [ERROR] Received a malformed response from the API\n\n  Unauthorized\n  POST /accounts/a/workers/assets/upload?base64=true -> 401 Unauthorized`,
    ],
  ]
) {
  test(`a Wrangler deploy retries ${name}`, async () => {
    let calls = 0
    let code = await runStep(
      ['deploy', '--env', 'staging'],
      () => Promise.resolve({ code: ++calls == 1 ? 1 : 0, output }),
      {
        wait: () => Promise.resolve(),
      },
    )
    assertEquals({ code, calls }, { code: 0, calls: 2 })
  })
}

for (
  let [name, output, log] of [
    [
      'authentication',
      `${apiFailure}\nAuthentication error [code: 10000]`,
      responseLog(401),
    ],
    [
      'validation',
      `${apiFailure}\nInvalid binding [code: 10021]`,
      responseLog(400),
    ],
    [
      'SDK authentication',
      'A request to the Cloudflare API failed.',
      responseLog(401),
    ],
    ['HTML denial', malformed(403), responseLog(504)],
    [
      'script upload refused',
      'Received a malformed response from the API\n  Unauthorized\n  PUT /accounts/a/workers/scripts/yak -> 401 Unauthorized',
      '',
    ],
    [
      'WAF block',
      'The Cloudflare API responded with a WAF block page instead of the expected JSON response',
      responseLog(403),
    ],
    [
      'recovered gateway followed by denial',
      apiFailure,
      `${responseLog(504)}\n${responseLog(403)}\n${apiFailure}`,
    ],
    [
      'local build',
      'Build failed with 1 error: Could not resolve import',
      responseLog(503),
    ],
    [
      'local failure after an API warning',
      `[ERROR] ${apiFailure}\n[ERROR] Invalid configuration`,
      responseLog(503),
    ],
    [
      'denial after a consumed token warning',
      `[ERROR] ${apiFailure}\nCompletion token has already been consumed [code: 100312]\n[ERROR] ${apiFailure}\nAuthentication error [code: 10000]`,
      responseLog(401),
    ],
    ['unknown API failure', apiFailure, ''],
  ]
) {
  test(`a Wrangler ${name} failure exits immediately`, async () => {
    let calls = 0
    let code = await runStep(['deploy'], () => {
      calls++
      return Promise.resolve({ code: 7, output, log })
    }, {
      wait: () => {
        throw Error('permanent failure must not wait')
      },
    })
    assertEquals({ code, calls }, { code: 7, calls: 1 })
  })
}

test('a malformed API response without an HTTP status retries a sibling activation', async () => {
  let calls = 0
  let code = await runStep(
    ['versions', 'deploy', 'v1@100%', '--yes'],
    () =>
      Promise.resolve({
        code: ++calls == 1 ? 1 : 0,
        output: 'Received a malformed response from the API\n<html>',
      }),
    { wait: () => Promise.resolve() },
  )
  assertEquals({ code, calls }, { code: 0, calls: 2 })
})

test('an HTML response with a successful HTTP status still retries the malformed API step', async () => {
  let calls = 0
  let code = await runStep(['deploy'], () =>
    Promise.resolve({
      code: ++calls == 1 ? 1 : 0,
      output: malformed(200),
    }), { wait: () => Promise.resolve() })
  assertEquals({ code, calls }, { code: 0, calls: 2 })
})

test('persistent API failure stops after bounded waits and returns the final exit code', async () => {
  let calls = 0, waits: number[] = []
  let code = await runStep(['deploy'], () =>
    Promise.resolve({
      code: 7 + calls++,
      output: malformed(504),
    }), {
    wait: (ms) => {
      waits.push(ms)
      return Promise.resolve()
    },
  })
  assertEquals({ code, calls }, { code: 16, calls: 10 })
  assertEquals(waits.length, 9)
  assert(waits.every((ms, i) => ms > (waits[i - 1] ?? 0)))
})

test('each retry uses only its own diagnostics and a permanent second failure stops the step', async () => {
  let calls = 0
  let code = await runStep(['deploy'], () =>
    Promise.resolve({
      code: ++calls == 1 ? 1 : 7,
      output: calls == 1 ? malformed(504) : apiFailure,
      log: calls == 1 ? responseLog(504) : responseLog(403),
    }), { wait: () => Promise.resolve() })
  assertEquals({ code, calls }, { code: 7, calls: 2 })
})

test('interrupting the retry wait prevents another Wrangler process', async () => {
  let time = clock(), stopped = new AbortController(), calls = 0
  let waiting = Promise.withResolvers<void>()
  let code = runStep(['deploy'], () => {
    calls++
    return Promise.resolve({ code: 1, output: malformed(504) })
  }, {
    signal: stopped.signal,
    wait: (ms) =>
      new Promise<void>((resolve) => {
        time.after(ms, resolve)
        waiting.resolve()
      }),
  })
  await waiting.promise
  await time.advance(999)
  assertEquals(calls, 1)
  stopped.abort()
  await time.advance(1)
  assertEquals({ code: await code, calls }, { code: 130, calls: 1 })
})

for (let args of [['tail'], ['dev'], ['delete'], ['versions', 'view', 'v1']]) {
  test(`a Wrangler ${args.join(' ')} command is never restarted after an API failure`, async () => {
    let calls = 0
    let code = await runStep(args, () => {
      calls++
      return Promise.resolve({ code: 1, output: malformed(504) })
    })
    assertEquals({ code, calls }, { code: 1, calls: 1 })
  })
}

for (let code of [0, 130, 143]) {
  test(`a Wrangler exit ${code} is preserved despite earlier API diagnostics`, async () => {
    let calls = 0
    let result = await runStep(['deploy'], () => {
      calls++
      return Promise.resolve({ code, output: malformed(504) })
    }, {
      wait: () => {
        throw Error('no retry is owed')
      },
    })
    assertEquals({ code: result, calls }, { code, calls: 1 })
  })
}

test('a step cancelled before it starts spawns no Wrangler process', async () => {
  let stopped = new AbortController()
  stopped.abort()
  assertEquals(
    await runStep(['deploy'], () => {
      throw Error('cancelled step must not execute')
    }, { signal: stopped.signal }),
    130,
  )
})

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
      let bound = modelBound(
        args,
        await executor(
          args,
          (config) => {
            assertEquals(config, '../model/wrangler.toml')
            return Promise.resolve(result)
          },
          kernel,
          refused,
        ),
        kernel,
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
    let bound = modelBound(
      args,
      await executor(args, () =>
        Promise.resolve(
          modelDeployment([{ version_id: 'v1', percentage: 100 }]),
        ), kernel),
      kernel,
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
    Deno.mkdirSync(join(root, 'public-serving'))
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
    let dev = fronted(args, root)
    let [kernel, query, site] = [
      dev.args.at(-5)!,
      dev.args.at(-3)!,
      dev.args.at(-1)!,
    ]
    assertEquals(dev.args, [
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
    dev.remove()
    assertEquals([...Deno.readDirSync(root)].map((e) => e.name).sort(), [
      'public-serving',
      'query',
      'wrangler.toml',
    ])
    assertEquals(
      [...Deno.readDirSync(join(root, 'query'))].map((e) => e.name),
      [
        'wrangler.toml',
      ],
    )
    assertEquals(fronted(['dev'], root).args, [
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
      assertEquals(fronted(same, root).args, same)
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
      let bound = await executor(
        ['deploy'],
        () => Promise.resolve(served),
        kernel,
        () => {
          served = modelDeployment([{ version_id: 'v1', percentage: 100 }])
          return publish()
        },
      )
      assertEquals(bound, available ? 'model-v1' : undefined)
    }))
}

test('a fully serving executor release is bound without publishing', () =>
  withModelConfig(async (kernel) => {
    assertEquals(
      await executor(
        ['deploy'],
        () =>
          Promise.resolve(
            modelDeployment([{ version_id: 'v1', percentage: 100 }]),
          ),
        kernel,
        () => {
          throw Error('a serving release must not be published again')
        },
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
      await executor(args, () => {
        throw Error(
          'local and staging must not inspect the production executor',
        )
      }),
      undefined,
    )
  }
})

test('deploy prerequisites generate while npm is pending and settle before writes', async () => {
  let dependencies = Promise.withResolvers<boolean>()
  let web = Promise.withResolvers<void>()
  let catalog = Promise.withResolvers<void>()
  let started: string[] = [], settled = false
  let made = readiness({
    dependencies: () => {
      started.push('npm')
      return dependencies.promise
    },
    web: () => {
      started.push('web')
      return web.promise
    },
    catalog: () => {
      started.push('catalog')
      return catalog.promise
    },
  })
  let failure = Error('catalog failed')
  let outcome = made.all.then(() => null, (error) => error).then((error) => {
    settled = true
    return error
  })
  try {
    await Promise.resolve()
    assertEquals(started, ['npm', 'web', 'catalog'])
    dependencies.resolve(false)
    assertEquals(await made.dependencies, false)
    catalog.reject(failure)
    await Promise.resolve()
    assertEquals(settled, false)
    web.resolve()
    assertEquals(await outcome, failure)
  } finally {
    dependencies.resolve(false)
    web.resolve()
    catalog.resolve()
    await outcome
  }
})

for (let failed of ['web', 'catalog', 'cli', 'client'] as const) {
  test(`failed ${failed} generation settles prepared Workers without uploading`, async () => {
    let web = Promise.withResolvers<void>()
    let catalog = Promise.withResolvers<void>()
    let cli = Promise.withResolvers<void>()
    let client = Promise.withResolvers<void>()
    let lanes = { web, catalog, cli, client }
    let failure = Error(`${failed} failed`)
    let made = readiness({
      dependencies: () => Promise.resolve(false),
      web: () => web.promise,
      catalog: () => catalog.promise,
      cli: () => cli.promise,
      client: () => client.promise,
    })
    let prepared = Promise.withResolvers<void>()
    let removed = false, uploaded = false
    let deploy = preflight(
      () => made.dependencies,
      () => Promise.resolve(true),
      () => {
        prepared.resolve()
        return Promise.resolve({ remove: () => removed = true })
      },
      () => {
        uploaded = true
        return Promise.resolve(0)
      },
      () => made.all,
    ).then((code) => ({ code }), (error) => ({ error }))
    try {
      await prepared.promise
      assertEquals(uploaded, false)
      lanes[failed].reject(failure)
      for (let [name, lane] of Object.entries(lanes)) {
        if (name != failed) lane.resolve()
      }
      assertEquals(await deploy, { error: failure })
      assertEquals(uploaded, false)
      assert(removed)
    } finally {
      web.resolve()
      catalog.resolve()
      cli.resolve()
      client.resolve()
      await deploy
    }
  })
}

test('wrangler: a deploy of the kernel also deploys its siblings', () => {
  for (
    let argv of [
      ['deploy', '--message', 'm'],
      ['deploy', '--env', 'staging'],
      ['--env', 'staging', 'deploy', '--containers-rollout=none'],
      ['deploy', '--containers-rollout', 'immediate', '--message', 'm'],
    ]
  ) {
    assertEquals(siblings(argv), SIBLINGS.map((c) => [...argv, '-c', c]))
  }
  for (
    let args of [
      ['dev'],
      ['--env', 'staging', 'dev'],
      ['deploy', '-c', 'other.toml'],
      ['deploy', '--config=other.toml'],
    ]
  ) assertEquals(siblings(args), [])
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
    for (let path of ['w/Dockerfile', 'ctx/a.ts', 'ctx/lib/b.ts']) write(path)
    for (let path of ['box/Dockerfile', 'box/run.sh']) write(path)
    assertEquals(Object.keys(images('w/wrangler.toml', root)).sort(), [
      'box/Dockerfile',
      'box/run.sh',
      'ctx/a.ts',
      'ctx/lib/b.ts',
      'w/Dockerfile',
    ])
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
  assert('../../packages/esbuild/compile.ts' in images('esbuild/wrangler.toml'))
  await checkCompilerImages()
  await checkSiblingPreparation()
})

test('dependencies and Site overlap, then the kernel and query Worker promote in order before the public gateway', async () => {
  let started: { args: string[]; unpinned?: boolean }[] = []
  let dependencies = siblings(['deploy', '--env', 'staging']).filter((args) =>
    ![QUERY, FRONT].includes(args.at(-1)!)
  )
  let waits = dependencies.map(() => Promise.withResolvers<number>())
  let kernel = Promise.withResolvers<number>(),
    promoting = Promise.withResolvers<void>(),
    query = Promise.withResolvers<number>(),
    querying = Promise.withResolvers<void>()
  let deploy = runWrangler(['deploy', '--env', 'staging'], (args, unpinned) => {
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
  })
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
    let deploy = runWrangler(['deploy'], (_args, unpinned) => {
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
      assertEquals(starts, SIBLINGS.length - 2)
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
    let code = await runWrangler(['deploy'], (args, sibling) => {
      let worker = sibling ? args.at(-1) : 'kernel'
      if (worker == FRONT) front = true
      return Promise.resolve(worker == failing ? 7 : 0)
    })
    assertEquals({ code, front }, { code: 7, front: false })
  })
}

test('a wrangler command with no sibling deploy runs once with its own pinned identity', async () => {
  let called: unknown[] = []
  let code = await runWrangler(['tail'], (args, unpinned) => {
    called.push({ args, unpinned })
    return Promise.resolve(3)
  })
  assertEquals(code, 3)
  assertEquals(called, [{ args: ['tail'], unpinned: undefined }])
})

test('sibling uploads use all bundled modules and configuration, not file order', () => {
  let bytes = (s: string) => new TextEncoder().encode(s)
  let first = uploadDigest('prod', {
    'index.js': bytes('code'),
    'compiler.wasm': bytes('wasm'),
  })
  assertEquals(
    first,
    '78e269c07d9160015f4c535ac9e35fa92a746e16e6ec0b33c75b55597366fed4',
  )
  assertEquals(
    uploadDigest('prod', {
      'compiler.wasm': bytes('wasm'),
      'index.js': bytes('code'),
    }),
    first,
  )
  assert(
    uploadDigest('staging', {
      'index.js': bytes('code'),
      'compiler.wasm': bytes('wasm'),
    }) != first,
  )
  assert(
    uploadDigest('prod', {
      'index.js': bytes('code'),
      'compiler.wasm': bytes('new wasm'),
    }) != first,
  )
  assert(
    uploadDigest('prod', {
      'index.js': bytes('new catalog'),
      'compiler.wasm': bytes('wasm'),
    }) != first,
  )
  assert(
    uploadDigest('prod', {
      'renamed.js': bytes('code'),
      'compiler.wasm': bytes('wasm'),
    }) != first,
  )
})

test('only the fully serving sibling with matching upload inputs is reusable', () => {
  let deployment = (digest: string, created_on: string) => ({
    created_on,
    versions: [{ version_id: 'v', percentage: 100 }],
    annotations: { 'workers/message': `commit\ninputs:${digest}` },
  })
  let old = deployment('old', '2026-10-07T07:00:00Z')
  let now = deployment('new', '2026-10-07T08:00:00Z')
  assertEquals(sameUpload('new', [now, old]), true)
  assertEquals(sameUpload('new', [old, now]), true)
  assertEquals(sameUpload('old', [old, now]), false)
  assertEquals(sameUpload('new', null), false)
  assertEquals(sameUpload('new', [null]), false)
  assertEquals(
    sameUpload('new', [{ ...now, created_on: 'not a date' }]),
    false,
  )
  assertEquals(sameUpload('new', []), false)
  assertEquals(sameUpload('new', [{ ...now, annotations: {} }]), false)
  assertEquals(
    sameUpload('new', [{
      ...now,
      versions: [{ version_id: 'v', percentage: 50 }, {
        version_id: 'v2',
        percentage: 50,
      }],
    }]),
    false,
  )
})

test('sibling identity reads are optional and an unreadable version means upload', async () => {
  let digest = 'a'.repeat(64)
  let message = 'commit\ninputs:' + digest
  let live = {
    created_on: '2026-10-10T16:00:00Z',
    versions: [{ version_id: 'v', percentage: 100 }],
    annotations: { 'workers/message': message.slice(0, 20) },
  }
  for (
    let version of [
      { id: 'v', annotations: { 'workers/message': message } },
      {
        id: 'v',
        annotations: { 'workers/message': 'commit\ninputs:' + 'b'.repeat(64) },
      },
      { id: 'other', annotations: { 'workers/message': message } },
      { id: 'v' },
      null,
      Error('read failed'),
    ]
  ) {
    let reads = 0
    assertEquals(
      await sameServing(digest, [live], (id) => {
        reads++
        assertEquals(id, 'v')
        return version instanceof Error
          ? Promise.reject(version)
          : Promise.resolve(version)
      }),
      !(version instanceof Error) &&
        version?.annotations?.['workers/message'] == message &&
        version?.id == 'v',
    )
    assertEquals(reads, 1)
  }
  for (
    let [deployments, expected] of [
      [[{ ...live, annotations: { 'workers/message': message } }], true],
      [[{
        ...live,
        annotations: { 'workers/message': 'commit\ninputs:' + 'b'.repeat(64) },
      }], false],
      [[{
        ...live,
        versions: [{ version_id: 'v', percentage: 50 }, {
          version_id: 'v2',
          percentage: 50,
        }],
      }], false],
      [null, false],
      [[], false],
    ] as const
  ) {
    assertEquals(
      await sameServing(digest, deployments, () => {
        throw Error('complete or unavailable deployments need no version read')
      }),
      expected,
    )
  }
})

test('base preparation overlaps sibling uploads and gates the kernel', async () => {
  let base = Promise.withResolvers<string[]>(),
    sibling = Promise.withResolvers<number>()
  let prepared = false, kernel = false
  let deploy = runWrangler(['deploy'], async (_args, unpinned) => {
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
    let names: string[] = []
    let ensure = (
      options: Parameters<typeof import('./sandbox/base.ts').imaged>[0],
    ) => {
      names.push(options.name!)
      return Promise.resolve('registry.cloudflare.com/account/' + options.name)
    }
    let compile = async () => {
      let image = await siblingImages('esbuild/wrangler.toml', ensure, root)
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
  } finally {
    Deno.removeSync(root, { recursive: true })
  }
}

test('deploy preflight starts Git reads while the serving version is pending', async () => {
  let live = Promise.withResolvers<string[]>()
  let calls: string[][] = []
  let head = 'a'.repeat(40)
  let inspection = seen(
    '/checkout',
    live.promise,
    (_root, ...args) => {
      calls.push(args)
      return Promise.resolve({ code: 0, out: head })
    },
  )
  assertEquals(calls, [
    ['rev-parse', 'HEAD'],
  ])
  live.resolve([head])
  assertEquals(await inspection, {
    head,
    live: [{ sha: head, ahead: false }],
  })
})

// A build of `a` with an older commit serving. The hooks read current live
// state for each upload; `main.at` advances without activating a version.
// A deploy's first `fail` upload attempts fail as Cloudflare's 504 does.
let build = async (main: { at: string | null; live?: string }) => {
  let [a, old] = ['a'.repeat(40), 'f'.repeat(40)]
  main.at = a
  let read = (_root: string, ...[op, , , sha]: string[]) =>
    Promise.resolve(
      op == 'ls-remote'
        ? { code: main.at ? 0 : 128, out: `${main.at}\trefs/heads/main` }
        : op == 'rev-parse'
        ? { code: 0, out: a }
        : {
          code: op == 'diff' || (op == 'merge-base' && sha != B) ? 1 : 0,
          out: '',
        },
    )
  let notes: string[] = [], uploads = 0
  let door = guard(
    () => seen('/c', [main.live ?? old], read),
    (line) => notes.push(line),
  )
  assert(await door.first())
  let deploy = (fail = 0, wait = () => Promise.resolve()) =>
    runStep(['deploy', '--message', a], () =>
      Promise.resolve({
        code: ++uploads <= fail ? 1 : 0,
        output: malformed(504),
      }), { allowed: door.still, wait })
  return { door, deploy, notes, uploads: () => uploads }
}

let B = 'b'.repeat(40)

test('a completed build deploys even when main advances while it prepares', async () => {
  for (let moved of [false, true]) {
    let main = { at: null as string | null }
    let b = await build(main)
    if (moved) main.at = B
    assertEquals([await b.deploy(), b.uploads()], [0, 1])
  }
})

test('a deploy retries when newer source is only on main', async () => {
  let main = { at: null as string | null }
  let b = await build(main)
  let moving = () => Promise.resolve(void (main.at = B))
  assertEquals([await b.deploy(1, moving), b.uploads()], [0, 2])
})

test('a build leaves a newer version live when it activates during preparation', async () => {
  let main = {
    at: null as string | null,
    live: undefined as string | undefined,
  }
  let b = await build(main)
  main.live = B
  assertEquals([await b.deploy(), b.uploads()], [0, 0])
  assertEquals(
    b.notes.at(-1),
    'not deploying: bbbbbbbb is live and ahead of aaaaaaaa',
  )
  main.live = undefined
  assertEquals(await b.door.still(), false)
})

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
  { executor, flags = [], graph, fixes }: {
    executor?: string
    flags?: readonly string[]
    graph?: string
    fixes?: Parameters<typeof kernelStep>[4]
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
  return kernelStep(
    argv,
    { args, output: join(built, 'out'), executor, graph },
    read,
    built,
    fixes,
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

test('a changed graph read interface updates objects immediately at promotion', async () => {
  let graph = 'b'.repeat(64)
  let previous = `older\ngraph:${'a'.repeat(64)}`
  let args = await kernelDeploy('change graph', previous, { graph })
  let steps = staged(args)
  assert(!steps.upload.includes(UPDATE_MODE))
  assertEquals(steps.promote('next').slice(-2), [UPDATE_MODE, 'immediate'])
  assert(args[args.indexOf('--message') + 1].includes(`\ngraph:${graph}\n`))
  let ordinary = await kernelDeploy('change page', `older\ngraph:${graph}`, {
    graph,
  })
  assert(!ordinary.includes(UPDATE_MODE))
})

test('a platform fix in the pending range updates objects at promotion even when its own build was skipped', async () => {
  let serving = 'a'.repeat(40)
  let fixes = (base?: string) =>
    pendingFixes((command, flag, range) =>
      Promise.resolve({
        code: 0,
        out: command == 'log' && flag == '--format=%B' &&
            range == `${serving}..HEAD`
          ? 'Fix it\n\nFixes-Platform-Bug: T-4355\n\nCo-Authored-By: A <a@b>\n'
          : '',
      }), base)
  let args = await kernelDeploy('newer commit', `${serving} older`, { fixes })
  let steps = staged(args)
  assert(!steps.upload.includes(UPDATE_MODE))
  assertEquals(steps.promote('v2').slice(-2), [UPDATE_MODE, 'immediate'])
})

test('a platform fix also updates objects when promotion reuses the serving upload', async () => {
  let args = await kernelDeploy('fix', made, {
    fixes: () => Promise.resolve(['T-4355']),
  })
  assertEquals(args.slice(0, 3), ['versions', 'deploy', 'v1@100%'])
  assertEquals(args.slice(-2), [UPDATE_MODE, 'immediate'])
})

// The Store host's deploy of `graph` while `serving` (a message) is live: a
// summary cut to 50 characters, its version's annotation whole.
let hostDeploy = (
  serving: string | undefined,
  graph: string,
  fixes?: (base?: string) => Promise<string[]>,
  digest = 'd'.repeat(64),
) =>
  hostStep(
    'store.toml',
    { digest, commit: 'c'.repeat(40), graph },
    (served) => urgency(served, graph, fixes),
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
  )
let runtime = 'e'.repeat(64)
let hostServing = siblingMessage('f'.repeat(64), 'a'.repeat(40), runtime)

test('a Store host deploy defers object updates unless its runtime changed or a fix is marked', async () => {
  let ordinary = await hostDeploy(
    hostServing,
    runtime,
    () => Promise.resolve([]),
  )
  assertEquals(ordinary, [
    'deploy',
    '-c',
    'store.toml',
    '--message',
    siblingMessage('d'.repeat(64), 'c'.repeat(40), runtime),
  ])
  let changed = await hostDeploy(hostServing, 'b'.repeat(64))
  assertEquals(changed?.slice(-2), [UPDATE_MODE, 'immediate'])
  let since: (string | undefined)[] = []
  let fixed = await hostDeploy(hostServing, runtime, (base) => {
    since.push(base)
    return Promise.resolve(['9e9b3e3e'])
  })
  assertEquals(fixed?.slice(-2), [UPDATE_MODE, 'immediate'])
  assertEquals(since, ['a'.repeat(40)])
})

test('a Store host whose inputs serve already deploys nothing', async () => {
  let digest = 'f'.repeat(64)
  assertEquals(
    await hostDeploy(hostServing, 'b'.repeat(64), undefined, digest),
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

test('a retry leaves a newer version live when it activates after an attempt', async () => {
  let main = {
    at: null as string | null,
    live: undefined as string | undefined,
  }
  let b = await build(main)
  let activating = () => Promise.resolve(void (main.live = B))
  assertEquals([await b.deploy(1, activating), b.uploads()], [0, 1])
})

// Two builds racing to one Worker, as on 2026-11-07: the parent's build (`a`)
// and its child's (`b`) both look while an older commit serves, and their
// uploads finish in `order`. Each build goes live through its staged steps,
// its guard looking right before its version does. What serves, newest first.
let race = async (order: string) => {
  let [a, b, old] = ['a'.repeat(40), 'b'.repeat(40), 'f'.repeat(40)]
  let cf = [old]
  let notes: string[] = []
  let turns = [...order].map(() => Promise.withResolvers<void>())
  let door = async (head: string) => {
    let read = (_root: string, ...args: string[]) =>
      Promise.resolve(
        args[0] == 'rev-parse'
          ? { code: 0, out: head }
          : { code: args[0] == 'merge-base' && args[3] == b ? 0 : 1, out: '' },
      )
    let g = guard(() => seen('/c', [cf[0]], read), (l) => notes.push(l))
    assert(await g.first())
    let turn = order.indexOf(head[0])
    let upload = async () => {
      if (turn) await turns[turn - 1].promise
      return {
        code: 0,
        output: `Worker Version ID: ${
          head.slice(0, 8)
        }-0000-4000-8000-000000000000`,
      }
    }
    let run = (args: string[]) =>
      runStep(args, () => {
        if (args[0] == 'versions') cf.unshift(head)
        else notes.push(`${head[0]} ${args.slice(0, 2).join(' ')}`)
        return Promise.resolve({ code: 0, output: '' })
      }, { allowed: g.still })
    let code = await stagedDeploy(['deploy'], upload, run, g.declined)
    turns[turn].resolve()
    return code
  }
  assertEquals(await Promise.all([door(a), door(b)]), [0, 0])
  return { serving: cf.map((sha) => sha[0]).join(''), notes }
}

test('an older build that finishes last leaves the newer one serving', async () => {
  let late = await race('ba')
  assertEquals(late.serving, 'bf')
  assert(late.notes.includes(
    `not deploying: ${'b'.repeat(8)} is live and ahead of ${'a'.repeat(8)}`,
  ))
  assert(!late.notes.includes('a triggers deploy'))
  assertEquals((await race('ab')).serving, 'baf')
})

test('a staged deploy uploads, puts its version live, then applies its triggers', async () => {
  let id = '0123abcd-0000-4000-8000-000000000000'
  let deploy = async (output: string, code = 0, declined = false) => {
    let ran: string[] = []
    let result = await stagedDeploy(
      ['deploy', '--message', 'm', '-c', 'b.toml'],
      () => Promise.resolve({ code, output }),
      (args) => {
        ran.push(args.slice(0, 3).join(' '))
        return Promise.resolve(0)
      },
      () => declined,
      () => {},
      (version) => {
        ran.push(`live ${version}`)
      },
    )
    return [result, ...ran]
  }
  let uploaded = `Uploaded yak\nWorker Version ID: ${id}\n`
  assertEquals(await deploy(uploaded), [
    0,
    `versions deploy ${id}@100%`,
    `live ${id}`,
    'triggers deploy -c',
  ])
  assertEquals(await deploy(uploaded, 0, true), [
    0,
    `versions deploy ${id}@100%`,
  ])
  assertEquals(
    await deploy('This Worker has a pending Durable Object migration', 1),
    [0, 'deploy --message m'],
  )
  assertEquals(await deploy('Authentication error', 1), [1])
  assertEquals(await deploy('Uploaded yak'), [1])
})

test('the dashboard warm targets the promoted version without signing in', async () => {
  let version = crypto.randomUUID()
  let calls: Request[] = []
  let warm = (served: string, loaded = true) =>
    warmDashboard('production', version, (at, init) => {
      calls.push(new Request(at, init))
      return Promise.resolve(
        new Response(null, {
          status: 303,
          headers: {
            'server-timing': `dashboard_version;desc="${served}"${
              loaded ? ', page_modules;dur=0' : ''
            }`,
          },
        }),
      )
    }, () => {})
  assertEquals(await warm(version), true)
  assertEquals(calls.map((req) => [req.method, req.url, req.redirect]), [
    ['HEAD', 'https://yaks.app/checks', 'manual'],
  ])
  assertEquals(calls[0].headers.get('cookie'), null)
  assertEquals(calls[0].headers.get(DASHBOARD_WARM_VERSION), version)
  assertEquals(
    calls[0].headers.get('cloudflare-workers-version-overrides'),
    `yak="${version}"`,
  )
  assertEquals(await warm(crypto.randomUUID()), false)
  assertEquals(await warm(version, false), false)
})

test('a failed production probe requests immediate updates', async () => {
  let mode = async (
    answer: (signal: AbortSignal) => Promise<Response>,
    args = ['deploy'],
  ) => {
    let asked: string[] = []
    let get = ((url: string, init: RequestInit) => {
      asked.push(url)
      return answer(init.signal!)
    }) as typeof fetch
    let flags = await updateMode(args, get, () => {}, 5)
    return [...asked, ...flags]
  }
  let status = (status: number) => () =>
    Promise.resolve(new Response('x', { status }))
  let hung = (signal: AbortSignal) =>
    new Promise<Response>((_, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason))
    )
  let immediate = ['--durable-objects-code-update-mode', 'immediate']
  let production = 'https://yourname.yaks.app/recipes/api/me'
  assertEquals(await mode(status(200)), [production])
  assertEquals(await mode(status(403)), [production])
  assertEquals(await mode(status(503)), [production, ...immediate])
  assertEquals(await mode(hung), [production, ...immediate])
  assertEquals(await mode(() => Promise.reject(TypeError('refused'))), [
    production,
    ...immediate,
  ])
  assertEquals(await mode(status(404), ['deploy', '--env', 'staging']), [
    'https://yourname.yaks.fyi/recipes/api/me',
  ])
  assertEquals(await mode(status(503), ['deploy', '--env=elsewhere']), [])
})

test('only a Wrangler step that changes what serves asks the guard', async () => {
  for (let args of [['deploy', '--dry-run'], ['versions', 'view', 'v1']]) {
    let asked = () => Promise.reject(Error(`${args.join(' ')} asked`))
    let ok = () => Promise.resolve({ code: 0, output: '' })
    assertEquals(await runStep(args, ok, { allowed: asked }), 0)
  }
})

test('kernel bundling overlaps the guard and uploads overlap the pending bundle', async () => {
  let ready = Promise.withResolvers<void>()
  let allowed = Promise.withResolvers<boolean>()
  let bundled = Promise.withResolvers<{ remove: () => void }>()
  let preparing = Promise.withResolvers<void>()
  let uploading = Promise.withResolvers<void>()
  let finish = Promise.withResolvers<number>()
  let started = false, removed = false
  let deploy = preflight(
    () => ready.promise,
    () => allowed.promise,
    () => {
      preparing.resolve()
      return bundled.promise
    },
    async (bundle) => {
      started = true
      uploading.resolve()
      await bundle
      return await finish.promise
    },
  )
  ready.resolve()
  await preparing.promise
  assertEquals(started, false)
  allowed.resolve(true)
  await uploading.promise
  bundled.resolve({ remove: () => removed = true })
  assertEquals(removed, false)
  finish.resolve(3)
  assertEquals(await deploy, 3)
  assert(removed)
})

for (let refusal of [false, Error('guard failed')]) {
  test(`a ${typeof refusal == 'boolean' ? 'refused' : 'failed'} guard settles the bundle and removes its artifact without uploading`, async () => {
    let allowed = Promise.withResolvers<boolean>()
    let bundle = Promise.withResolvers<{ remove: () => void }>()
    let preparing = Promise.withResolvers<void>()
    let removed = false, uploaded = false
    let deploy = preflight(
      () => Promise.resolve(),
      () => allowed.promise,
      () => {
        preparing.resolve()
        return bundle.promise
      },
      () => {
        uploaded = true
        return Promise.resolve(0)
      },
    ).then((code) => ({ code }), (error) => ({ error }))
    await preparing.promise
    if (refusal === false) allowed.resolve(false)
    else allowed.reject(refusal)
    bundle.resolve({ remove: () => removed = true })
    assertEquals(
      await deploy,
      refusal === false ? { code: 0 } : { error: refusal },
    )
    assertEquals(uploaded, false)
    assert(removed)
  })
}

test('a failed bundle settles uploads and a failed upload removes the bundle', async () => {
  for (let stage of ['bundle', 'upload']) {
    let failure = Error(stage)
    let other = Promise.withResolvers<void>()
    let started = Promise.withResolvers<void>()
    let removed = false, finished = false
    let deploy = preflight(
      () => Promise.resolve(),
      () => Promise.resolve(true),
      () =>
        stage == 'bundle'
          ? Promise.reject(failure)
          : Promise.resolve({ remove: () => removed = true }),
      async (bundle) => {
        // A sibling may still be uploading after the kernel bundle fails.
        let settled = Promise.allSettled([bundle, other.promise])
        started.resolve()
        await settled
        finished = true
        if (stage == 'upload') throw failure
        return 0
      },
    ).then((code) => ({ code }), (error) => ({ error }))
    await started.promise
    assertEquals(removed, false)
    other.resolve()
    assertEquals(await deploy, { error: failure })
    assert(finished)
    assertEquals(removed, stage == 'upload')
  }
})

test('failed readiness settles the guard and starts neither bundle nor upload', async () => {
  let allowed = Promise.withResolvers<boolean>()
  let inspecting = Promise.withResolvers<void>()
  let failure = Error('ready failed')
  let prepared = false, uploaded = false, inspected = false
  let deploy = preflight(
    () => Promise.reject(failure),
    async () => {
      inspecting.resolve()
      await allowed.promise
      inspected = true
      return true
    },
    () => {
      prepared = true
      return Promise.resolve({ remove: () => {} })
    },
    () => {
      uploaded = true
      return Promise.resolve(0)
    },
  ).then((code) => ({ code }), (error) => ({ error }))
  await inspecting.promise
  allowed.resolve(true)
  assertEquals(await deploy, { error: failure })
  assert(inspected)
  assertEquals(prepared, false)
  assertEquals(uploaded, false)
})

test('each sibling prepares beside the kernel and uploads as soon as its own preparation and guard permit', async () => {
  let ready = Promise.withResolvers<void>()
  let allowed = Promise.withResolvers<boolean>()
  let lanes = ['outbound', 'compiler', 'kernel'].map((name) => ({
    name,
    prepared: Promise.withResolvers<{ remove: () => void }>(),
    uploading: Promise.withResolvers<void>(),
  }))
  let preparing: string[] = [], uploaded: string[] = [], removed: string[] = []
  let deploys = lanes.map((lane) =>
    preflight(
      () => ready.promise,
      () => allowed.promise,
      () => {
        preparing.push(lane.name)
        return lane.prepared.promise
      },
      async (prepared) => {
        await prepared
        uploaded.push(lane.name)
        lane.uploading.resolve()
        return 0
      },
    )
  )
  try {
    ready.resolve()
    for (let i = 0; i < 8; i++) await Promise.resolve()
    assertEquals(preparing, lanes.map((lane) => lane.name))
    assertEquals(uploaded, [])
    allowed.resolve(true)
    for (let lane of lanes) {
      lane.prepared.resolve({ remove: () => removed.push(lane.name) })
      await lane.uploading.promise
      assertEquals(uploaded.at(-1), lane.name)
      assertEquals(uploaded.length, lanes.indexOf(lane) + 1)
    }
    assertEquals(await Promise.all(deploys), [0, 0, 0])
    assertEquals(removed.toSorted(), lanes.map((lane) => lane.name).toSorted())
  } finally {
    allowed.resolve(true)
    for (let lane of lanes) lane.prepared.resolve({ remove: () => {} })
    await Promise.allSettled(deploys)
  }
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
    let prepared = await prepareSibling(args, [], root, query, read)
    try {
      let message = prepared.args[prepared.args.indexOf('--message') + 1]
      assertEquals(message.split('\n')[1], 'a'.repeat(40))
      digest = Buffer.from(message.split('\n')[0].slice(7), 'base64url')
        .toString('hex')
      let finish = Promise.withResolvers<number>()
      let uploading = Promise.withResolvers<void>()
      let artifact = ''
      let sent = uploadSibling(prepared, (argv, unpinned) => {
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
        [],
        (options) => {
          ensured = true
          assertEquals(options.dockerfile, join(root, 'outbound/Dockerfile'))
          return Promise.resolve(
            'registry.cloudflare.com/account/compiler:held',
          )
        },
      )
      assert(ensured)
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
    prepared = await prepareSibling(args, [], root, query, read)
    try {
      called = false
      assertEquals(
        await uploadSibling(prepared, () => {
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
    prepared = await prepareSibling(args, [], root, query, read)
    try {
      let uploads = 0
      assertEquals(
        await uploadSibling(prepared, () => {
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
    let failed = prepareSibling(args, [], root, (argv) => {
      output = argv[argv.indexOf('--outdir') + 1]
      return Promise.reject(failure)
    }, {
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
let kernelArgs = ['deploy', '--env', 'staging', '--message', 'commit']
let kernelBundle = await bundled(kernelArgs, (output, meta) => {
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
}, kernelRoot)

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
        kernelArgs,
        (_args, sibling) => {
          if (!sibling) uploaded = true
          return Promise.resolve(0)
        },
        async () =>
          (await bundled(
            kernelArgs,
            () => Promise.reject(new Error('bundle failed')),
            kernelRoot,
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
    let first = await prepareSibling(args, [], root, query, read)
    let message = first.args[first.args.indexOf('--message') + 1]
    first.remove()
    live = [{
      created_on: '2026-11-09T12:00:00Z',
      annotations: { 'workers/message': message },
      versions: [{ version_id: 'front-v1', percentage: 100 }],
    }]
    let same = await prepareSibling(args, [], root, query, read)
    try {
      let calls: string[][] = []
      assertEquals(
        await uploadSibling(same, (argv) => {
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

test('a retry can finish the gateway when its kernel commit already serves, but leaves a newer build alone', async () => {
  let head = 'a'.repeat(40), live = 'f'.repeat(40)
  let door = guard(
    () => Promise.resolve({ head, live: [{ sha: live, ahead: live == B }] }),
    () => {},
  )
  assert(await door.first())
  live = head
  assert(await door.still())
  let retry = guard(
    () => Promise.resolve({ head, live: [{ sha: live, ahead: false }] }),
    () => {},
  )
  assert(await retry.first())
  live = B
  assertEquals(await door.still(), false)
})
