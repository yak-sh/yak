import { askOperator } from '@yaks/operator/testing-conversations'
import { assertAlmostEquals, assertEquals, assertRejects } from '@std/assert'
import { toBase64 } from '@yaks/fp'
import { type Comp, mint } from '@yaks/graph'
import { transcript } from '@yaks/session'
import { cleanup, test } from '@yaks/testing'
import { CallError } from '@yaks/tools/errors'
import { NANO_BANANA, PROVIDER } from '@yaks/vertex-ai'
import type { D1Like } from '@yaks/d1'
import { d1 } from '../../packages/d1/testing.ts'
import { keyed } from './platform-keys.ts'
import { vale } from './testing.ts'
import { imageNew } from './operator-images.ts'
import { drain } from '@yaks/operator/operator-drain'
import { hostedOperatorMemory } from './testing.ts'
import { operating } from './operator-lent.ts'

let operatorMemory = await hostedOperatorMemory()

const FLASH = 'gemini-3.5-flash-lite'
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aG7cAAAAASUVORK5CYII='
const TEXT_COST = (9 * 0.30 + 4 * 2.50) / 1e6
const IMAGE_COST = (10 * 1.50 + 1120 * 30) / 1e6

let { privateKey } = await crypto.subtle.generateKey(
  {
    name: 'RSASSA-PKCS1-v1_5',
    modulusLength: 1024,
    publicExponent: Uint8Array.of(1, 0, 1),
    hash: 'SHA-256',
  },
  true,
  ['sign', 'verify'],
)
let account = JSON.stringify({
  type: 'service_account',
  project_id: 'inference-probe',
  client_email: 'vertex@example.test',
  private_key: toBase64(
    new Uint8Array(await crypto.subtle.exportKey('pkcs8', privateKey)),
  ),
})

let sent: string[] = []
let app = await vale(() => ({}), {
  env: {
    VAULT: d1() as unknown as D1Like,
    VAULT_KEY: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))),
    MODEL_FETCH: (input, init) => {
      if (init?.redirect == 'error') {
        throw new TypeError('Workers does not support the error redirect mode')
      }
      let url = new URL(String(input))
      if (url.hostname == 'developers.cloudflare.com') {
        return Promise.resolve(
          new Response(
            String(url).includes('qwen3-embedding')
              ? 'Text Embeddings • Qwen\nContext Window | 8,192 tokens\nUnit Pricing | $0 per M input tokens'
              : 'Context Window | 100,000 tokens\nUnit Pricing | $0.15 per M input tokens, $0.5 per M output tokens, $0.03 per M cached input tokens',
          ),
        )
      }
      if (url.hostname == 'oauth2.googleapis.com') {
        return Promise.resolve(Response.json({
          access_token: 'vertex-probe',
          expires_in: 3600,
        }))
      }
      assertEquals(url.hostname, 'aiplatform.googleapis.com')
      assertEquals(
        new Headers(init?.headers).get('authorization'),
        'Bearer vertex-probe',
      )
      let model = url.pathname.split('/').at(-1)!
      sent.push(model)
      let image = model == `${NANO_BANANA}:generateContent`
      let body = {
        responseId: `probe-${sent.length}`,
        candidates: [{
          finishReason: 'STOP',
          content: {
            parts: image
              ? [{ inlineData: { data: PNG, mimeType: 'image/png' } }]
              : [{ text: 'Gemini answered.' }],
          },
        }],
        usageMetadata: image
          ? {
            promptTokenCount: 10,
            candidatesTokenCount: 1120,
            candidatesTokensDetails: [{ modality: 'IMAGE', tokenCount: 1120 }],
          }
          : { promptTokenCount: 9, candidatesTokenCount: 4 },
      }
      return Promise.resolve(
        image
          ? Response.json(body)
          : new Response(`data: ${JSON.stringify(body)}\n\n`),
      )
    },
  },
})

test('Vertex text and images use the app and Operator space budget', async () => {
  cleanup(app.close)
  let space = await app.spent()
  let [person] = await app.dir.owners(space)
  let store = operatorMemory()
  let env = await keyed(app.env)
  let operator = operating(store, env, {})
  let select = { provider: PROVIDER, model: FLASH }

  let [provider] = await app.read(`.provider.name=${PROVIDER}`)
  assertEquals((provider.provider as Comp).offered, false)
  await assertRejects(
    () => askOperator(operator, { person }, space, { say: 'Hello' }, select),
    CallError,
    `no available ${PROVIDER} provider`,
  )

  app.env.GOOGLE_VERTEX_SERVICE_ACCOUNT = account
  let direct = await app.run({
    model: FLASH,
    input: { prompt: 'Hello', max_tokens: 16 },
  })
  assertEquals(direct.status, 200)
  assertEquals(direct.said.response, 'Gemini answered.')
  assertAlmostEquals((await app.spent()).meter!.models, TEXT_COST, 1e-9)

  // A store opened before Vertex was shipped has no provider row for it.
  let removed = await app.kernel('/apply', [{
    entity: provider.entity,
    provider: null,
    doc: { title: 'Provider fixture' },
  }])
  assertEquals(removed.status, 200, await removed.text())
  assertEquals(await app.read(`.provider.name=${PROVIDER}`), [])
  let session = mint()
  let asked = await app.send('/apply', [
    { entity: { eid: session }, session: {} },
    {
      entity: { eid: '$line' },
      entry: { session },
      content: { body: 'Draw an empty cup' },
      using: { provider: provider.entity.eid, model: NANO_BANANA },
    },
  ])
  assertEquals(asked.status, 200, await asked.text())
  await app.settled()
  let [image] = await app.read(
    `.entry.session=${session} .attachment .output&*`,
  )
  let artifact = (image.attachment as Comp).artifact
  let [body] = await app.read(`.entity.eid=${artifact} .artifact`)
  assertEquals((body.artifact as Comp).media_type, 'image/png')
  let [available] = await app.read(`.provider.name=${PROVIDER}`)
  assertEquals((available.provider as Comp).offered, true)
  assertAlmostEquals(
    (await app.spent()).meter!.models,
    TEXT_COST + IMAGE_COST,
    1e-9,
  )

  let turn = await askOperator(
    operator,
    { person },
    space,
    { say: 'Hello' },
    select,
  )
  await drain(store)
  let rows = await transcript(store.g, turn.session)
  assertEquals(
    rows.some((row) =>
      (row.content as Comp | undefined)?.body == 'Gemini answered.'
    ),
    true,
  )
  let call = { entity: { eid: mint() }, entry: { session: turn.session } }
  await store.g.apply([call], { trusted: true })
  let imageTool = imageNew(env, space, store, person)
  let said = await imageTool.run({ model: NANO_BANANA, prompt: 'A blue cup' }, {
    session: turn.session,
    call,
    entries: () => Promise.resolve([]),
  })
  assertEquals(String(said).includes(`with ${NANO_BANANA}`), true)
  assertEquals(sent, [
    `${FLASH}:streamGenerateContent`,
    `${NANO_BANANA}:generateContent`,
    `${FLASH}:streamGenerateContent`,
    `${NANO_BANANA}:generateContent`,
  ])
  assertAlmostEquals(
    (await app.spent()).meter!.models,
    2 * (TEXT_COST + IMAGE_COST),
    1e-9,
  )
})
