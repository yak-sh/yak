// A linked machine's provider over the door's own half, with the containers in
// memory and no network between.
import { clock, equal, test, throws } from '@yaks/testing'
import { mint } from '@yaks/graph'
import { settle } from '@yaks/machine'
import { SandboxReleased } from './provider.ts'
import { answered, type Ask, LINK, spaceSandboxes } from './space.ts'
import { sandboxes } from './testing.ts'

// A Durable Object stub's methods can only be called: `apply` and the rest
// would go to the object as calls of their own.
let stub = <T extends object>(box: T): T =>
  new Proxy(box, {
    get: (of, name) => {
      let method = Reflect.get(of, name)
      return typeof method != 'function' ? method : new Proxy(method, {
        get: (_, inner) => () => {
          throw new TypeError(`the stub has no method ${String(inner)}`)
        },
      })
    },
  })

type Said = {
  value?: unknown
  error?: {
    code: string
    message: string
    saving?: boolean
    restoring?: boolean
  }
}

let linked = (before: (ask: Ask) => Said | void = () => {}) => {
  let box = sandboxes((cmd) => ({ stdout: `ran ${cmd}` }))
  let asked: { ask: Ask; args: unknown[]; link: string | null }[] = []
  let time = clock()
  let send = async (to: URL | RequestInfo, init?: RequestInit) => {
    let url = new URL(String(to))
    let ask = url.searchParams.get('do') as Ask
    let args = JSON.parse(String(init!.body))
    asked.push({ ask, args, link: new Headers(init!.headers).get(LINK) })
    let early = before(ask)
    if (early) return Response.json(early)
    let one = box.WORKBENCH.get(url.searchParams.get('id'))
    if (ask == 'restore') return Response.json({ value: null })
    if (ask == 'destroy') await one.destroy()
    return Response.json({
      value: ask == 'destroy'
        ? null
        : await answered(stub(one) as never, ask, args) ?? null,
    })
  }
  let provider = spaceSandboxes({
    link: 'yak_link_test',
    clock: time,
    fetch: send as typeof fetch,
  })
  return { box, asked, time, provider }
}

test("a machine runs commands and keeps files in its space's sandbox", async () => {
  let { asked, provider } = linked()
  let id = mint()
  let { workspace, root } = await provider.request!({ id })
  equal(root, '/workspace')
  await workspace.write('a.txt', 'hello')
  equal(await workspace.read('a.txt'), 'hello')
  let ran = await workspace.start('ls')
  equal((await settle(workspace, ran))?.exit, { code: 0 })
  equal(await workspace.tail(ran, 5), ['ran ls'])
  let files = []
  for await (let file of provider.export({ id }, ['a.txt'])) files.push(file)
  equal(new TextDecoder().decode(files[0].bytes), 'hello')
  equal(new Set(asked.map((a) => a.link)), new Set(['yak_link_test']))
  // An argument left out stays out, so the SDK's defaults apply.
  equal(asked.find((a) => a.ask == 'readFile')!.args, ['/workspace/a.txt'])
})

test('a call that met a moving sandbox is sent again', async () => {
  let moved = 1
  let { asked, time, provider } = linked(() =>
    moved-- > 0 ? { error: { code: 'moved', message: 'reset' } } : undefined
  )
  let done = provider.request!({ id: mint() })
  await time.advance(500)
  await done
  equal(asked.map((a) => a.ask), ['mkdir', 'mkdir'])
})

test('a refusal reaches the caller at once', async () => {
  let no = (code: string) => () => ({ error: { code, message: `no: ${code}` } })
  let free = linked(no('plan'))
  await throws(() => free.provider.request!({ id: mint() }), 'no: plan')
  equal(free.asked.length, 1)
  let gone = linked(no('released'))
  let error = await gone.provider.request!({ id: mint() }).catch((e) => e)
  equal(error instanceof SandboxReleased, true)
})

test('disposing asks for as long as the files are being saved, then hears a failure', async () => {
  let saving = {
    error: { code: 'timeout', message: 'still saving', saving: true },
  }
  let left = 20
  let slow = linked(() => left-- > 0 ? saving : undefined)
  await slow.provider.dispose({ id: mint() })
  equal(slow.asked.length, 21)
  left = 2
  let lost = linked(() =>
    left-- > 0 ? saving : { error: { code: 'sandbox', message: 'disk gone' } }
  )
  await throws(() => lost.provider.dispose({ id: mint() }), 'disk gone')
  equal(lost.asked.length, 3)
})

test('a command waits out a restore of any length and starts once', async () => {
  let left = 0
  let slow = linked(() =>
    left-- > 0
      ? {
        error: { code: 'timeout', message: 'still restoring', restoring: true },
      }
      : undefined
  )
  let { workspace } = await slow.provider.request!({ id: mint() })
  left = 20
  let ran = await workspace.start('ls')
  equal((await settle(workspace, ran))?.exit, { code: 0 })
  equal(slow.asked.filter((a) => a.ask == 'startProcess').length, 21)
  equal(slow.box.ran.filter((cmd) => cmd == 'ls').length, 1)
})
