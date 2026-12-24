// The container's class over a stand-in for the SDK's.
import { equal, test } from '@yaks/testing'
import { type Env, type Sdk, workbenchObject } from './workbench-object.ts'

let env = {
  APEX: 'yaks.test',
  KERNEL: {
    fetch: (req: Request) => Promise.resolve(new Response('kernel ' + req.url)),
    fault: () => Promise.resolve(),
  },
  BLOBS: { get: () => Promise.resolve(null) },
} as unknown as Env
let fetched: unknown[] = []
class Base {
  constructor(public ctx: unknown, public env: Env) {}
  exec() {}
  containerFetch(...args: unknown[]) {
    fetched.push(args)
    return Promise.resolve(new Response('container'))
  }
}
let Workbench = workbenchObject(Base as unknown as Sdk, env)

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
    override exec(command?: string) {
      ran.push(command!)
      return Promise.resolve({ exitCode: 0, stdout: 'existing', stderr: '' })
    }
    startAndWaitForPorts() {
      return Promise.resolve()
    }
    startProcess(command: string) {
      started.push(command)
      return Promise.resolve()
    }
    renewActivityTimeout() {}
  }
  let Coder = workbenchObject(Started as unknown as Sdk, env, {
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
