// A conversation's files stay with their messages as its history is windowed.
import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { operatorMemory } from './operator-testing.ts'
import { conversationOf, type Reading } from './operator-host.ts'
import { TAKE } from '@yaks/ux/conversation'
import { attachmentRows } from '@yaks/blob/attachment'
import { attachedOf } from './operator-files.ts'

let store = operatorMemory()
let session = crypto.randomUUID()
let request = crypto.randomUUID()
let input = crypto.randomUUID()
let file = { name: 'people.csv', mime: 'text/csv', key: 'checks/people.csv' }
await store.g.apply([
  { entity: { eid: session }, session: { id: session } },
  {
    entity: { eid: request },
    operator_request: {
      space: crypto.randomUUID(),
      person: crypto.randomUUID(),
      channel: 'chat',
      session,
      files: [file],
    },
  },
  {
    entity: { eid: input },
    entry: { session, seq: 1 },
    intake: { item: request },
    content: { body: 'Read these people' },
  },
  ...attachmentRows(request, [attachedOf(file)]),
  ...Array.from({ length: 300 }, (_, i) => ({
    entity: { eid: crypto.randomUUID() },
    entry: { session, seq: i + 2 },
    content: { body: `Reply ${i}` },
    output: { source: input },
  })),
])
// Its newest lines as a page first draws them, every line from the first,
// as a page that asked for all of them reads them, and the windows a page
// reads back through them.
let shown = async (reading: Reading = {}) => {
  let page = await conversationOf(store, '/chat', session, reading)
  return parseHTML(page.html).document
}
let from = (page: Document) =>
  Number(page.querySelector('[data-from]')?.getAttribute('data-from'))
let newest = await shown()
let older = await shown({ from: from(newest), take: TAKE * 2 })
let whole = await shown({ from: 0, take: 400 })
let back = await shown({ before: from(newest) + 1 })
let first = await shown({ before: TAKE + 1 })

let newestRows = newest.querySelectorAll('.Transcript_Row').length
let newestLinks = newest.querySelectorAll('.Attachments_Link').length
let links = whole.querySelectorAll('.Attachments_Link').length
let href = whole.querySelector(`#row-${input} .Attachments_Link`)
  ?.getAttribute('href')
let said = whole.querySelector(`#row-${input} .Transcript_Bubble`)?.textContent
let footer = whole.querySelector('.Transcript > .Attachments')

test('an upload outside the displayed history is not appended below newer messages', () => {
  equal(newestRows, TAKE)
  equal(newestLinks, 0)
})

test('opening earlier history adds the preceding entries and keeps the newest ones', () => {
  let words = (page: Document) =>
    [...page.querySelectorAll('.Transcript_Row')].map((r) => r.id)
  equal(words(older).length, TAKE * 2)
  equal(words(older).slice(-TAKE), words(newest))
  equal(newest.querySelector('[data-more]') != null, true)
  equal(older.querySelector('[data-more]') != null, true)
  equal(whole.querySelector('[data-more]'), null)
})

test('a window of earlier lines reads the newest entries before the one asked for, every line drawn', () => {
  let words = (page: Document) =>
    [...page.querySelectorAll('.Transcript_Row')].map((r) => r.id)
  equal(words(back), words(older).slice(0, TAKE))
  equal(from(back), from(newest) - TAKE)
  equal(back.querySelector('[data-more]') != null, true)
  equal(words(first), words(whole).slice(0, TAKE))
  equal(from(first), 0)
  equal(first.querySelector('[data-more]'), null)
})

test('loading the upload’s message draws its file there once, with its download address', () => {
  equal(links, 1)
  equal(href, `?attachment=${request}&file=0`)
  equal(said, 'Read these people')
  equal(footer, null)
})
