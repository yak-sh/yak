// The container's class over a stand-in for the SDK's.
import { equal, test } from '@yaks/testing'
import { answered } from './space.ts'
import type { Box } from './cloudflare.ts'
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
let fetched: unknown[] = []
class Base {
  constructor(public ctx: unknown, public env: Env) {}
  exec() {}
  containerFetch(...args: unknown[]) {
    fetched.push(args)
    return Promise.resolve(new Response('container'))
  }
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

test("a request that asks no process's status reaches the container as sent", async () => {
  let box = new Workbench({ id: 'one', storage: {} }, env)
  let args = ['http://localhost/api/ping', { method: 'GET' }, 3000] as const
  equal(await (await box.containerFetch(...args)).text(), 'container')
  equal(fetched, [[...args]])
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
