// How a deploy step is retried, and the steps a deploy becomes.
import { clock, test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { together } from './lanes.ts'
import {
  deploying,
  runStep,
  stagedDeploy,
  stillFailing,
  updateMode,
} from './steps.ts'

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
      'a paid plan Cloudflare briefly does not see',
      `✘ [ERROR] A request to the Cloudflare API (/accounts/a/workers/scripts/yak-builder-staging/versions) failed.\n\n  In order to use Dynamic Workers, you must switch to a paid plan at https://dash.cloudflare.com/a/workers/plans. [code: 10195]`,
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

test('a staged deploy uploads, puts its version live, then applies its triggers', async () => {
  let id = '0123abcd-0000-4000-8000-000000000000'
  let deploy = async (
    output: string,
    code = 0,
    { declined = false, ready = true, whole = false } = {},
  ) => {
    let ran: string[] = []
    let result = await stagedDeploy(
      ['deploy', '--message', 'm', '-c', 'b.toml'],
      () => Promise.resolve({ code, output }),
      (args) => {
        ran.push(args.slice(0, 3).join(' '))
        return Promise.resolve(0)
      },
      {
        declined: () => declined,
        ready: () => {
          ran.push('ready')
          return Promise.resolve(ready)
        },
        whole,
        note: () => {},
        wentLive: (version) => {
          ran.push(`live ${version}`)
        },
      },
    )
    return [result, ...ran]
  }
  let uploaded = `Uploaded yak\nWorker Version ID: ${id}\n`
  assertEquals(await deploy(uploaded), [
    0,
    'ready',
    `versions deploy ${id}@100%`,
    `live ${id}`,
    'triggers deploy -c',
  ])
  // Uploaded, but another Worker of the deploy was refused: nothing goes live.
  assertEquals(await deploy(uploaded, 0, { ready: false }), [0, 'ready'])
  assertEquals(await deploy(uploaded, 0, { ready: false, whole: true }), [
    0,
    'ready',
  ])
  assertEquals(await deploy(uploaded, 0, { whole: true }), [
    0,
    'ready',
    'deploy --message m',
  ])
  assertEquals(await deploy(uploaded, 0, { declined: true }), [
    0,
    'ready',
    `versions deploy ${id}@100%`,
  ])
  assertEquals(
    await deploy('This Worker has a pending Durable Object migration', 1),
    [0, 'ready', 'deploy --message m'],
  )
  // A queue is detached only at the Worker's turn: what serves still reads it.
  let queued = 'Queue handler is missing. [code: 11001]'
  assertEquals(await deploy(queued, 1), [0, 'ready', 'deploy --message m'])
  assertEquals(await deploy(queued, 1, { ready: false }), [0, 'ready'])
  assertEquals(await deploy('Authentication error', 1), [1])
  assertEquals(await deploy('Uploaded yak'), [1])
})

test('an upload Cloudflare refuses leaves every Worker of its deploy serving what it did', async () => {
  let live = async (refused?: string) => {
    let names = ['store', 'kernel', 'query']
    let accepted = together(names), went: string[] = []
    let codes = await Promise.all(names.map((name) =>
      stagedDeploy(
        ['deploy', '-c', name],
        () =>
          Promise.resolve(
            name == refused
              ? { code: 1, output: 'Disallowed operation [code: 10021]' }
              : {
                code: 0,
                output:
                  'Worker Version ID: 0123abcd-0000-4000-8000-000000000000',
              },
          ),
        (args) => {
          if (deploying(args)) went.push(name)
          return Promise.resolve(0)
        },
        {
          declined: () => false,
          ready: () => {
            accepted.done(name, true)
            return accepted.all
          },
          note: () => {},
        },
      ).then((code) => {
        accepted.done(name, !code)
        return code
      })
    ))
    return { codes, went }
  }
  assertEquals(await live('query'), { codes: [0, 0, 1], went: [] })
  assertEquals(await live(), {
    codes: [0, 0, 0],
    went: ['store', 'kernel', 'query'],
  })
})

test('a serving version deployed again applies its triggers, unless refused', async () => {
  let again = async (declined: boolean, code = 0) => {
    let ran: string[] = []
    let result = await stagedDeploy(
      ['versions', 'deploy', 'v1@100%', '--yes', '--env', 'staging'],
      () => Promise.reject(new Error('nothing to upload')),
      (args) => {
        ran.push(args.join(' '))
        return Promise.resolve(code)
      },
      { declined: () => declined, note: () => {} },
    )
    return [result, ...ran]
  }
  let promote = 'versions deploy v1@100% --yes --env staging'
  assertEquals(await again(false), [
    0,
    promote,
    'triggers deploy --env staging',
  ])
  assertEquals(await again(true), [0, promote])
  assertEquals(await again(false, 1), [1, promote])
})

test('a failed production probe requests immediate updates', async () => {
  let production = 'https://example.com/me'
  let mode = async (
    answer: (signal: AbortSignal) => Promise<Response>,
    url: string | undefined = production,
  ) => {
    let asked: string[] = []
    let get = ((url: string, init: RequestInit) => {
      asked.push(url)
      return answer(init.signal!)
    }) as typeof fetch
    let flags = await updateMode(url, get, () => {}, 5)
    return [...asked, ...flags]
  }
  let status = (status: number) => () =>
    Promise.resolve(new Response('x', { status }))
  let hung = (signal: AbortSignal) =>
    new Promise<Response>((_, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason))
    )
  let immediate = ['--durable-objects-code-update-mode', 'immediate']
  assertEquals(await mode(status(200)), [production])
  assertEquals(await mode(status(403)), [production])
  assertEquals(await mode(status(503)), [production, ...immediate])
  assertEquals(await mode(hung), [production, ...immediate])
  assertEquals(await mode(() => Promise.reject(TypeError('refused'))), [
    production,
    ...immediate,
  ])
  assertEquals(await mode(status(404)), [production])
  assertEquals(await updateMode(undefined, () => Promise.reject(Error())), [])
})

test('only a Wrangler step that changes what serves asks the guard', async () => {
  for (let args of [['deploy', '--dry-run'], ['versions', 'view', 'v1']]) {
    let asked = () => Promise.reject(Error(`${args.join(' ')} asked`))
    let ok = () => Promise.resolve({ code: 0, output: '' })
    assertEquals(await runStep(args, ok, { allowed: asked }), 0)
  }
})

test('a version just put live is failing only when it keeps failing', async () => {
  let asked = async (...answers: number[]) => {
    let get = (() =>
      Promise.resolve(
        new Response(null, { status: answers.shift()! }),
      )) as typeof fetch
    let why = await stillFailing('https://x.test/', {
      get,
      wait: () => Promise.resolve(),
    })
    return [why, answers.length]
  }
  assertEquals(await asked(500, 200, 200), [null, 1])
  assertEquals(await asked(500, 503, 500), ['https://x.test/: 500', 0])
})
