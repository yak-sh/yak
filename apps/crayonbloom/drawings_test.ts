import { assert, assertEquals, assertRejects } from '@std/assert'
import { wrapSize } from '@yaks/print/illustration'
import { products } from '@yaks/print/products'
import { test } from '@yaks/testing'
import { type Bundle, sha256 } from '@yaks/graph'
import { render } from '@yaks/builders/model'
import { selected } from '@yaks/builders'
import manifest from './vocab.json' with { type: 'json' }
import seed from './seed.json' with { type: 'json' }
import { drawings } from './drawings.ts'
import { collection } from './collection.ts'
import { keep } from './generation.ts'
import { type Book, complete, fingerprint } from './model.ts'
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
let builders = (seed as Bundle[]).filter((row) => {
  let query = String((row.builder as { query?: string } | undefined)?.query)
  return query.includes('.drawing.prompt') || query.includes('swatch.prompt')
})
let swatch = builders.find((row) =>
  String((row.builder as { query: string }).query).includes('swatch.prompt')
)!
let fixture = async (preview = false) => {
  let { db, g } = memory(manifest)
  await db.apply([{ entity: swatch.entity }, {
    entity: { eid: style },
    doc: { title: 'Woodcut' },
    coloring_style: {
      prompt_modifier: 'Carved outlines and open colorable regions.',
    },
  }])
  let io = {
    photos: (book: Book) => Promise.resolve(book.book_photos?.photos ?? []),
    puzzle: () =>
      Promise.resolve({
        blob: 'f'.repeat(64),
        hash: 'f'.repeat(64),
        mime: 'application/pdf',
      }),
    ...preview
      ? {
        preview: (_: Book, input: string) =>
          Promise.resolve({
            blob: sha256(input),
            hash: sha256(input),
            mime: 'image/png',
          }),
      }
      : {},
  }
  // Resolve the templates and bindings the image model would see.
  let requests = async (selectedBuilders = builders) =>
    (await Promise.all(selectedBuilders.map(async (builder) => {
      let matches = await g.storage.tx((tx) => selected(tx, builder, g.vocab))
      return matches.map(({ binding }) => ({
        target: binding.entities[0]!,
        prompt: render((builder.content as { body: string }).body, binding),
        attempt: binding.vars.attempt,
        settings:
          (builder.sending as { input: Record<string, string> } | undefined)
            ?.input ?? {},
        private: !!(builder.using as { zdr?: boolean }).zdr,
      }))
    }))).flat()
  let stage = (query: string) =>
    requests(
      (seed as Bundle[]).filter((row) =>
        (row.builder as { query: string } | undefined)?.query.includes(query)
      ),
    )
  let reviews = () => stage('scene_review.prompt')
  let boards = () => stage('scene_board.prompt')
  let board = async (failed = false) => {
    let [request] = await boards()
    assert(request)
    let build = crypto.randomUUID(),
      artifact = sha256('board ' + request.target)
    await db.apply([
      {
        entity: { eid: build },
        build: { for: request.target, variant: 'main' },
        ...failed ? { failed: { reason: 'timeout' } } : {},
      },
      ...failed ? [] : [{
        entity: { eid: crypto.randomUUID() },
        built: { build, artifact, current: true },
      }],
    ])
    return { ...request, artifact }
  }
  let asked = async () => (await requests()).map((r) => r.target)
  let sample = async (failed = false) => {
    let build = crypto.randomUUID(), artifact = sha256('style image')
    await db.apply([
      {
        entity: { eid: build },
        build: { for: style, builder: swatch.entity.eid, variant: 'main' },
        ...failed ? { failed: { reason: 'timeout' } } : {},
      },
      ...failed ? [] : [{
        entity: { eid: crypto.randomUUID() },
        built: { build, artifact, current: true },
      }],
    ])
    return artifact
  }
  // The model's image for a row, written as the builders write a take and
  // kept as the drawing workflow asks the worker to.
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
  let drawn = async (target: string, inputs = 'now', stale = false) => {
    let art = sha256(target + inputs), build = crypto.randomUUID()
    let take = crypto.randomUUID()
    bytes.set(art, art)
    await db.apply([
      { entity: { eid: build }, build: { for: target, inputs: 'now', stale } },
      { entity: { eid: take }, built: { build, artifact: art, inputs } },
    ])
    return await keep(db, app, take)
  }
  let checked = async (
    target: string,
    fix: string | null = '',
    stale = false,
  ) => {
    let build = crypto.randomUUID(), take = crypto.randomUUID()
    await db.apply([
      {
        entity: { eid: build },
        build: { for: target, inputs: 'check', stale },
      },
      {
        entity: { eid: take },
        built: { build, inputs: 'check' },
        ...fix === null ? {} : { scene_verdict: { fix } },
      },
    ])
    return await keep(db, app, take)
  }
  let failed = async (target: string, reason: string) =>
    await db.apply([{
      entity: { eid: crypto.randomUUID() },
      build: { for: target, variant: 'main', inputs: 'now' },
      failed: { reason },
    }])
  // A parent's ask to draw, answered as the drawing workflow answers it.
  let engine = drawings(db, io)
  let draw = async (id: string, caller: typeof alice | typeof bob) => {
    await engine.draw(id, caller)
    let [row] = await db.query<Book>(`.entity.eid=${id}&?draw_ask`)
    if (row.draw_ask) await engine.brief(id, row.draw_ask.id)
    let book = await engine.owned(id, caller),
      pages = await engine.pages(book)
    return { book, pages, complete: complete(book, pages) }
  }
  return {
    db,
    g,
    engine,
    io,
    asked,
    requests,
    sample,
    drawn,
    board,
    boards,
    reviews,
    checked,
    failed,
    desk: { ...engine, draw },
  }
}
let ids = (rows: { entity: { eid: string } }[]) => rows.map((r) => r.entity.eid)

test('saved idea, story, style and guest identity survive reopening and bind on sign-in', async () => {
  let { db, io, desk } = await fixture(),
    row = await desk.save(input, { via: alice.via })
  let reopened = drawings(db, io)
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

test('every scene draws independently from the style, card and recurring places and objects, including on retry', async () => {
  let f = await fixture(), book = await f.desk.save(input, alice)
  let pages = await f.desk.outline(book.entity.eid, alice)
  let { book: asked } = await f.desk.draw(book.entity.eid, alice)
  assertEquals(asked.page_drawing, true)
  assertEquals(await f.asked(), [book.entity.eid, style])
  assertEquals(await f.drawn(book.entity.eid), { kept: true })
  assertEquals(await f.asked(), [book.entity.eid, style])
  let reference = await f.sample()
  let card = (await f.desk.owned(book.entity.eid, alice)).character_art!.blob
  let scenes = async () =>
    (await f.requests()).filter((r) =>
      pages.some((page) => page.entity.eid == r.target)
    )
  assertEquals(await scenes(), [])
  let board = await f.board()
  assertEquals(board.prompt.match(/[a-f0-9]{64}/g), [reference, card])
  for (let page of pages) {
    assert(board.prompt.includes(page.coloring_page.prompt))
  }
  let drawn = await scenes()
  assertEquals(drawn.length, pages.length)
  for (let page of pages) {
    let { prompt, settings } = drawn.find((r) => r.target == page.entity.eid)!
    assertEquals(settings.quality, 'max')
    assertEquals(prompt.match(/[a-f0-9]{64}/g), [
      reference,
      card,
      board.artifact,
    ])
    assert(prompt.includes(input.character))
    assert(prompt.includes(page.coloring_page.prompt))
    assertEquals(await f.drawn(page.entity.eid), { reviewing: true })
    assertEquals(await f.checked(page.entity.eid), { kept: true })
  }
  let done = await f.desk.draw(book.entity.eid, alice)
  assertEquals(done.complete, true)
  assertEquals(
    done.pages.map((p) => p.artwork?.input),
    done.pages.map((p) => fingerprint(done.book, p)),
  )
  await f.desk.retry(book.entity.eid, pages[0].entity.eid, alice)
  await f.desk.draw(book.entity.eid, alice)
  assertEquals(await scenes(), drawn)
  let editing = pages[0].entity.eid
  await f.drawn(editing)
  let [review] = await f.reviews()
  assertEquals(review.prompt.match(/[a-f0-9]{64}/g), [
    reference,
    card,
    board.artifact,
    sha256(editing + 'now'),
  ])
  let edit = 'Ada sees the same bridge after dusk.'
  await f.desk.edit(book.entity.eid, editing, { prompt: edit }, alice)
  assertEquals(await f.checked(editing), { superseded: true })
  await f.desk.draw(book.entity.eid, alice)
  assertEquals((await f.boards())[0].prompt, board.prompt)
  assert(
    (await scenes()).find((r) => r.target === editing)?.prompt.includes(edit),
  )
  assertEquals(await f.reviews(), [])
})

test('two books share a style example containing no customer details', async () => {
  let f = await fixture()
  for (let owner of [alice, bob]) {
    let book = await f.desk.save(input, owner)
    await f.desk.outline(book.entity.eid, owner)
    await f.desk.draw(book.entity.eid, owner)
  }
  let samples = (await f.requests()).filter((r) => r.target == style)
  assertEquals(samples.length, 1)
  assertEquals(samples[0].attempt, 0)
  assert(!samples[0].prompt.includes('Ada'))
})

test('a failed style example can be retried from a waiting page', async () => {
  let f = await fixture(), book = await f.desk.save(input, alice)
  await f.desk.outline(book.entity.eid, alice)
  await f.desk.draw(book.entity.eid, alice)
  await f.sample(true)
  let [page] = await f.desk.pages(book)
  assert(page.page_failed)
  await f.desk.retry(book.entity.eid, page.entity.eid, alice)
  await f.desk.draw(book.entity.eid, alice)
  assertEquals((await f.requests()).find((r) => r.target == style)?.attempt, 1)
})

test('an older story keeps active drawings and can recover when its first page fails', async () => {
  let f = await fixture(), book = await f.desk.save(input, alice)
  let pages = await f.desk.outline(book.entity.eid, alice)
  let first = pages[0], sheet = fingerprint(book)
  await f.db.apply([
    {
      entity: book.entity,
      character_art: { input: sheet, blob: sha256('original card') },
    },
    ...pages.map((page) => ({
      entity: page.entity,
      drawing: {
        prompt: page.coloring_page.prompt,
        input: fingerprint(book, page),
        attempt: 0,
      },
      drawing_sheet: { input: sheet },
      drawing_anchor: page === first
        ? null
        : { page: first.entity.eid, input: fingerprint(book, first) },
    })),
  ])
  await f.desk.draw(book.entity.eid, alice)
  assertEquals(await f.asked(), [first.entity.eid])
  await f.failed(first.entity.eid, 'timeout')
  let [, waiting] = await f.desk.pages(book)
  assert(waiting.page_failed?.message.includes('Page 1'))
  await f.desk.retry(book.entity.eid, first.entity.eid, alice)
  await f.desk.draw(book.entity.eid, alice)
  await f.sample()
  await f.board()
  assertEquals((await f.asked()).sort(), [style, ...ids(pages)].sort())
})

test('a take answering what a page said before an edit is kept as history only', async () => {
  let f = await fixture(), book = await f.desk.save(input, alice)
  let [page] = await f.desk.outline(book.entity.eid, alice)
  await f.desk.draw(book.entity.eid, alice)
  assertEquals(await f.drawn(page.entity.eid, 'before'), { superseded: true })
  assertEquals(await f.drawn(page.entity.eid, 'now', true), {
    superseded: true,
  })
  assertEquals((await f.desk.pages(book))[0].artwork, undefined)
})

test("a failed drawing says so in the parent's words, other pages still draw, and a redraw asks for a new attempt", async () => {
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
  assertEquals(second.page_drawing, true)
  assertEquals(second.page_failed, undefined)
  await f.desk.retry(book.entity.eid, pages[0].entity.eid, alice)
  let { pages: redrawn } = await f.desk.draw(book.entity.eid, alice)
  assertEquals(redrawn[0].drawing?.input, fingerprint(book, redrawn[0]))
})

test('a free page is drawn alone, without a character sheet', async () => {
  let f = await fixture(),
    book = await f.desk.save({ ...input, mode: 'free' }, alice)
  let [page] = await f.desk.outline(book.entity.eid, alice)
  await f.desk.draw(book.entity.eid, alice)
  assertEquals(await f.asked(), [page.entity.eid])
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
  assertEquals(await f.asked(), [])
})

test('each photo scene and redraw uses the same ordered originals after the style and sheet', async () => {
  let f = await fixture()
  let original = await f.desk.save(input, alice)
  let id = original.entity.eid
  let photos = [sha256('hat'), sha256('boots')]
  await f.db.apply([{
    entity: original.entity,
    book_photos: { revision: sha256('set'), photos },
  }])
  let pages = await f.desk.outline(id, alice)
  let { book } = await f.desk.draw(id, alice)
  assert(fingerprint(original) !== fingerprint(book))
  let refs = async (target: string) =>
    (await f.requests()).filter((r) => r.target === target).map((r) =>
      r.prompt.match(/[a-f0-9]{64}/g) ?? []
    )
  assertEquals(await refs(id), [photos])
  assertEquals(await refs(style), [[]])
  assertEquals(await refs(pages[0].entity.eid), [])
  let sample = await f.sample()
  await f.drawn(id)
  let card = (await f.desk.owned(id, alice)).character_art!.blob
  let board = await f.board()
  assert(board.private)
  assertEquals(board.prompt.match(/[a-f0-9]{64}/g), [sample, card, ...photos])
  let references = [sample, card, board.artifact, ...photos]
  for (let p of ids(pages)) {
    assertEquals(await refs(p), [references])
    await f.drawn(p)
    let [review] = await f.reviews()
    assert(review.private)
    assertEquals(review.prompt.match(/[a-f0-9]{64}/g), [
      ...references,
      sha256(p + 'now'),
    ])
    await f.checked(p)
  }
  pages = await f.desk.pages(book)
  let [done] = pages
  assertEquals(done.artwork?.private, true)
  let current = await f.desk.owned(id, alice)
  await f.desk.cover(current, pages, false)
  let [wrap] = (await f.requests()).filter((r) =>
    ![id, style, ...ids(pages)].includes(r.target)
  )
  assert(wrap.private)
  assertEquals(await refs(wrap.target), [references])
  assertEquals(await f.drawn(wrap.target), { reviewing: true })
  let [review] = await f.reviews()
  assert(review.private)
  assertEquals(review.prompt.match(/[a-f0-9]{64}/g), [
    ...references,
    sha256(wrap.target + 'now'),
  ])
  await f.checked(wrap.target)
  let blob = await f.desk.cover(current, pages, true)
  assert(blob)
  let approved = {
    ...current,
    book_photos: { revision: current.book_photos!.revision },
  }
  assertEquals(await f.desk.cover(approved, pages, false), blob)
  let copy = await f.desk.save(input, alice)
  await collection(f.db, f.desk).assemble(copy, [done.entity.eid], alice)
  assertEquals((await f.desk.pages(copy))[0].artwork?.private, true)
  await f.desk.retry(id, done.entity.eid, alice)
  await f.desk.draw(id, alice)
  assertEquals(await refs(done.entity.eid), [references])
})

test('a drifting scene redraws once from the originals and is checked again before it can print', async () => {
  let f = await fixture(),
    book = await f.desk.save(input, alice),
    id = book.entity.eid
  let [first, second] = await f.desk.outline(id, alice)
  await f.desk.draw(id, alice)
  await f.drawn(id)
  await f.sample()
  await f.board()
  let page = first.entity.eid
  let scene = async () => (await f.requests()).find((r) => r.target === page)!
  let before = await scene()
  await f.drawn(page)
  let [waiting] = await f.desk.pages(book)
  assert(waiting.page_drawing && !waiting.artwork)
  let fix = 'Restore the forked bridge rail in daylight.'
  assertEquals(await f.checked(page, fix, true), { superseded: true })
  assertEquals(await scene(), before)
  assertEquals(await f.checked(page, fix), { redrawing: true })
  let after = await scene()
  assert(after.prompt.includes(fix))
  let refs = (prompt: string) => prompt.match(/[a-f0-9]{64}/g)
  assertEquals(refs(after.prompt), refs(before.prompt))
  assertEquals(await f.reviews(), [])
  await f.drawn(page)
  assertEquals(await f.checked(page, fix), { rejected: true })
  let [rejected, other] = await f.desk.pages(book)
  assert(rejected.page_failed && !rejected.artwork && !rejected.page_drawing)
  assert(other.page_drawing && other.entity.eid === second.entity.eid)
  await f.desk.retry(id, page, alice)
  await f.desk.draw(id, alice)
  await f.drawn(page)
  await f.checked(page)
  assert((await f.desk.pages(book))[0].artwork)
  await f.drawn(other.entity.eid)
  assertEquals(await f.checked(other.entity.eid, null), { rejected: true })
  assert((await f.desk.pages(book))[1].page_failed)
})

test('a failed scenery sheet can be retried without drawing the cast again', async () => {
  let f = await fixture(),
    book = await f.desk.save(input, alice),
    id = book.entity.eid
  await f.desk.outline(id, alice)
  await f.desk.draw(id, alice)
  await f.drawn(id)
  await f.sample()
  await f.board(true)
  let [waiting] = await f.desk.pages(book)
  assert(waiting.page_failed)
  await f.desk.retry(id, waiting.entity.eid, alice)
  await f.desk.draw(id, alice)
  assertEquals((await f.board()).attempt, 1)
  assertEquals((await f.requests()).find((r) => r.target === id)?.attempt, 0)
})

test('a puzzle book gets references at print time, then one cover, reused until its title changes', async () => {
  let f = await fixture(), book = await f.desk.save(input, alice)
  let id = book.entity.eid
  await f.desk.addPuzzle(id, 'maze', alice)
  let { pages } = await f.desk.draw(id, alice)
  assertEquals(await f.desk.cover(book, pages, false), undefined)
  assertEquals(await f.asked(), [id, style])
  let sample = await f.sample()
  await f.drawn(id)
  let current = await f.desk.owned(id, alice)
  let covers = async () =>
    (await f.requests()).filter((r) => r.target !== id && r.target !== style)
  let [wrap] = await covers()
  assertEquals(wrap.prompt.match(/[a-f0-9]{64}/g), [
    sample,
    current.character_art!.blob,
  ])
  assert(wrap.prompt.includes(book.doc.title))
  assert(wrap.prompt.includes(input.character))
  assertEquals(wrap.settings.size, wrapSize(products.coloring, pages.length))
  assertEquals(wrap.settings.quality, 'max')
  assertEquals(await f.desk.cover(current, pages, true), undefined)
  await f.drawn(wrap.target)
  let blob = await f.desk.cover(current, pages, true)
  assert(blob)
  assertEquals(await f.desk.cover(current, pages, false), blob)
  assertEquals(await covers(), [])
  assertEquals(ids(await f.desk.pages(current)), ids(pages))
  let edited = await f.desk.save(
    { ...input, id, title: 'Ada finds a bridge' },
    alice,
  )
  assertEquals(await f.desk.cover(edited, pages, false), undefined)
  let [next] = await covers()
  assert(next.prompt.includes(edited.doc.title))
  await f.failed(next.target, 'timeout')
  await assertRejects(
    () => f.desk.cover(edited, pages, true),
    Error,
    'Prepare your book again',
  )
  await f.desk.cover(edited, pages, false)
  assertEquals((await covers())[0].attempt, Number(next.attempt) + 1)
})

test('after approval a private cover can use the retained sheet without photos, until the cast changes', async () => {
  let f = await fixture(), original = await f.desk.save(input, alice)
  let id = original.entity.eid
  let pages = await f.desk.outline(id, alice)
  let book = { ...original, book_photos: { revision: sha256('removed') } }
  let sheet = sha256('approved sheet')
  await f.db.apply([{
    entity: book.entity,
    book_photos: book.book_photos,
    character_art: { input: fingerprint(book), blob: sheet },
  }])
  let sample = await f.sample()
  let current = await f.desk.owned(id, alice)
  await f.desk.cover(current, pages, false)
  let [wrap] = (await f.requests()).filter((r) => r.target !== style)
  assert(wrap.private)
  assertEquals(wrap.prompt.match(/[a-f0-9]{64}/g), [sample, sheet])
  assert(!wrap.prompt.includes('Images after the first two'))
  await f.drawn(wrap.target)
  assert(await f.desk.cover(current, pages, true))
  let edited = await f.desk.save({
    ...input,
    id,
    character: 'Ada has a red cape.',
  }, alice)
  await assertRejects(
    () => f.desk.cover(edited, pages, false),
    Error,
    'photos again',
  )
})

test('a new character sheet invalidates the cover even for the same character brief', async () => {
  let f = await fixture(), book = await f.desk.save(input, alice)
  let id = book.entity.eid, pages = await f.desk.outline(id, alice)
  await f.desk.draw(id, alice)
  await f.sample()
  await f.drawn(id)
  let current = await f.desk.owned(id, alice)
  await f.desk.cover(current, pages, false)
  let covers = async () =>
    (await f.requests()).filter((r) =>
      ![id, style, ...ids(pages)].includes(r.target)
    )
  let [wrap] = await covers()
  await f.drawn(wrap.target)
  assert(await f.desk.cover(current, pages, true))
  await f.desk.retrySheet(id, alice)
  let replacement = sha256('new sheet')
  await f.db.apply([{
    entity: book.entity,
    character_art: { blob: replacement },
  }])
  let next = await f.desk.owned(id, alice)
  assertEquals(await f.desk.cover(next, pages, false), undefined)
  assert((await covers())[0].prompt.includes(replacement))
})

test('an ask shows as drawing until the workflow briefs it, and is briefed once', async () => {
  let f = await fixture(), book = await f.desk.save(input, alice)
  let id = book.entity.eid
  await f.desk.outline(id, alice)
  let asked = await f.engine.draw(id, alice)
  assert(asked.book.page_drawing && asked.pages.every((p) => p.page_drawing))
  assertEquals(await f.asked(), [])
  let ask = asked.book.draw_ask!.id
  assertEquals((await f.engine.draw(id, alice)).book.draw_ask!.id, ask)
  assertEquals(await f.engine.brief(id, ask), { asked: true })
  assertEquals(await f.engine.brief(id, ask), { superseded: true })
  assertEquals((await f.desk.owned(id, alice)).draw_ask, undefined)
})

test('a brief that cannot be written tells the parent why, and drawing again asks afresh', async () => {
  let f = await fixture(), book = await f.desk.save(input, alice)
  let id = book.entity.eid
  await f.desk.outline(id, alice)
  let { book: asked } = await f.engine.draw(id, alice)
  await f.db.apply([{ entity: { eid: style }, coloring_style: null }])
  assertEquals(await f.engine.brief(id, asked.draw_ask!.id), { refused: true })
  let pages = await f.desk.pages(await f.desk.owned(id, alice))
  assertEquals(pages[0].page_failed?.message, 'Choose an art style.')
  let again = await f.engine.draw(id, alice)
  assert(again.book.draw_ask!.id != asked.draw_ask!.id)
  assert(again.pages.every((p) => p.page_drawing && !p.page_failed))
})
