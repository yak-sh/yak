import { type Bundle, graph } from '@yaks/graph'
import { markOf, sentTo } from '@yaks/mail/sent'
import { whole } from '@yaks/query'
import { equal, test } from '@yaks/testing'
import { operatorSources } from './correspondence.ts'
import { supportHistory } from './support-history.ts'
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

test('support needs the correspondence mark and preserves the separate thread mark', async () => {
  let host = { correspondence: { platform: open } }
  let first = await supportHistory(host, box, [email], 'Support answer')
  equal(first.review?.includes('operator-text'), true)
  let reviewed = await supportHistory(
    host,
    box,
    [email],
    'Support answer',
    markOf(first.review),
  )
  equal(reviewed.review, undefined)
  let mark = markOf(reviewed.carry('Not yet. Pass seen="abcd".'))
  equal(
    (await supportHistory(host, box, [email], 'Support answer', mark))
      .threadMark,
    'abcd',
  )
})
