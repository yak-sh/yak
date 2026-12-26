// A letter filed in a lent mailbox, and what a sender is told when nobody
// took it.
import { equal, test, throws } from '@yaks/testing'
import { Untaken } from '@yaks/blob/upload'
import type { Bundle } from '@yaks/graph'
import type { Incoming } from '@yaks/host/senders'
import { deposit, type Mailbox, received, Refused } from './arrivals.ts'
import type { Letter } from './directory-letter.ts'

let letter = (
  more: Partial<Incoming> = {},
  head: Record<string, string> = {},
): Incoming => ({
  from: 'ann@example.com',
  to: 'ada@books.example',
  headers: new Headers({
    from: 'Ann <ann@example.com>',
    subject: 'Soup',
    'message-id': '<one@example.com>',
    ...head,
  }),
  text: 'Bring soup.',
  attachments: [],
  vouched: true,
  ...more,
} as Incoming)

let mailbox = () => {
  let rows: Bundle[] = [], did: string[] = []
  let box: Mailbox = {
    keep: () => Promise.resolve(did.push('keep')),
    had: (eid) => Promise.resolve(rows.some((b) => b.entity.eid == eid)),
    apply: (more) => Promise.resolve(rows.push(...more)),
    file: ({ name }) =>
      name == 'big'
        ? Promise.reject(Object.assign(Object.create(Untaken.prototype), {}))
        : Promise.resolve({
          bundles: [{ entity: { eid: 'f' }, doc: { title: name } }],
          use: 'f',
        }),
    count: () => Promise.resolve(did.push('count')),
    used: () => Promise.resolve(did.push('used')),
  }
  return { box, rows, did }
}

test('a letter files once, with the attachments its mailbox takes', async () => {
  let { box, rows, did } = mailbox()
  let bytes = new Uint8Array([1])
  let mail = letter({
    attachments: ['list', 'big'].map((name) => ({
      name,
      type: 'text/plain',
      bytes,
    })),
  })
  let eid = await deposit(box, mail)
  equal(await deposit(box, mail), eid)
  equal(rows[0].entity.eid, eid)
  equal(
    rows.filter((b) => b.doc).map((b) =>
      (b.doc as Letter & {
        title: string
      }).title
    ),
    ['Soup', 'list'],
  )
  equal(did, ['keep', 'count', 'used'])
})

test("a connection's letter is counted its own way", async () => {
  let { box, rows, did } = mailbox()
  await deposit(box, letter(), {
    eid: 'e',
    kept: true,
    connection: 'c',
    count: () => Promise.resolve(did.push('its own')),
  })
  equal((rows[0].mail as { connection?: string }).connection, 'c')
  equal(did, ['its own'])
})

test('a sender is told only when nobody took a letter their domain vouches for', async () => {
  let told: Letter[] = []
  let taking = (file: () => Promise<string>, mail = letter()) =>
    received([mail], {
      by: 'Books',
      file,
      post: (l) => Promise.resolve(told.push(l)),
    })
  let refuse = () => Promise.reject(new Refused('no mailbox'))
  equal(await taking(() => Promise.resolve('e')), ['e'])
  await taking(refuse, letter({ vouched: false }))
  await taking(refuse, letter({}, { 'auto-submitted': 'auto-replied' }))
  equal(told, [])
  await taking(refuse)
  equal(told.map((l) => [l.to, l.subject]), [
    ['ann@example.com', 'Not delivered: Soup'],
  ])
  await throws(() => taking(() => Promise.reject(new Error('down'))), 'down')
})
