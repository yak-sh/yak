// A store's builder runs its shell job in the app's own sandbox.
import { assertEquals, assertStringIncludes } from '@std/assert'
import { type Bundle, type Comp, mint } from '@yaks/graph'
import { SHELL } from '@yaks/builders/shell'
import { monthOf } from '@yaks/platform/meter'
import { POOL_BUSY } from '@yaks/sandbox/cloudflare'
import { test } from '@yaks/testing'
import { toolEid } from '@yaks/tools'
import { sandboxes } from '../../packages/sandbox/testing.ts'
import { vale } from './models-probe.ts'

// Each app has a sandbox whose `compile` upper-cases the row it was given.
let shop = async (full = false) => {
  let box = sandboxes((cmd) => {
    let of = (end: string) =>
      [...box.files].find(([path]) => path.endsWith(end))
    if (cmd == 'compile') {
      let [path, text] = of('/input.json')!
      let binding = JSON.parse(text)
      let [, source] = of('/src/main')!
      box.files.set(
        path.replace('input.json', 'outputs.json'),
        JSON.stringify({
          outputs: [{
            slot: 'out',
            inputs: [binding.entities[0]],
            components: { doc: { body: source.toUpperCase() } },
          }],
        }),
      )
    } else if (cmd.includes('stat -L -c %s')) {
      return { stdout: String(of('/outputs.json')![1].length) }
    }
  })
  let get = (id: unknown) => {
    let made = box.WORKBENCH.get(id)
    if (full) made.mkdir = () => Promise.reject(new Error(POOL_BUSY))
    return made
  }
  let app = await vale(() => ({}), {
    deploy: false,
    env: { WORKBENCH: { ...box.WORKBENCH, get } },
  })
  return { box, app }
}
let build = async ({ app }: Awaited<ReturnType<typeof shop>>) => {
  let source = mint()
  let rows: Bundle[] = [
    { entity: { eid: source }, doc: { title: 'Source', body: 'hello' } },
    {
      entity: { eid: mint() },
      builder: {
        query: '$s .doc.title=Source, doc.body=$source',
        to: toolEid(SHELL),
        immediate: true,
      },
      shell_job: { command: 'compile', files: { 'src/main': '$source' } },
    },
  ]
  let res = await app.send('/apply', rows)
  assertEquals(res.status, 200, await res.text())
  await app.settled()
  let [made] = await app.read(`.build.for=${source}&*`)
  return made
}

let ready = await shop()
let spent = await shop()
await spent.app.dir.stamp({
  entities: [{
    entity: { eid: (await spent.app.spent()).eid },
    meter: { month: monthOf(new Date()), seconds: 10_000_000 },
  }],
}, { 'x-yak-role': 'owner' })
let crowded = await shop(true)

test('a builder wearing a shell job builds a row in the app sandbox', async () => {
  let made = await build(ready)
  assertEquals(made.failed, undefined)
  let [out] = await ready.app.read(
    `.built.build=${made.entity.eid}&.built.current=true&*`,
  )
  assertEquals((out.doc as Comp).body, 'HELLO')
})

test('a space out of seconds fails the build with the refusal, and starts no container', async () => {
  let made = await build(spent)
  assertStringIncludes(String((made.failed as Comp).reason), 'compute')
  assertEquals(spent.box.ran, [])
  assertEquals(spent.box.alive.size, 0)
})

test('a full pool keeps the build waiting and charges the space nothing', async () => {
  let made = await build(crowded)
  assertEquals(made.failed, undefined)
  assertEquals((await crowded.app.spent()).meter?.seconds ?? 0, 0)
})
