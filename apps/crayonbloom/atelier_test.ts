import { assert, assertEquals, assertRejects } from '@std/assert'
import { test } from '@yaks/testing'
import { type Bundle, sha256 } from '@yaks/graph'
import { selected } from '@yaks/builders'
import manifest from './vocab.json' with { type: 'json' }
import seed from './seed.json' with { type: 'json' }
import { atelier } from './atelier.ts'
import { collection } from './collection.ts'
import { keep } from './generation.ts'
import { type Book, fingerprint } from './model.ts'
import { memory } from '../printbound/storefront_fixture.ts'

let alice = {
  person: '00000000-0000-4000-8000-000000000001',
  via: '00000000-0000-4000-8000-000000000003',
}
let bob = { person: '00000000-0000-4000-8000-000000000002' }
let style = '00000000-0000-4000-8000-000000000004'
let input = {
  title: 'Ada and the river',
  prompt: 'Ada follows the river to a treehouse.',
  body:
    'Ada follows the river.\n\nAda finds a bridge.\n\nAda reaches the treehouse.',
  character: 'Ada has a striped hat.',
  style,
  age: '4-8',
  mode: 'story',
}
// The drawing builders in seed.json.
let builders = (seed as Bundle[]).filter((row) =>
  String((row.builder as { query?: string } | undefined)?.query)
    .includes('.drawing.prompt')
)
let fixture = async (preview = false) => {
  let { db, g } = memory(manifest)
  await db.apply([{
    entity: { eid: style },
    doc: { title: 'Woodcut' },
    coloring_style: {
      prompt_modifier: 'Carved outlines and open colorable regions.',
    },
  }, {
    entity: { eid: crypto.randomUUID() },
    tool: { name: 'coloring_keep' },
  }])
  let io = {
    puzzle: () =>
      Promise.resolve({
        blob: 'f'.repeat(64),
        hash: 'f'.repeat(64),
        mime: 'application/pdf',
      }),
    ...preview
      ? {
        preview: (input: string) =>
          Promise.resolve({
            blob: sha256(input),
            hash: sha256(input),
            mime: 'image/png',
          }),
      }
      : {},
  }
  // What each drawing builder would draw now, by its title: the rows each
  // build is for.
  let asked = async () =>
    Object.fromEntries(
      await Promise.all(builders.map(async (builder) => [
        (builder.doc as { title: string }).title,
        (await g.storage.tx((tx) => selected(tx, builder, g.vocab)))
          .map(({ binding }) => binding.entities[0]),
      ])),
    ) as Record<string, string[]>
  // The model's image for a row, written as the builders write a take; the
  // drawing_drawn rule asks the worker to keep it, as `keep` here does.
  let bytes = new Map<string, string>()
  let app = {
    async fetch(path: string, init?: RequestInit) {
      let blob = /^\/blob\/(\w+)$/.exec(path)?.[1]
      if (blob) return new Response(bytes.get(blob))
      return Response.json({
        eid: sha256(await new Response(init!.body).text()),
      })
    },
  }
  let drawn = async (target: string, inputs = 'now') => {
    let art = sha256(target + inputs), build = crypto.randomUUID()
    let take = crypto.randomUUID()
    bytes.set(art, art)
    await db.apply([
      { entity: { eid: build }, build: { for: target, inputs: 'now' } },
      { entity: { eid: take }, built: { build, artifact: art, inputs } },
    ])
    let [call] = await db.query(`.call.source=${take}&?call`)
    assert(call, 'the take was not asked to be kept')
    return await keep(db, app, take)
  }
  let failed = async (target: string, reason: string) =>
    await db.apply([{
      entity: { eid: crypto.randomUUID() },
      build: { for: target, inputs: 'now' },
      failed: { reason },
    }])
  return { db, g, io, asked, drawn, failed, desk: atelier(db, io) }
}
let ids = (rows: { entity: { eid: string } }[]) => rows.map((r) => r.entity.eid)

test('saved idea, story, style and guest identity survive reopening and bind on sign-in', async () => {
  let { db, io, desk } = await fixture(),
    row = await desk.save(input, { via: alice.via })
  let reopened = atelier(db, io)
  assertEquals(
    (await reopened.owned(row.entity.eid, alice)).doc.body,
    input.body,
  )
  await reopened.save({ ...input, id: row.entity.eid }, alice)
  await assertRejects(() => reopened.owned(row.entity.eid, bob))
  assertEquals((await reopened.shelf(bob)).length, 0)
})

test('a toddler gets age-appropriate puzzles and another customer cannot change their pages', async () => {
  let f = await fixture(),
    book = await f.desk.save({ ...input, age: '2-4' }, alice)
  await f.desk.outline(book.entity.eid, alice)
  await assertRejects(() =>
    f.desk.addPuzzle(book.entity.eid, 'word_search', alice)
  )
  await f.desk.addPuzzle(book.entity.eid, 'maze', alice)
  let pages = await f.desk.pages(book)
  await assertRejects(() =>
    f.desk.edit(book.entity.eid, pages[0].entity.eid, {
      prompt: 'Other person',
    }, bob)
  )
  assertEquals(pages.at(-1)!.coloring_page.activity, 'maze')
})

test('saving an unchanged idea keeps its preparation job while an edit invalidates review', async () => {
  let f = await fixture(),
    row = await f.desk.save(input, alice),
    job = crypto.randomUUID()
  await f.db.apply([{
    entity: row.entity,
    book_print_preparation: { source: 'a'.repeat(64), document: job },
  }])
  let unchanged = await f.desk.save({ ...input, id: row.entity.eid }, alice)
  assertEquals(unchanged.book_print_preparation, {
    source: 'a'.repeat(64),
    document: job,
  })
  let edited = await f.desk.save({
    ...input,
    id: row.entity.eid,
    prompt: 'A different river',
  }, alice)
  assertEquals(edited.book_print_preparation, undefined)
})

test('a signed continuation adopts the selected guest book before another person can see its snapshots', async () => {
  let f = await fixture(), row = await f.desk.save(input, { via: alice.via })
  await f.db.apply([{
    entity: row.entity,
    book_print_receipt: {
      receipt: { status: 'paid', id: crypto.randomUUID() },
    },
  }])
  let selected = await f.desk.owned(row.entity.eid, alice)
  assertEquals(selected.coloring_book.owner, alice.person)
  await assertRejects(() =>
    f.desk.owned(row.entity.eid, { ...bob, via: alice.via })
  )
  assertEquals((await f.desk.shelf({ ...bob, via: alice.via })).length, 0)
})

test('the personal shelf restores unopened guest books from vouched prior browsers', async () => {
  let f = await fixture(), row = await f.desk.save(input, { via: alice.via })
  let signed = {
    person: alice.person,
    via: crypto.randomUUID(),
    browsers: [alice.via],
  }
  assertEquals((await f.desk.shelf(signed)).map((b) => b.entity.eid), [
    row.entity.eid,
  ])
  assertEquals(
    (await f.desk.shelf({ person: bob.person, via: crypto.randomUUID() }))
      .length,
    0,
  )
  assertEquals(
    (await f.desk.owned(row.entity.eid, signed)).coloring_book.owner,
    alice.person,
  )
  await assertRejects(() =>
    f.desk.owned(row.entity.eid, {
      person: bob.person,
      via: crypto.randomUUID(),
      browsers: [alice.via],
    })
  )
})

test('a story draws its character sheet, then its first page from the sheet, then every later page beside the first', async () => {
  let f = await fixture(), book = await f.desk.save(input, alice)
  let pages = await f.desk.outline(book.entity.eid, alice)
  let { book: asked } = await f.desk.draw(book.entity.eid, alice)
  assertEquals(asked.page_drawing, true)
  let titles = Object.keys(await f.asked())
  let [plain, sheet, beside] = titles
  assertEquals(await f.asked(), {
    [plain]: [book.entity.eid],
    [sheet]: [],
    [beside]: [],
  })
  assertEquals(await f.drawn(book.entity.eid), { kept: true })
  assertEquals((await f.asked())[sheet], [pages[0].entity.eid])
  await f.drawn(pages[0].entity.eid)
  assertEquals((await f.asked())[beside], ids(pages.slice(1)))
  for (let page of pages.slice(1)) await f.drawn(page.entity.eid)
  let done = await f.desk.draw(book.entity.eid, alice)
  assertEquals(done.complete, true)
  assertEquals(
    done.pages.map((p) => p.artwork?.input),
    done.pages.map((p) => fingerprint(done.book, p)),
  )
})

test('a take answering what a page said before an edit is kept as history only', async () => {
  let f = await fixture(), book = await f.desk.save(input, alice)
  let [page] = await f.desk.outline(book.entity.eid, alice)
  await f.desk.draw(book.entity.eid, alice)
  assertEquals(await f.drawn(page.entity.eid, 'before'), { superseded: true })
  assertEquals((await f.desk.pages(book))[0].artwork, undefined)
})

test("a failed drawing says so in the parent's words, the pages waiting on it say so, and a redraw asks for a new attempt", async () => {
  let f = await fixture(), book = await f.desk.save(input, alice)
  let pages = await f.desk.outline(book.entity.eid, alice)
  await f.desk.draw(book.entity.eid, alice)
  await f.drawn(book.entity.eid)
  await f.failed(
    pages[0].entity.eid,
    'Unfinished dispatched request; inspect before retry',
  )
  let [first, second] = await f.desk.pages(book)
  assertEquals(
    first.page_failed?.message,
    'This drawing did not finish. Redraw it; your other pages are kept.',
  )
  assertEquals(
    second.page_failed?.message,
    'Page 1 could not be drawn; redraw it first.',
  )
  await f.desk.retry(book.entity.eid, pages[0].entity.eid, alice)
  let { pages: redrawn } = await f.desk.draw(book.entity.eid, alice)
  assertEquals(redrawn[0].drawing?.input, fingerprint(book, redrawn[0]))
})

test('a free page is drawn alone, without a character sheet', async () => {
  let f = await fixture(),
    book = await f.desk.save({ ...input, mode: 'free' }, alice)
  let [page] = await f.desk.outline(book.entity.eid, alice)
  await f.desk.draw(book.entity.eid, alice)
  let [plain] = Object.values(await f.asked())
  assertEquals(plain, [page.entity.eid])
})

test('reordering pages preserves their completed artwork and only changes print order', async () => {
  let f = await fixture(true),
    book = await f.desk.save(input, alice),
    pages = await f.desk.outline(book.entity.eid, alice)
  await f.desk.draw(book.entity.eid, alice)
  let before = await f.desk.pages(book),
    firstInput = fingerprint(book, before[0])
  await f.desk.move(book.entity.eid, pages[0].entity.eid, 1, alice)
  let after = await f.desk.pages(book),
    moved = after.find((p) => p.entity.eid === pages[0].entity.eid)!
  assertEquals(ids(after), ids([pages[1], pages[0], pages[2]]))
  assertEquals(moved.artwork, before[0].artwork)
  assertEquals(fingerprint(book, moved), firstInput)
})

test('gathering owned finished pages preserves bytes and rejects another customer', async () => {
  let f = await fixture(true),
    source = await f.desk.save({ ...input, mode: 'free' }, alice)
  await f.desk.outline(source.entity.eid, alice)
  await f.desk.draw(source.entity.eid, alice)
  let [page] = await f.desk.pages(source)
  let target = await f.desk.save({ ...input, title: 'Gathered pages' }, alice)
  let gather = collection(f.db, f.desk)
  await gather.assemble(target, [page.entity.eid], alice)
  let [copy] = await f.desk.pages(target)
  assertEquals(copy.artwork?.blob, page.artwork?.blob)
  assertEquals(copy.artwork?.input, fingerprint(target, copy))
  assertEquals((await f.desk.draw(target.entity.eid, alice)).complete, true)
  assertEquals((await gather.list(bob)).length, 0)
  await assertRejects(() => gather.assemble(target, [page.entity.eid], bob))
})

test('a puzzle-only book completes without requesting a character image', async () => {
  let f = await fixture(), row = await f.desk.save(input, alice)
  await f.desk.addPuzzle(row.entity.eid, 'maze', alice)
  let result = await f.desk.draw(row.entity.eid, alice)
  assertEquals(result.complete, true)
  assertEquals((result.book as Book).drawing, undefined)
  assertEquals(Object.values(await f.asked()).flat(), [])
})
