import { equal, test } from '@yaks/testing'
import {
  CHANNEL,
  joined,
  NEWS,
  newsBlock,
  newsDoor,
  newsOf,
  type Teller,
} from './platform-news.ts'

// A space `ada` with apps `album` and `shop`, whose Operator and row record
// what the door asks of them.
let teller = (
  space: { trashed?: unknown; news?: string | null } = {},
  owned = true,
) => {
  let asked: unknown[] = [], kept: string[] = []
  let at: Teller = {
    space: (slug) =>
      Promise.resolve(slug == 'ada' ? { eid: 's1', slug, ...space } : null),
    apps: () =>
      Promise.resolve([{ eid: 'a1', slug: 'album' }, {
        eid: 'a2',
        slug: 'shop',
      }]),
    ask: (_, say, request, id) => {
      asked.push({ say, request, id })
      return Promise.resolve(owned)
    },
    keep: (_, body) => Promise.resolve(kept.push(body)),
  }
  return { at, asked, kept }
}

let post = async (at: Teller, form: Record<string, string>) => {
  let body = new FormData()
  for (let [k, v] of Object.entries(form)) body.append(k, v)
  let res = await newsDoor(
    new Request('https://yaks.app' + NEWS, { method: 'POST', body }),
    at,
  )
  return [res.status, await res.json()]
}

test('a change told to a space asks its Operator and waits for its agent', async () => {
  let { at, asked, kept } = teller()
  equal(
    await post(at, {
      space: 'ada',
      words: 'Uploads can be erased.',
      app: 'album',
    }),
    [200, { space: 'ada', operator: true, waiting: 'Uploads can be erased.' }],
  )
  let [{ say, request, id }] = asked as {
    say: string
    request: unknown
    id: string
  }[]
  equal(request, { channel: CHANNEL, app: 'a1' })
  equal(id, newsOf('s1', 'Uploads can be erased.'))
  equal(
    [say.includes('ada/album'), say.includes('Uploads can be erased.')],
    [true, true],
  )
  equal(kept, ['Uploads can be erased.'])
})

test('news joins what already waits, and the same words wait once', async () => {
  let { at, kept } = teller({ news: 'Texts can be sent.' })
  await post(at, { space: 'ada', words: 'Uploads can be erased.' })
  equal(kept, ['Texts can be sent.\n\nUploads can be erased.'])
  let again = teller({ news: 'Texts can be sent.' })
  await post(again.at, { space: 'ada', words: 'Texts can be sent.' })
  equal(again.kept, [])
  equal(joined(null, ' a '), 'a')
})

test('several apps name no one app; a space with no owner still waits', async () => {
  let { at, asked } = teller({}, false)
  equal(
    (await post(at, { space: 'ada', words: 'W', app: 'album, shop' }))[1],
    { space: 'ada', operator: false, waiting: 'W' },
  )
  equal((asked[0] as { request: unknown }).request, { channel: CHANNEL })
})

test('the door refuses what names nothing', async () => {
  let { at, asked, kept } = teller()
  equal((await post(at, { space: 'ada' }))[0], 400)
  equal((await post(at, { space: 'bob', words: 'W' }))[0], 404)
  equal(
    await post(at, { space: 'ada', words: 'W', app: 'album,gone' }),
    [404, { error: { code: 'no_app', message: 'no app gone in ada' } }],
  )
  equal(
    (await post(teller({ trashed: {} }).at, { space: 'ada', words: 'W' }))[0],
    404,
  )
  equal([asked, kept], [[], []])
})

test('a connected agent reads the news once, as a block', () => {
  equal(newsBlock(null), '')
  equal(
    newsBlock('Uploads can be erased.').split('\n').slice(0, 4),
    ['', '', '## yaks.app changed', 'Uploads can be erased.'],
  )
  equal(newsBlock('W', 'Call it by name.').endsWith(' Call it by name.'), true)
})
