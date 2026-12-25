import type { Lent, MediaReceipt, Request as Asked } from '@yaks/model'
import type { Observation } from '@yaks/outside'
import { equal, test, throws } from '@yaks/testing'
import { providers } from './provider.ts'
import { SOUND_EFFECTS } from './sounds.ts'

test('a sound effect is held at its longest, charged at its length and recovered', async () => {
  // Two seconds of 128 kbps MP3, by its ID3 mark and its size.
  let clip = new Uint8Array(32_000)
  clip.set([0x49, 0x44, 0x33, 4])
  let sent: unknown[] = []
  let status = 200
  let receipts = new Map<string, MediaReceipt>()
  let lent = {
    fetch: (url: string, init: RequestInit) => {
      sent.push([
        url,
        new Headers(init.headers).get('xi-api-key'),
        JSON.parse(String(init.body)),
      ])
      return Promise.resolve(new Response(clip, { status }))
    },
    store: (bytes: Uint8Array, media_type: string) =>
      Promise.resolve({ address: 'a1', media_type, size: bytes.length }),
    receipts: {
      read: (call: string) => Promise.resolve(receipts.get(call)),
      save: (r: MediaReceipt) => Promise.resolve(void receipts.set(r.call, r)),
    },
  } as unknown as Lent
  let { elevenlabs } = providers(lent, { key: 'k1' })
  let req: Asked = {
    model: SOUND_EFFECTS,
    items: [{ kind: 'user', text: 'an anvil' }],
    tools: [],
    call: 'anvil',
  }
  equal(elevenlabs.quote?.(req, 0.05), null)
  equal(elevenlabs.quote?.(req, 1), { dollars: 0.06, tokens: 0 })
  let reply = await elevenlabs(req)
  equal(sent, [[
    'https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_128',
    'k1',
    { text: 'an anvil', model_id: SOUND_EFFECTS },
  ]])
  equal([reply.cost, reply.artifacts?.[0]?.media_type], [0.004, 'audio/mpeg'])
  equal(await elevenlabs.recover?.('anvil'), reply)
  await throws(
    () => elevenlabs({ ...req, input: { duration: 31 } }),
    'A sound duration is 0.5 to 30 seconds',
  )
  equal(sent.length, 1)
  status = 422
  await throws(() => elevenlabs(req), 'refused the sound (HTTP 422)')
  equal(sent.length, 2)
  status = 503
  let kinds: string[] = []
  let watching = {
    ...lent,
    observe: (e: Observation) => void kinds.push(e.kind),
  }
  let down = providers(watching, { key: 'k1' }).elevenlabs
  let error = await throws(() => down(req), 'refused the sound (HTTP 503)')
  equal([(error as { counted?: boolean }).counted, sent.length, kinds], [
    true,
    3,
    ['attempt-failed'],
  ])
})
