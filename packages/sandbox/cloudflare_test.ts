// A Cloudflare namespace chooses its deployed image. Unsupported request
// inputs must fail before any RPC can create a container with the wrong data.
import { clock, equal, test, throws } from '@yaks/testing'
import { type Bundle, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { kernelDoc } from '@yaks/kernel'
import { machineOperations } from '@yaks/machine/tools'
import { sandboxDoc } from './vocab.ts'
import { sandboxes } from './testing.ts'
import {
  admitted,
  type Box,
  cloudflareProvider,
  HELD,
  hold,
  holdLinked,
  holds,
  lending,
  POOL_BUSY,
  slept,
  STATUS_SILENT,
  statusRead,
} from './cloudflare.ts'

let full = () =>
  new Error(
    'Maximum number of running container instances exceeded. Try again later, or try configuring a higher value for max_instances',
  )

test('a silent status read is asked again, then given up on', async () => {
  let time = clock()
  let asked = 0
  let silent = () => new Promise<null>(() => {})
  let said = statusRead(
    () => ++asked == 2 ? Promise.resolve(null) : silent(),
    time,
  )
  await time.advance(5_000)
  // A process the container does not know is an answer, not a silence.
  equal(await said, null)
  equal(asked, 2)
  let lost = throws(() => statusRead(silent, time), STATUS_SILENT)
  await time.advance(5_000)
  await time.advance(5_000)
  await lost
  equal(time.pending(), 0)
})

test("a status read's own error is thrown at once", async () => {
  let time = clock()
  let asked = 0
  await throws(
    () => statusRead(() => (asked++, Promise.reject(new Error('gone'))), time),
    'gone',
  )
  equal([asked, time.pending()], [1, 0])
})

test('a full pool waits for a slot before the workspace operation runs', async () => {
  let time = clock()
  let free = false
  let commands = 0
  let done = admitted(() => {
    if (!free) throw new Error('startup failed', { cause: full() })
  }, time).then(() => commands++)
  await time.advance(2_000)
  equal(commands, 0)
  free = true
  await time.advance(2_000)
  await done
  equal(commands, 1)
})

test('a pool that stays full answers with a retryable busy message', async () => {
  let time = clock()
  let done = throws(
    () =>
      admitted(() => {
        throw full()
      }, time),
    POOL_BUSY,
  )
  await time.advance(90_000)
  await done
  equal(time.pending(), 0)
})

test('an unrelated startup failure is passed through without waiting', async () => {
  let time = clock()
  await throws(
    () =>
      admitted(() => {
        throw new Error('missing sandbox image')
      }, time),
    'missing sandbox image',
  )
  equal(time.pending(), 0)
})

test('an export waits for its workbench to take the new stream RPC', async () => {
  let time = clock()
  let box = sandboxes().WORKBENCH
  let arrived = Promise.withResolvers<void>()
  let paths: string[] = []
  let provider = cloudflareProvider({
    ...box,
    get: (name) => ({
      ...box.get(name),
      readBytes: (path) => {
        paths.push(path)
        if (paths.length == 1) {
          arrived.resolve()
          return Promise.reject(
            new TypeError(
              'The RPC receiver does not implement the method "readBytes".',
            ),
          )
        }
        return Promise.resolve({
          stream: new Blob(['hello']).stream(),
          size: 5,
        })
      },
    }),
  }, { ephemeral: true, clock: time })
  let reading = provider.open({ id: 'test' }, 'letter.txt')
  await arrived.promise
  await time.advance(10_000)
  equal(await new Response((await reading).stream).text(), 'hello')
  equal(paths, ['/workspace/letter.txt', '/workspace/letter.txt'])
})

test('a retried start reads its process after an acknowledgement is lost', async () => {
  let command = 'write once'
  let sandbox = sandboxes()
  let ns = sandbox.WORKBENCH
  let provider = cloudflareProvider({
    ...ns,
    get: (name) => {
      let box = ns.get(String(name))
      return {
        ...box,
        startProcess: async (...args) => {
          await box.startProcess(...args)
          throw new Error('lost connection')
        },
      }
    },
  }, {
    ephemeral: true,
    retry: async (send) => {
      try {
        return await send()
      } catch {
        return await send()
      }
    },
  })
  let { workspace } = await provider.connect({ id: 'workbench' })
  equal(await workspace.start(command, undefined, 'ask'), 'ask')
  equal(sandbox.ran, [command])
})

test('a relative path is a file of the working directory, for calls and commands alike', async () => {
  let sandbox = sandboxes()
  let ns = sandbox.WORKBENCH
  let cwds: unknown[] = []
  let provider = cloudflareProvider({
    ...ns,
    get: (id) => {
      let box = ns.get(String(id))
      return {
        ...box,
        startProcess: (command, opts) => {
          cwds.push(opts?.cwd)
          return box.startProcess(command, opts)
        },
      }
    },
  }, { ephemeral: true })
  let { workspace } = await provider.connect({ id: 'workbench' })
  await workspace.write('jobs/a/input.json', '{}')
  equal([...sandbox.files.keys()], ['/workspace/jobs/a/input.json'])
  equal(await workspace.read('jobs/a/input.json'), '{}')
  await workspace.start('make', 'jobs/a')
  equal(cwds, ['/workspace/jobs/a'])
})

let stopping = async (
  error: Error,
  after: Awaited<ReturnType<Box['getProcess']>>,
) => {
  let ns = sandboxes().WORKBENCH
  let kills = 0
  let provider = cloudflareProvider({
    ...ns,
    get: (id) => ({
      ...ns.get(String(id)),
      getProcess: () =>
        Promise.resolve(
          kills ? after : { pid: 123, status: 'running' },
        ),
      killProcess: () => {
        kills++
        return Promise.reject(error)
      },
    }),
  }, { ephemeral: true })
  let { workspace } = await provider.connect({ id: 'workbench' })
  return {
    stop: () =>
      machineOperations(workspace).stop({ process: 'build', grace: 0 }),
    kills: () => kills,
  }
}

let completed = (id: string) =>
  `Command '${id}' not found or already completed in session 'sandbox-default'`

for (let remote of [false, true]) {
  test(`Cloudflare stop returns the exit when completion races the ${remote ? 'remote' : 'local'} kill`, async () => {
    let error = remote
      ? Object.assign(
        new Error(`CommandNotFoundError: ${completed('build')}`),
        {
          remote: true,
        },
      )
      : Object.assign(new Error(completed('build')), {
        name: 'CommandNotFoundError',
      })
    let { stop, kills } = await stopping(error, {
      pid: 123,
      status: 'failed',
      exitCode: 7,
    })
    equal(await stop(), {
      body: 'process build exited 7',
      value: { process: 'build', pid: 123, exit: { code: 7 } },
    })
    equal(kills(), 1)
  })
}

test('Cloudflare stop reports a process that disappears during the kill', async () => {
  let { stop, kills } = await stopping(
    new Error(`CommandNotFoundError: ${completed('build')}`),
    null,
  )
  equal(await stop(), { body: 'no such process: build' })
  equal(kills(), 1)
})

test('Cloudflare stop still throws when the process is active or the kill fails for another reason', async () => {
  let exited = { status: 'completed', exitCode: 0 }
  for (
    let [error, after] of [
      [new Error(`CommandNotFoundError: ${completed('build')}`), {
        status: 'running',
      }],
      [new Error(`CommandNotFoundError: ${completed('other')}`), exited],
      [new Error('connection lost'), exited],
    ] as const
  ) {
    let { stop } = await stopping(error, after)
    equal(await throws(stop, error.message), error)
  }
})

// Bug 27712ac6: on a full disk the container forgets a command as it ends, and
// reading its output threw away the whole answer.
let forgetting = async (error: Error, exitCode?: number) => {
  let ns = sandboxes().WORKBENCH
  let provider = cloudflareProvider({
    ...ns,
    get: (id) => ({
      ...ns.get(String(id)),
      getProcess: () =>
        Promise.resolve(
          exitCode == null ? null : { pid: 7, status: 'failed', exitCode },
        ),
      getProcessLogs: () => Promise.reject(error),
    }),
  }, { ephemeral: true })
  let { workspace } = await provider.connect({ id: 'workbench' })
  return () =>
    machineOperations(workspace, { call: 'build' }).shell({ command: 'make' })
}
let FORGOT =
  'The sandbox kept no output for this command. Its disk may be full: check with df -h.'

test('Cloudflare shell still answers when the container forgot the command', async () => {
  let remote = new Error('ProcessNotFoundError: Process build not found')
  let local = Object.assign(new Error('Process build not found'), {
    name: 'ProcessNotFoundError',
  })
  for (let error of [remote, local]) {
    equal(
      (await (await forgetting(error, 1))()).body,
      [
        'process build exited 1',
        FORGOT,
      ].join('\n'),
    )
    equal(
      (await (await forgetting(error))()).body,
      [
        'process build start unconfirmed — inspect before retrying',
        FORGOT,
      ].join('\n'),
    )
  }
})

test('Cloudflare shell still throws when the output fails for another reason', async () => {
  for (
    let message of [
      'ProcessNotFoundError: Process other not found',
      'connection lost',
    ]
  ) {
    let error = new Error(message)
    equal(await throws(await forgetting(error, 1), message), error)
  }
})

test('Cloudflare refuses unsupported provenance, images and existing addresses without RPC', async () => {
  let calls = 0
  let provider = cloudflareProvider({
    idFromName: (name) => name,
    get: () => {
      calls++
      return {} as Box
    },
  })
  for (
    let request of [{ id: 'a', from: 'commit' }, { id: 'a', image: 'image' }]
  ) {
    let refused = false
    try {
      await provider.request!(request)
    } catch {
      refused = true
    }
    equal(refused, true)
  }
  let refused = false
  try {
    await provider.connect({ id: 'a', address: 'remote' })
  } catch {
    refused = true
  }
  equal(refused, true)
  equal(calls, 0)
})

// Test storage implements the same durable callback seam without container I/O.
test('Cloudflare lifecycle refuses missing storage and never recreates disposed or lost storage', async () => {
  let state: 'provisioning' | 'ready' | 'disposing' | 'released' | undefined
  let status = 'healthy'
  let creates = 0
  let destroys = 0
  let box = {
    mkdir: () => {
      creates++
      return Promise.resolve()
    },
    getState: () => Promise.resolve({ status }),
    destroy: () => {
      destroys++
      return Promise.resolve()
    },
  } as unknown as Box
  let ns = { idFromName: (id: string) => id, get: () => box }
  let provider = cloudflareProvider(ns, {
    trash: async (_ref, box) => {
      await box.destroy()
    },
    lifecycle: {
      locked: async (_id, act) =>
        await act({
          state,
          save: (next) => {
            state = next
            return Promise.resolve()
          },
        }),
    },
  })
  let ref = { id: 'durable' }
  await throws(() => cloudflareProvider(ns).request!(ref), 'lifecycle storage')
  await throws(() => provider.connect(ref), 'not ready')
  await provider.request!(ref)
  let stale = await provider.connect(ref)
  equal((await provider.connect(ref)).root, '/workspace')
  await provider.request!(ref)
  equal(creates, 1)
  status = 'stopped'
  await throws(() => provider.connect(ref), 'refusing recreation')
  await throws(() => provider.request!(ref), 'refusing recreation')
  equal(creates, 1)
  await provider.dispose(ref)
  await provider.dispose(ref)
  equal(destroys, 1)
  await throws(() => stale.workspace.read('file'), 'disposed')
  await throws(() => stale.workspace.start('echo recreate'), 'disposed')
  await throws(() => provider.exec(ref, 'true'), 'disposed')
  await throws(async () => {
    for await (
      let _ of provider.export(ref, ['file'])
    ) { /* must refuse before yielding */ }
  }, 'disposed')
  await throws(() => provider.request!(ref), 'disposed')
  await throws(() => provider.connect(ref), 'disposed')
  equal(creates, 1)
})

// Who is awake in a group is its `lent` rows, in whatever store keeps them.
let [GROUP, OTHER, ADA, BOB] = ['a', 'b', 'c', 'd'].map((n) =>
  `a0000000-0000-4000-8000-00000000000${n}`
)
let lend = async () => {
  let vocab = loadVocab([kernelDoc, sandboxDoc])
  let store = graph({ storage: ram(vocab), vocab })
  await store.apply(
    [GROUP, OTHER, ADA, BOB].map((eid) => ({ entity: { eid }, opened: {} })),
  )
  return store
}

test('a group holds as many sandboxes awake as it allows, and each sleeps after its hold', async () => {
  let store = await lend(), now = Date.now()
  equal(await hold(store, GROUP, ADA, 1, now), { held: true })
  equal(await hold(store, GROUP, BOB, 1, now), { held: false, awake: 1 })
  equal(await hold(store, GROUP, BOB, 2, now), { held: true })
  equal(await hold(store, OTHER, BOB, 1, now), { held: true })
  let later = now + (HELD + 1) * 1000
  equal(await hold(store, GROUP, ADA, 1, later), { held: true })
  await slept(store, GROUP, ADA)
  equal(await hold(store, GROUP, BOB, 1, now), { held: true })
  // Asleep, a sandbox is still lent: the group's erasure finds it.
  equal((await lending(store, GROUP)).map((l) => l.to).sort(), [ADA, BOB])
})

test('a hold is written again only once half of it is spent', async () => {
  let store = await lend(), now = Date.now(), writes = 0
  let counted = {
    read: store.read,
    apply: (b: Bundle[]) => (writes++, store.apply(b)),
  }
  await hold(counted, GROUP, ADA, 1, now)
  await hold(counted, GROUP, ADA, 1, now + (HELD / 2 - 1) * 1000)
  equal(writes, 1)
  await hold(counted, GROUP, ADA, 1, now + HELD / 2 * 1000)
  equal(writes, 2)
})

// Bug 860dea81: every sandbox call read the group's lent rows before its
// command, and a stalled directory read held the call for 1.5 s.
test('a hold this host made with more than half of it left reads nothing', async () => {
  let store = await lend(), now = Date.now(), reads = 0
  let read = store.read
  let counted = {
    read: (...line: Parameters<typeof read>) => (reads++, read(...line)),
    apply: store.apply,
  }
  let known = holds()
  equal(await hold(counted, GROUP, ADA, 1, now, known), { held: true })
  equal(reads, 1)
  equal(await hold(counted, GROUP, ADA, 1, now + 10_000, known), { held: true })
  equal(reads, 1)
  // Bob is still refused: the place is Ada's, as the store says.
  equal(await hold(counted, GROUP, BOB, 1, now, known), {
    held: false,
    awake: 1,
  })
  // Half spent, the store is read and the row written again.
  equal(await hold(counted, GROUP, ADA, 1, now + HELD / 2 * 1000, known), {
    held: true,
  })
  equal(reads, 3)
  await slept(counted, GROUP, ADA, known)
  equal(await hold(counted, GROUP, ADA, 1, now + HELD / 2 * 1000, known), {
    held: true,
  })
  equal(reads, 4)
})

test('Cloudflare disposal without recoverable trash leaves the writable container intact', async () => {
  let destroyed = false
  let ns = {
    idFromName: (id: string) => id,
    get: () => ({
      destroy: () => {
        destroyed = true
        return Promise.resolve()
      },
    } as unknown as Box),
  }
  await throws(
    () => cloudflareProvider(ns, { ephemeral: true }).dispose({ id: 'draft' }),
    'recoverable trash',
  )
  equal(destroyed, false)
})

test('Cloudflare sends a workspace call once, the object preparing its own storage', async () => {
  let calls: string[] = []
  let box = new Proxy({}, {
    get: (_, name) => (path: string) => {
      calls.push(`${String(name)} ${path}`)
      return Promise.resolve({ content: 'retained edit' })
    },
  }) as unknown as Box
  let provider = cloudflareProvider(
    { idFromName: (id) => id, get: () => box },
    { ephemeral: true },
  )
  let { workspace } = await provider.connect({ id: 'draft' })
  equal(await workspace.read('draft'), 'retained edit')
  await workspace.write('/workspace/a/b', 'x')
  equal(calls, [
    'readFile /workspace/draft',
    'mkdir /workspace/a',
    'writeFile /workspace/a/b',
  ])
})

test('simultaneous machine holds cannot both take the last pool place', async () => {
  let store = await lend()
  let limits = { group: 2, pool: 1, seconds: HELD }
  let now = Date.now()
  let results = await Promise.all(
    [ADA, BOB].map((to) =>
      holdLinked(store, { within: GROUP, to, link: OTHER }, limits, now)
    ),
  )
  equal(results.filter((r) => r == 'pool').length, 1)
  equal((await lending(store, GROUP)).length, 1)
})
