import { equal, ok, test, throws } from '@yaks/testing'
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
  let { swatch, pages: [{ page: a }, { page: b, fixes }] } = redraw(
    book,
    '/art',
  )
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
