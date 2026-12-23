import { equal, ok, test, throws } from '@yaks/testing'
import { wrapPrompt } from '@yaks/print/illustration'
import { pair, products, shown } from '@yaks/print/products'
import { redraw } from './printbound-redraw.ts'

let cast = {
  Kit: 'Yellow boots. Two upper front teeth missing, neighboring teeth intact.',
  Ren: 'A green vest. All teeth intact.',
}
let start = {
  scene: 'A springboard above the pool.',
  words: 'One, two…',
  acting: { Kit: ['On tiptoe.', 'Lips pressed, eyes on the water.'] },
}
let book = {
  examples: ['one.png', 'two.png'],
  study: 'a baker kneading dough',
  swatch: 'baker.png',
  card: 'sheet.jpg',
  cast,
  pages: {
    first: start,
    next: {
      scene: 'Midair!',
      words: 'Splash!\nAgain!',
      source: 'layout.jpg',
      acting: {
        Kit: ['Knees tucked.', 'Grinning at Ren.'],
        Ren: ['Treading water.', 'Eyes wide, mouth open.'],
      },
      fixes: ['Correct the boot.', 'Open the eyes.'],
    },
  },
}

test('the study alone sees the samples, each page gets its own action and the same cast details', () => {
  let result = redraw(book, '/art')
  if (!('swatch' in result)) throw Error('Missing the swatch request')
  let { swatch, pages: [{ page: a }, { page: b, fixes }] } = result
  equal(swatch.referenced_image_paths, ['/art/one.png', '/art/two.png'])
  ok(swatch.prompt.includes(book.study))
  let refs = ['/art/baker.png', '/art/sheet.jpg']
  equal(a.referenced_image_paths, refs)
  equal(b.referenced_image_paths, [...refs, '/art/layout.jpg'])
  for (let { prompt } of [a, b, ...fixes]) ok(prompt.includes(cast.Kit))
  ok(!a.prompt.includes(cast.Ren))
  ok(b.prompt.includes(cast.Ren))
  ok(a.prompt.includes('On tiptoe.') && a.prompt.includes('Lips pressed'))
  ok(
    b.prompt.includes('Knees tucked.') && b.prompt.includes('Grinning at Ren.'),
  )
  ok(!b.prompt.includes('On tiptoe.'))
  ok(b.prompt.includes(book.pages.next.words))
  equal(fixes.map((f) => f.referenced_image_paths[0]), [
    '/art/originals/next.png',
    '/art/originals/next.png',
  ])
  ok(!fixes[1].prompt.includes('Correct the boot.'))
})

test('a misspelled character cannot silently drop their details', () => {
  throws(() => redraw({ ...book, cast: { Kit: cast.Kit } }, '/art'), /Ren/)
})

test('a saved cover plan yields one wrap with its motif and both sets of corrections', () => {
  let pages = {
    ...book.pages,
    front: { ...start, fixes: ['Brighten the boots.'] },
    back: {
      scene: 'Ripples.',
      acting: {},
      words: '',
      fixes: ['Smaller ripples.'],
    },
  }
  let { pages: drawings } = redraw({ ...book, pages }, '/art')
  equal(drawings.map(({ id }) => id), ['first', 'next', 'wrap'])
  let { page, fixes } = drawings[2]
  equal(page.referenced_image_paths, ['/art/baker.png', '/art/sheet.jpg'])
  for (let detail of [cast.Kit, start.scene, start.words, pages.back.scene]) {
    ok(page.prompt.includes(detail))
  }
  equal(fixes.map((fix) => fix.referenced_image_paths[0]), [
    '/art/originals/wrap.png',
    '/art/originals/wrap.png',
  ])
})

test('a cover-only redraw uses the binding and full interior count', () => {
  let { pages: [cover] } = redraw({
    ...book,
    product: 'picture',
    interiorPages: 97,
    pages: { wrap: start },
  }, '/art')
  equal(cover.id, 'wrap')
  let { width, height } = pair(products.picture, shown(products.picture, 100))
  equal(cover.size, `${width}x${height}`)
  ok(cover.page.prompt.includes(wrapPrompt(products.picture, 97, start.words)))
})

test('a redraw can use the book’s landmarks and props alongside the supplied layout', () => {
  let world = 'A green springboard with three white stripes.'
  let result = redraw({ ...book, world }, '/art')
  let refs = ['/art/baker.png', '/art/sheet.jpg']
  equal(result.world?.referenced_image_paths, refs)
  ok(result.world?.prompt.includes(world))
  let [{ page: a }, { page: b }] = result.pages
  equal(a.referenced_image_paths, [...refs, '/art/world.png'])
  equal(b.referenced_image_paths, [
    ...a.referenced_image_paths,
    '/art/layout.jpg',
  ])
  ok(a.prompt.includes(world) && b.prompt.includes(world))
})

let facing = {
  '1': start,
  '2': { ...start, words: 'Ready?', spread: true, fixes: ['Mend the boot.'] },
  '3': {
    scene: 'The deep end.',
    words: 'Jump!',
    acting: { Ren: ['Treading water.', 'Eyes wide.'] as [string, string] },
  },
  '4': start,
}

test('a spread is one drawing of both pages, each half with its own cast and words', () => {
  let { pages } = redraw({ ...book, pages: facing }, '/art')
  equal(pages.map(({ id }) => id), ['1', '2', '4'])
  let { size, page, halves, fixes } = pages[1]
  equal(size, '5475x2176')
  if (!halves) throw Error('Missing the two drawings')
  let { first, second } = halves
  equal([first.size, second.size], ['3808x2176', '2704x2176'])
  let has = ({ prompt }: { prompt: string }, ...parts: string[]) =>
    parts.map((part) => prompt.includes(part))
  let parts = ['Ready?', cast.Kit, 'Jump!', cast.Ren]
  equal(has(page, ...parts), [true, true, true, true])
  equal(has(first, ...parts), [false, false, true, true])
  equal(has(second, ...parts), [true, true, false, false])
  // A scene described to the artist of the other page gets drawn there too.
  equal(has(first, facing['2'].scene, facing['3'].scene), [false, true])
  equal(has(second, facing['2'].scene, facing['3'].scene), [true, false])
  equal(second.referenced_image_paths, ['/art/2-begun.png', '/art/sheet.jpg'])
  equal(fixes.map((f) => f.referenced_image_paths[0]), [
    '/art/originals/2.png',
  ])
})

test('a spread that starts on a right-hand page, or puts one character on both, is refused', () => {
  let one = { ...facing['2'], fixes: [] }
  throws(
    () => redraw({ ...book, pages: { '1': one, '2': facing['3'] } }, '/art'),
    /even page/,
  )
  throws(
    () => redraw({ ...book, pages: { '1': start, '2': one } }, '/art'),
    /page after/,
  )
  throws(
    () => redraw({ ...book, pages: { ...facing, '3': start } }, '/art'),
    /Kit on one side/,
  )
})
