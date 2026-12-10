// The room's worker over an in-memory store with Highpass's own words: a
// host opens a room, a friend joins from the link, and the party's actions
// land as turn rows only through the rules.
import { client } from '@yaks/client'
import type { Bundle } from '@yaks/graph'
import { docs } from '@yaks/game/vocab'
import { equal, ok, test } from '@yaks/testing'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import worker from './worker.ts'
import { line, replay, turnsOf } from './rules.ts'

let words = JSON.parse(
  await Deno.readTextFile(new URL('./vocab.json', import.meta.url)),
) as VocabDoc
let vocab = [...docs, words]
let store = client(loadVocab(vocab))
let env = {
  APP: {
    fetch: async (path: string, init?: RequestInit): Promise<Response> => {
      if (path === '/apply') {
        try {
          return Response.json(
            await store.mutate(JSON.parse(init?.body as string).entities),
          )
        } catch (error) {
          if (!(error instanceof Error) || error.name !== 'Stale') throw error
          return Response.json({ error: 'Stale', message: error.message }, {
            status: 409,
          })
        }
      }
      if (path === '/vocab.json') return Response.json(vocab)
      let q = new URL(path, 'https://store.test').searchParams.get('q')!
      return Response.json(store.read(q))
    },
  },
  FILES: { fetch: () => Promise.resolve(new Response('page')) },
}
let ask = (who: string, path: string, body?: unknown) =>
  worker.fetch(
    new Request('https://yourname.yaks.app/highpass/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'x-yak-app': 'highpass',
        'x-yak-via': who,
        ...(who === 'jeff' ? { 'x-yak-role': 'owner' } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    env,
  )

let hosted = await (await ask('jeff', 'rooms', {})).json() as {
  room: string
  invite: string
}
let at = `rooms/${hosted.room}/`
let state = () =>
  replay(hosted.room, turnsOf(store.read(line(hosted.room)) as Bundle[]))

test('the invitation page is the game itself', async () => {
  equal(await (await ask('matt', `room?room=${hosted.room}`)).text(), 'page')
})

test('a friend joins from the link and the party sets out together', async () => {
  equal((await ask('matt', at + 'join', { invite: hosted.invite })).status, 200)
  equal(
    (await ask('jeff', at + 'action', {
      kind: 'pick',
      cls: 'guide',
      name: 'Mira',
    })).status,
    204,
  )
  equal(
    (await ask('matt', at + 'action', {
      kind: 'pick',
      cls: 'runner',
      name: 'Jun',
    })).status,
    204,
  )
  let refused = await ask('matt', at + 'action', {
    kind: 'pick',
    cls: 'runner',
  })
  equal(refused.status, 409)
  ok((await refused.json()).message.includes('already has a Runner'))
  equal((await ask('matt', at + 'action', { kind: 'start' })).status, 204)
  let s = state()
  equal(s.phase, 'travel')
  equal(s.heroes.map((h) => h.name), ['Mira', 'Jun'])
  ok(s.pace, 'Mira’s Pace roll is already on the table')
})

test('a stranger without the invitation reads nothing', async () => {
  equal((await ask('eve', at + 'query')).status, 403)
  equal((await ask('eve', at + 'action', { kind: 'end' })).status, 403)
})

test('only the hero’s seat takes the turn', async () => {
  equal((await ask('matt', at + 'action', { kind: 'end' })).status, 409)
  equal((await ask('jeff', at + 'action', { kind: 'camp' })).status, 204)
  equal(state().active, 1)
})
