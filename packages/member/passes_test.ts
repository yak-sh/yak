// What a pass opens: its rows, for its window, to a browser holding its token
// for that app.
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import {
  passesAfter,
  passesIn,
  passOpening,
  passToken,
  standings,
} from './pass-links.ts'
import { passReads } from './passes.ts'

let vocab = loadVocab({
  $defs: {
    entity: { component: true, type: 'object' },
    photo: {
      component: true,
      type: 'object',
      properties: { album: { type: 'string' } },
    },
    attachment: {
      component: true,
      type: 'object',
      properties: { pass: { type: 'string', ref: 'entity', death: 'keep' } },
    },
    capture: {
      component: true,
      type: 'object',
      properties: { album: { type: 'string' } },
    },
  },
})
let g = graph({ vocab, storage: ram(vocab) })
g.apply([
  { entity: { eid: 'ours' }, photo: { album: 'here' } },
  { entity: { eid: 'theirs' }, photo: { album: 'there' } },
])
let now = Date.parse('2027-01-02')
let row = (eid: string, pass: object) => ({
  entity: { eid },
  pass: { ...pass },
})
let album = row('p', { read: '.photo.album=here', uploads: 2 })
let over = row('o', { read: '.photo', until: '2027-01-01' })
let early = row('e', { read: '.photo', from: '2027-01-03' })

let opens = async (...rows: ReturnType<typeof row>[]) =>
  (await g.read(passReads(vocab, rows, now))).map((b) => b.entity.eid)

test('a pass opens only the rows it names', async () =>
  equal(await opens(album), ['ours']))

test('a viewing link shows what a capture link took', async () => {
  let taking = graph({ vocab, storage: ram(vocab) })
  await taking.apply([
    { entity: { eid: 'door' }, capture: { album: 'there' } },
    { entity: { eid: 'in' }, attachment: { pass: 'door' } },
    { entity: { eid: 'aside' }, attachment: {} },
  ])
  let look = row('l', { read: '.attachment.pass.capture.album=there' })
  let seen = await taking.read(passReads(vocab, [look], now))
  equal(seen.map((b) => b.entity.eid), ['in'])
})

test('a pass over, not begun, or naming nothing opens nothing', async () => {
  equal(await opens(over, early), [])
  equal(await opens(row('c', { uploads: 1 })), [])
  equal(await opens(), [])
})

test('a browser counts the uploads left on the passes that still work', async () =>
  equal(
    await standings(
      [album, over],
      ['p', 'o', 'deleted'],
      () => Promise.resolve(3),
      now,
    ),
    [{ pass: 'p', writes: false, uploads: 2, left: 0, until: null }],
  ))

test('a token names its passes to its own app and secret alone', async () => {
  let token = await passToken('secret', 'album', ['p'])
  equal(await passesIn('secret', 'album', token), ['p'])
  equal(await passesIn('secret', 'other', token), [])
  equal(await passesIn('forged', 'album', token), [])
})

test('a link opens a page, and a browser keeps the newest eight', () => {
  equal(passOpening('/_pass/abc.def/wall'), { token: 'abc.def', page: 'wall' })
  equal(passOpening('/wall'), null)
  equal(passesAfter([...'abcdefgh'], 'c'), [...'cabdefgh'])
  equal(passesAfter([...'abcdefgh'], 'z'), [...'zabcdefg'])
})
