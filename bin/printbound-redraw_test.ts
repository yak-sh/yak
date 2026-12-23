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
