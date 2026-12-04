/// <reference lib="deno.ns" />
// What opening watches costs the store: the sockets of one reader opening the
// same listings read each once between them, and a listing read under the
// reader's scope is not screened again on its way to them.
import { equal, test } from '@yaks/testing'
import { type Bundle, type Graph, graph } from '@yaks/graph'
import { personal } from '@yaks/member'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { loadVocab } from '@yaks/vocab'
import { type Frame, subscriptions } from './subs.ts'

let vocab = loadVocab({
  $defs: {
    book: { component: true, properties: { price: { type: 'number' } } },
    diary: { component: true, properties: { text: { type: 'string' } } },
  },
})
let READER = { person: 'book-3' }
let LISTINGS = [
  '.book&.fields=entity',
  '.book&.fields=book.price,diary.text',
  '.book&?diary',
] as const

// A store of books, some of them people with a diary only they read, and the
// reads `act` asks of its storage.
let costs = async <T>(act: (g: Graph) => T | Promise<T>) => {
  let sql = open(':memory:')
  let rows = storage(sql, vocab)
  let reads = 0, counting = false
  let counted = <A extends unknown[], R>(f: (...a: A) => R) => (...a: A) => (
    counting && reads++, f(...a)
  )
  let g = graph({
    vocab,
    storage: {
      ...rows,
      read: counted(rows.read),
      rows: counted(rows.rows),
      get: counted(rows.get),
    },
  })
  g.use(personal(vocab, { diary: 'entity' }))
  g.apply(
    Array.from({ length: 30 }, (_, i): Bundle => ({
      entity: { eid: `book-${i}` },
      book: { price: i },
      ...i % 3 ? {} : { diary: { text: `page ${i}` } },
    })),
    { trusted: true },
  )
  counting = true
  try {
    return { answer: await act(g), reads }
  } finally {
    sql.close()
  }
}

// What `sockets` sinks of the reader are sent opening the listings, one
// socket's page after another's.
let opening = (sockets: number) =>
  costs(async (g) => {
    let subs = subscriptions(g)
    let sent = Array.from({ length: sockets }, () => [] as Frame[])
    for (let frames of sent) {
      let sink = (f: Frame) => void frames.push(f)
      await Promise.all(
        LISTINGS.map((q, i) => subs.open(sink, `w${i}`, q, READER)),
      )
    }
    subs.stop()
    return sent.map((frames) =>
      frames.map(({ revision: _, ...frame }) => frame)
    )
  })

let one = await opening(1), four = await opening(4)
let read = await costs((g) =>
  Promise.all(LISTINGS.map((q) => g.read(q, READER)))
)

test('sockets of one reader opening the same watches read them once', () => {
  equal(four.answer, Array(4).fill(one.answer[0]))
  equal(four.reads, one.reads)
})

test('a listing read under its reader’s scope is read once', () => {
  equal(read.reads, LISTINGS.length)
  equal(one.reads, LISTINGS.length)
})

test('a reader is shown its own diary and told of no other', () => {
  let frames = one.answer[0]
  let diaries = (f: Frame) =>
    f.bundles!.flatMap((b) => b.diary ? [b.entity.eid] : [])
  equal(frames.map(diaries), [[], ['book-3'], ['book-3']])
  // A projection's coverage names what each row was sent of.
  let covered = Object.entries(frames[1].coverage!).flatMap(([eid, c]) =>
    c !== true && c.diary ? [eid] : []
  )
  equal(covered, ['book-3'])
})
