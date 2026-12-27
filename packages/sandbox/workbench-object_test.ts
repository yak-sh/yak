// The container's class over a stand-in for the SDK's.
import { clock, equal, test, throws } from '@yaks/testing'
import { answered } from './space.ts'
import { type Box, RESTORING, STATUS_SILENT } from './cloudflare.ts'
import { type Env, type Sdk, workbenchObject } from './workbench-object.ts'

let env = {
  KERNEL: {
    fetch: (req: Request) => Promise.resolve(new Response('kernel ' + req.url)),
    fault: () => Promise.resolve(),
  },
  BLOBS: { get: () => Promise.resolve(null) },
} as unknown as Env
let platform = {
  apex: 'yaks.test',
  carry: (req: Request, _container: string, kernel: Env['KERNEL']) =>
    kernel.fetch(req),
}
class Base {
  constructor(public ctx: unknown, public env: Env) {}
  exec() {}
}
let Workbench = workbenchObject(Base as unknown as Sdk, platform)

test('the SDK finds the class by the name wrangler.toml binds', () => {
  equal((Workbench as unknown as { name: string }).name, 'Workbench')
})

test("a container's calls to the platform and its spaces go to the kernel", async () => {
  let hosts = Workbench.outboundByHost!
  equal(Object.keys(hosts).slice(0, 2), ['yaks.test', '*.yaks.test'])
  let res = await hosts['*.yaks.test'](
    new Request('https://shop.yaks.test/x'),
    env,
    { containerId: 'one' },
  )
  equal(await res.text(), 'kernel https://shop.yaks.test/x')
})

test("a class over another image runs that image's own start command", async () => {
  let ran: string[] = []
  let started: string[] = []
  class Started extends Base {
    execWithSessionToken(command: string) {
      ran.push(command)
      return Promise.resolve({ exitCode: 0, stdout: 'existing', stderr: '' })
    }
    startAndWaitForPorts() {
      return Promise.resolve()
    }
    startProcess(command: string) {
      started.push(command)
      return Promise.resolve({ id: 'warm' })
    }
    renewActivityTimeout() {}
  }
  let Coder = workbenchObject(Started as unknown as Sdk, platform, {
    name: 'Coder',
    start: 'yak-coder-start',
  })
  equal((Coder as unknown as { name: string }).name, 'Coder')
  let storage = {
    get: () => Promise.resolve(undefined),
    put: () => Promise.resolve(),
  }
  let box = new Coder({ id: 'one', storage }, env) as unknown as {
    prepare(): Promise<void>
  }
  await box.prepare()
  equal(ran.at(-1), 'yak-coder-start')
  equal(started, [])
})

test('a failed command keeps its exit and logs without breaking the next command', async () => {
  let processes = new Map<string, { status: string; exitCode: number }>()
  let failed = "set -eu\nprintf 'before failure\\n'\nfalse"
  let next = 'echo next'
  let opts = {
    cwd: '/workspace/repo',
    env: { RUN: 'offline' },
    timeout: 900_000,
    autoCleanup: false,
    processId: 'test-run',
  }
  class Shell extends Base {
    override exec(): never {
      throw new Error('command ran in the persistent shell')
    }
    execWithSessionToken(command: string, session: string) {
      equal(session, '__DISABLE_SESSION__')
      return Promise.resolve(
        command == failed ? { exitCode: 1, stderr: '', stdout: '' } : {
          exitCode: 0,
          stderr: '',
          stdout: command == next ? 'next' : 'existing',
        },
      )
    }
    startProcess(command: string, options: typeof opts, session?: string) {
      equal(session, '__DISABLE_SESSION__')
      equal(options, {
        ...opts,
        processId: command == failed ? opts.processId : 'next',
      })
      processes.set(
        options.processId,
        command == failed
          ? { status: 'failed', exitCode: 1 }
          : { status: 'completed', exitCode: 0 },
      )
      return Promise.resolve({ id: options.processId })
    }
    getProcess(id: string) {
      return Promise.resolve(processes.get(id) ?? null)
    }
    getProcessLogs(id: string) {
      equal(id, opts.processId)
      return Promise.resolve({ stdout: 'before failure', stderr: '' })
    }
    renewActivityTimeout() {}
  }
  let Coder = workbenchObject(Shell as unknown as Sdk, platform, {
    start: 'ready',
  })
  let storage = { get: () => Promise.resolve(undefined) }
  let box = new Coder(
    { id: 'one', storage, container: { running: true } },
    env,
  ) as unknown as Box
  equal(await answered(box, 'startProcess', [failed, opts]), {
    id: opts.processId,
    pid: undefined,
  })
  equal(await answered(box, 'getProcess', [opts.processId]), {
    status: 'failed',
    exitCode: 1,
    pid: undefined,
  })
  equal(await answered(box, 'getProcessLogs', [opts.processId]), {
    stdout: 'before failure',
    stderr: '',
  })
  await answered(box, 'startProcess', [next, { ...opts, processId: 'next' }])
  equal(await answered(box, 'getProcess', ['next']), {
    status: 'completed',
    exitCode: 0,
    pid: undefined,
  })
  equal(await answered(box, 'exec', [failed, opts]), {
    exitCode: 1,
    stdout: '',
    stderr: '',
  })
  equal(await answered(box, 'exec', [next, opts]), {
    exitCode: 0,
    stdout: 'next',
    stderr: '',
  })
})

test('a signed call to a host the class signs goes to the kernel', async () => {
  let Coder = workbenchObject(Base as unknown as Sdk, platform, {
    name: 'Coder',
    signs: ['git.test'],
  })
  let res = await Coder.outboundByHost!['git.test'](
    new Request('https://git.test/r', {
      headers: { authorization: 'Basic x' },
    }),
    env,
    { containerId: 'one' },
  )
  equal(await res.text(), 'kernel https://git.test/r')
  equal(Workbench.outboundByHost!['git.test'], undefined)
})

test('a container that answers no status read holds neither its caller nor later calls', async () => {
  let time = clock()
  let reads: string[] = []
  let silent = (name: string) => {
    reads.push(name)
    return new Promise<never>(() => {})
  }
  class Silent extends Base {
    execWithSessionToken() {
      return Promise.resolve({ exitCode: 0, stdout: 'existing', stderr: '' })
    }
    getProcess() {
      return silent('getProcess')
    }
    listProcesses() {
      return silent('listProcesses')
    }
    killProcess() {
      return Promise.resolve('killed')
    }
    renewActivityTimeout() {}
  }
  let Coder = workbenchObject(Silent as unknown as Sdk, platform, {
    start: 'ready',
    clock: time,
  })
  let storage = { get: () => Promise.resolve(undefined) }
  let box = new Coder(
    { id: 'one', storage, container: { running: true } },
    env,
  ) as unknown as Box & { onActivityExpired(): Promise<void> }
  let given = async (ask: () => Promise<unknown>) => {
    let lost = throws(ask, STATUS_SILENT)
    for (let i = 0; i < 10; i++) await time.advance(1_000)
    await lost
  }
  await given(() => box.getProcess('run'))
  await given(() => box.onActivityExpired())
  equal(reads, ['getProcess', 'getProcess', 'listProcesses', 'listProcesses'])
  equal(await box.killProcess('run'), 'killed')
})

test('a restore outlasting its caller goes on, and the next to ask joins it', async () => {
  let time = clock()
  let starts = 0
  let up = Promise.withResolvers<void>()
  class Slow extends Base {
    execWithSessionToken() {
      return Promise.resolve({ exitCode: 0, stdout: 'existing', stderr: '' })
    }
    startAndWaitForPorts() {
      starts++
      return up.promise
    }
    renewActivityTimeout() {}
  }
  let Coder = workbenchObject(Slow as unknown as Sdk, platform, {
    name: 'Coder',
    start: 'yak-coder-start',
    clock: time,
  })
  let storage = {
    get: () => Promise.resolve(undefined),
    put: () => Promise.resolve(),
  }
  let box = new Coder({ id: 'one', storage }, env) as unknown as {
    prepare(wait?: number): Promise<void>
  }
  let gone = throws(() => box.prepare(40_000), RESTORING)
  await time.advance(40_000)
  await gone
  let again = box.prepare(40_000)
  up.resolve()
  await again
  equal(starts, 1)
})
