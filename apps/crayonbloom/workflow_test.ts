// The drawing workflow on the platform in memory, from the app's own
// vocab.json, seed.json and worker.ts: a parent's ask is briefed by its step's
// call, the builder draws the page, and the next step's call keeps the take.
// The image provider and the app's blob doors are stand-ins.
import { assertEquals } from '@std/assert'
import { cleanup, test, until } from '@yaks/testing'
import type { Bundle, Comp } from '@yaks/graph'
import type { D1Like } from '@yaks/d1'
import type { Dispatch } from '@yaks/platform/door'
import { commands, parseTools } from '@yaks/tools/declared'
import { toolRow } from '@yaks/tools/result'
import { d1 } from '../../packages/d1/testing.ts'
import { declared } from '../../workers/yak/directory-fixture.ts'
import { vale } from '../../workers/yak/models-probe.ts'
import { stated } from '../../workers/yak/vocab.ts'
import manifest from './vocab.json' with { type: 'json' }
import seed from './seed.json' with { type: 'json' }
import { fetchApp } from './worker.ts'

let ADA = 'a0000000-0000-4000-8000-0000000000ad'
let png =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aG7cAAAAASUVORK5CYII='

test('a parent’s ask is briefed, drawn and kept by the workflow’s steps', async () => {
  let prompts: string[] = []
  let p = await vale(() => ({}), {
    deploy: false,
    env: {
      OPENAI_API_KEY: 'fixture-only',
      VAULT: d1() as unknown as D1Like,
      VAULT_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))),
      MODEL_FETCH: async (url, init) => {
        if (!init?.body) {
          return new Response(
            'Context Window | 100,000 tokens\nUnit Pricing | $0.15 per M input tokens, $0.5 per M output tokens',
          )
        }
        let body = await new Request(url, init).json()
        prompts.push(body.prompt)
        return Response.json({
          data: [{ b64_json: png }],
          usage: {
            input_tokens_details: { text_tokens: 10, image_tokens: 0 },
            output_tokens: 10,
          },
        })
      },
    },
  })
  cleanup(p.close)
  let space = (await p.dir.space('ada'))!
  await p.dir.apply({
    entities: [{ entity: { eid: p.app.eid }, app: { worker: 'worker.js' } }],
  }, { 'x-yak-role': 'owner', 'x-yak-kernel': '1' })
  let app = (await p.dir.app(space, 'vale'))!
  // Room for an image in the space's model budget.
  await p.dir.stamp({
    entities: [{ entity: { eid: space.eid }, budget: { dollars: 20 } }],
  }, { 'x-yak-role': 'owner' })
  let doc = stated(
    JSON.stringify(manifest),
    'vocab.json',
    Deno.readTextFileSync(new URL('./package.json', import.meta.url)),
  )
  let tools = parseTools(manifest, [])
  let send = async (path: string, body: unknown) => {
    let res = await p.kernel(path, body)
    assertEquals(res.status, 200, await res.text())
  }
  await send('/vocab', doc)
  await send('/tools', tools)
  await send('/apply', commands(tools).map(toolRow))
  await declared(p.env, space, app, { vocab: doc, tools })
  await send('/apply', seed)

  // The app's own /api/ as its worker reaches it: the store, as the app, and
  // stand-ins for its blobs.
  let store = p.env.STORE.get(p.env.STORE.idFromName('ada/vale'))
  let api = {
    fetch: async (path: string, init?: RequestInit) => {
      if (path.startsWith('/blob/')) {
        return new Response(Uint8Array.fromBase64(png), {
          headers: { 'content-type': 'image/png' },
        })
      }
      if (path.startsWith('/pay/artifacts')) {
        return Response.json({ eid: 'a'.repeat(64) })
      }
      // The app's /api/ door hands the store the bundles a write names.
      let body = path == '/apply'
        ? JSON.stringify(JSON.parse(String(init!.body)).entities)
        : init?.body
      return await store.fetch(
        new Request('http://store' + path, {
          ...init,
          body,
          headers: {
            'x-store': 'ada/vale',
            'x-yak-app': p.app.eid,
            'x-yak-access': 'public',
            'x-yak-policy': String(p.app.policy),
            'x-yak-person': p.app.eid,
            'x-yak-role': 'editor',
          },
        }),
      )
    },
  }
  let down = false
  p.env.DISPATCH = {
    get: () => ({
      fetch: (req: Request) =>
        down
          ? Promise.resolve(new Response('down', { status: 500 }))
          : fetchApp(req, { APP: api, STORE: api, FILES: api }),
    }),
  } as Dispatch

  let style = crypto.randomUUID(),
    book = crypto.randomUUID(),
    page = crypto.randomUUID()
  await send('/apply', [
    {
      entity: { eid: crypto.randomUUID() },
      coloring_runtime: {
        preview: false,
      },
    },
    {
      entity: { eid: style },
      doc: { title: 'Woodcut' },
      coloring_style: { prompt_modifier: 'Carved outlines.' },
    },
    {
      entity: { eid: book },
      doc: { title: 'Cookie dragon', body: '' },
      coloring_book: {
        owner: ADA,
        prompt: 'A dragon who bakes cookies',
        age: '4-8',
        style,
        character: '',
        mode: 'free',
        personalization: '',
        dedication: '',
      },
    },
    {
      entity: { eid: page },
      coloring_page: {
        book,
        position: 1,
        prompt: 'A dragon rolling out dough',
        caption: '',
        activity: '',
        seed: 1,
      },
    },
  ])
  let press = (action: string, body: Record<string, unknown>) =>
    fetchApp(
      new Request('https://crayonbloom.test/studio/' + action, {
        method: 'POST',
        headers: { 'x-yak-person': ADA, 'x-yak-mount': '/' },
        body: JSON.stringify({ id: book, ...body }),
      }),
      { APP: api, STORE: api, FILES: api },
    )
  // The studio's Draw button: the parent's request only saves the ask.
  let drew = await press('draw', {})
  assertEquals((await drew.json()).pages[0].page_drawing, true)
  assertEquals(prompts, [])

  let rows = async (q: string): Promise<Bundle[]> => {
    await p.socket.alarm()
    await p.settled()
    return await p.read(q)
  }
  let [kept] = await until(async () => {
    let found = await rows(`.entity.eid=${page}&?artwork`)
    return found[0]?.artwork ? found : null
  }, { label: 'the drawn page kept' })
  assertEquals((kept.artwork as Comp).blob, 'a'.repeat(64))
  assertEquals(prompts.length, 1)
  assertEquals(prompts[0].includes('A dragon rolling out dough'), true)
  assertEquals((await p.read(`.entity.eid=${book}&.draw_ask`)).length, 0)

  // A check's take holds a verdict and no picture, so one step acts on it.
  let build = crypto.randomUUID(), take = crypto.randomUUID()
  await send('/apply', [{
    entity: { eid: page },
    scene_review: { book, image: 'a'.repeat(64), prompt: 'Check it' },
  }])
  await send('/apply', [
    { entity: { eid: build }, build: { for: page, inputs: 'check' } },
    { entity: { eid: take }, built: { build, inputs: 'check' } },
  ])
  let asked = async () =>
    (await rows('.call&?call')).filter((row) =>
      (row.call as { args?: { take?: string } }).args?.take == take
    )
  await until(async () => (await asked()).length, { label: 'the check read' })
  for (let i = 0; i < 4; i++) await rows('.step_due')
  assertEquals((await asked()).length, 1)

  // A brief the worker cannot answer tells the parent to draw again.
  down = true
  assertEquals((await press('retry', { page })).status, 200)
  await until(async () => {
    let [row] = await rows(`.entity.eid=${book}&?draw_ask`)
    return (row.draw_ask as Comp | undefined)?.error
  }, { label: 'the parent told to draw again' })
})
