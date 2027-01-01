import { type Bundle, graph } from '@yaks/graph'
import { markOf, sentTo } from '@yaks/mail/sent'
import { whole } from '@yaks/query'
import { equal, ok, test } from '@yaks/testing'
import { operatorSources } from './correspondence.ts'
import { listing, supportReview } from './support-history.ts'
import { clubhouse } from '../mail/testing.ts'
import { operatorVocab } from '@yaks/operator/testing'
import { ram } from '@yaks/ram'

let email = 'ana@books.example'
let phone = '+12695550142'
let directoryRows = (q: string): Bundle[] => {
  if (q.includes('.person !')) {
    return q.includes(phone) || q.includes(email)
      ? [{
        entity: { eid: 'ana' },
        email: { address: email },
        phone: { number: phone },
      }]
      : []
  }
  if (q.includes('.member.person=ana')) {
    return [
      { entity: { eid: 'space' }, space: { slug: 'books' } },
      { entity: { eid: 'space' }, space: { slug: 'books' } },
    ]
  }
  throw new Error(`Unexpected read: ${q}`)
}
let { g: box } = clubhouse()
let vocab = operatorVocab
let operator = graph({ vocab, storage: ram(vocab) })
let letter = (eid: string, at: string): Bundle => ({
  entity: { eid },
  mail: { from: 'hello@books.example', to: email, at },
  doc: { body: eid },
})
await box.apply([letter('box-letter', '2026-12-12T14:00:00Z')], {
  trusted: true,
})
await operator.apply([{
  entity: { eid: 'operator-text' },
  text: { from: '+12695550000', to: phone, at: '2026-12-28T14:00:00Z' },
  doc: { body: 'operator-text' },
}], { trusted: true })
let open = operatorSources(
  (q) => Promise.resolve(directoryRows(q)),
  async (slug, q) => {
    equal(slug, 'books')
    return await operator.read(whole(q))
  },
)

test('the directory supplies the email and one Operator history per member space', async () => {
  let { handles, sources } = await open([phone])
  equal(handles, [email, phone])
  // Its letters and texts, then its alerts.
  equal(sources.length, 2)
  equal(
    (await sentTo([box, ...sources], handles)).rows.map((b) => b.entity.eid),
    [
      'box-letter',
      'operator-text',
    ],
  )
})

test('a person in many spaces is read a few requests at a time', async () => {
  let slugs = Array.from({ length: 20 }, (_, i) => `space-${i}`)
  let out = 0, most = 0, asked = new Set<string>()
  let many = operatorSources(
    (q) =>
      Promise.resolve(
        q.includes('.member.person=ana')
          ? slugs.map((slug) => ({ entity: { eid: slug }, space: { slug } }))
          : directoryRows(q),
      ),
    async (slug) => {
      asked.add(slug)
      most = Math.max(most, ++out)
      await new Promise((r) => setTimeout(r, 0))
      out--
      return []
    },
  )
  let { handles, sources } = await many([phone])
  await sentTo([box, ...sources], handles)
  equal(asked.size, slugs.length)
  equal(most, 6)
})

let thread = {
  eid: '5897bdfa-e169-831b-8965-db928467cd92',
  title: 'The shelf labels overlap',
  words: 'The shelf labels overlap on my phone.',
  link: 'L',
  text: 'THREAD',
  completed: null,
  who: { name: 'Ana', email },
}
let host = { correspondence: { platform: open } }

test('one review holds the thread and the mail, whole only on its subject, under one mark', async () => {
  let { g } = clubhouse()
  let sent = (eid: string, title: string, body: string) => ({
    ...letter(eid, '2026-12-20T14:00:00Z'),
    doc: { title, body },
  })
  await g.apply([
    sent('same', 'Your shelf labels', 'They overlap no more.'),
    sent('other', 'Weekly digest', 'Ten books arrived.'),
  ], { trusted: true })
  let t = { ...thread, seen: 'abcd' }
  let first = (await supportReview(host, g, t, 'Draft words')).review!
  for (
    let words of [
      'THREAD',
      'They overlap no more.',
      'Weekly digest',
      'operator-text',
      ' in books',
      'Draft words',
    ]
  ) ok(first.includes(words), words)
  ok(!first.includes('Ten books arrived.'))
  let mark = markOf(first)
  equal(await supportReview(host, g, t, 'Draft words', mark), {
    threadMark: 'abcd',
  })
  ok((await supportReview(host, g, { ...t, seen: 'ef01' }, '', mark)).review)
})

test('an agent’s thread shows what support told its space, never the owner’s mail', async () => {
  let t = {
    ...thread,
    earlier: [{
      eid: 'm1',
      thread: '05a6b0b4-6baa-8000-8000-000000000001',
      title: 'Preview answers 503',
      words: 'The directory was overloaded.',
      at: '2026-12-30T14:00:00.000Z',
    }, {
      eid: 'm2',
      thread: '05a6b0b4-6baa-8000-8000-000000000001',
      title: 'Preview answers 503',
      words: 'It answers again.',
      at: '2026-12-30T15:00:00.000Z',
    }],
  }
  let closed = {
    correspondence: {
      platform: () => Promise.reject(new Error('the mailbox was read')),
    },
  }
  let first = (await supportReview(closed, box, t, 'Fixed.')).review!
  ok(first.includes('THREAD'))
  equal(first.split('#05a6b0b46b').length, 2)
  ok(first.includes('Preview answers 503 · latest of 2 answers'))
  ok(!first.includes('The directory was overloaded.'))
  equal(
    (await supportReview(closed, box, t, 'Fixed.', markOf(first))).review,
    undefined,
  )
  equal(
    (await supportReview(closed, box, { ...t, earlier: [] }, 'Fixed.')).review,
    undefined,
  )
})

test('a review shows whole only the few messages closest to the subject', () => {
  let sent = (n: number, title: string) => ({
    line: `${n} ${title}`,
    title,
    words: `words ${n}`,
  })
  let near = Array.from({ length: 7 }, (_, n) => sent(n, 'Shelf labels'))
  let far = Array.from({ length: 30 }, (_, n) => sent(n + 7, `Digest ${n}`))
  let said = listing([...near, ...far], thread)
  equal(said.match(/^words \d+$/gm), [2, 3, 4, 5, 6].map((n) => `words ${n}`))
  for (let m of [...near, ...far]) ok(said.includes(m.line))
})
