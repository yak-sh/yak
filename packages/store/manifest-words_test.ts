// The words a space's apps share, and what a manifest leaves unsaid
// (manifest-words.ts).
import { equal, test } from '@yaks/testing'
import { assertEquals, assertStringIncludes, assertThrows } from '@std/assert'
import type { PropSchema, VocabDoc } from '@yaks/vocab'
import { manifest } from './manifest.ts'
import {
  homed,
  lending,
  livesIn,
  regrown,
  undescribed,
  unwritten,
  viewed,
} from './manifest-words.ts'

// A manifest in the one form, without every test saying `$defs` and
// `properties` around it. The properties are written as they are declared.
let says = (defs: Record<string, Record<string, PropSchema>>): VocabDoc => ({
  $defs: Object.fromEntries(
    Object.entries(defs).map(([name, props]) => [name, { properties: props }]),
  ),
})

let txt: PropSchema = { type: 'string' }

let num: PropSchema = { type: 'number' }

// One word, one home (T-32728): the second app in a space to name a word does
// not plant it again — it uses it where it lives, and a property it brings
// grows the home's table. What travels is the property's schema, so the
// keywords a borrowed property declares reach the store that plants it
// (T-37546).
test('a word the space already has is a use, not a home', () => {
  let shelf = manifest(says({ book: { title: txt, pages: num } }))
  let homes = {
    book: { at: 'reading-list', props: shelf.$defs!.book.properties! },
  }
  let out = homed(
    manifest(says({ book: { title: txt }, loan: { to: txt } })),
    homes,
  )
  // The word this app is the first to say stays its own; the shared one does
  // not, and the answer says where it lives.
  assertEquals(Object.keys(out.mine.$defs ?? {}), ['loan'])
  assertEquals(out.uses, { book: 'reading-list' })
  assertEquals(out.grows, {})
  assertEquals(livesIn(out.uses), ['uses: book from reading-list'])
  // A manifest that keeps to its own words homes them, borrowing nothing:
  // not the word, and not a property of a type the home would refuse.
  let local = homed(
    manifest({ ...says({ book: { pages: txt } }), local: true }),
    homes,
  )
  assertEquals([Object.keys(local.mine.$defs ?? {}), local.uses], [
    ['book'],
    {},
  ])

  // A property the home has never seen grows the HOME's table, keywords and
  // all.
  assertEquals(
    homed(
      manifest({
        $defs: {
          book: {
            component: true,
            type: 'object',
            properties: { blurb: { type: 'string', search: true } },
          },
        },
      }),
      homes,
    ).grows,
    { 'reading-list': { book: { blurb: { type: 'string', search: true } } } },
  )

  // And the one refusal: the same property, two types, named with both and
  // with the app the word lives in.
  let why = assertThrows(
    () => homed(manifest(says({ book: { pages: txt } })), homes),
    Error,
  ).message
  assertStringIncludes(why, 'book.pages is text here and number in')
  assertStringIncludes(why, 'reading-list, where book lives')
  // It says what works: the home's type, or a name of its own.
  assertStringIncludes(why, 'so declare pages as number as reading-list does')

  // A union is the same type whatever order it lists its members in.
  let tagged = {
    book: {
      at: 'reading-list',
      props: { tags: { type: ['string', 'array'] } } as Record<
        string,
        PropSchema
      >,
    },
  }
  let again = says({ book: { tags: { type: ['array', 'string'] } } })
  assertEquals(homed(manifest(again), tagged).grows, {})
  assertStringIncludes(
    assertThrows(
      () => homed(manifest(says({ book: { tags: txt } })), tagged),
      Error,
    ).message,
    'book.tags is text here and array or text in',
  )
})

test('a rule two apps declare runs in the store of each', () => {
  let waters = { rule: true, match: '.plant, +!watered' }
  let homes = { waters: { at: 'garden', props: {}, schema: waters } }
  let out = homed(manifest({ $defs: { waters } }), homes)
  assertEquals([out.mine.$defs, out.uses], [{ waters }, {}])
  // Nor is another app's rule the home of a component by the same name.
  assertEquals(homed(manifest(says({ waters: { by: txt } })), homes).uses, {})
})

// A home's release that stops naming a word its borrower still declares keeps
// it, a property-free marker as much as a property (T-4338), and reads its
// peers only when it withdraws something.
test('a home keeps what its borrowers still declare', async () => {
  let was = manifest(says({
    marked_page: {},
    book: { title: txt, pages: num },
  })).$defs!
  let peers = () =>
    Promise.resolve([manifest(says({ marked_page: {}, book: { pages: num } }))])
  let next = await lending(
    'home',
    was,
    manifest(says({ book: { title: txt } })),
    peers,
  )
  assertEquals(next.$defs?.marked_page?.properties, {})
  assertEquals(Object.keys(next.$defs?.book.properties ?? {}), [
    'title',
    'pages',
  ])
  let unasked = () => Promise.reject(new Error('read the peers'))
  let same = manifest(
    says({ marked_page: {}, book: { title: txt, pages: num } }),
  )
  assertEquals(await lending('home', was, same, unasked), same)
  let local = { ...manifest(says({ book: { title: txt } })), local: true }
  assertEquals(await lending('home', was, local, unasked), local)
})

test('the components a manifest leaves undescribed are named', () => {
  assertEquals(
    undescribed({
      $defs: {
        meeting: { description: 'One meeting of a board', properties: {} },
        posting: { description: '  ', properties: {} },
        moved: { properties: {} },
        // A lens step and a command are not components.
        seen_was: { lens: true, step: 1, ops: [] },
        add_meeting: { tool: true, description: 'Add one' },
        // Nor is a rule.
        meeting_moves: { rule: true, match: '.meeting, +!moved' },
      },
    } as VocabDoc),
    ['posting', 'moved'],
  )
})

test('a vocabulary that says what each word is leaves nothing to warn of', () => {
  equal(
    unwritten({
      $defs: {
        reading: {
          description: 'A temperature taken, on the forecast page',
          properties: { at: txt },
        },
      },
    }),
    [],
  )
})

test('a reference or a flag with no description is warned of, a plain value not', () => {
  equal(
    unwritten({
      $defs: {
        posting: {
          description: 'A notice on the home page',
          properties: {
            document: { type: 'string', ref: 'document' },
            urgent: { type: 'boolean', description: 'Show it first' },
            until: { type: 'string', format: 'date-time' },
          },
        },
      },
    }),
    [
      'no description yet: posting.document — say what each reference ' +
      'points at and what each flag means',
    ],
  )
})

test("a borrower's release grows its home and keeps what the home said", () => {
  let title = { type: 'string', search: true } as const
  let was = says({ book: { title, old: txt } })
  let { doc, added } = regrown(was, { book: { isbn: txt } }, { book: ['old'] })
  equal(doc.$defs!.book.properties, { title, isbn: txt })
  equal(added, ['book.isbn'])
})

test('the views a manifest names move when a page does, never for a command alone', () => {
  let says = (tools: object) => viewed(JSON.stringify(tools))
  let board = says({ log: { view: 'walk.html' } })
  equal(board, says({ log: { view: 'walk.html' }, find: {} }))
  equal(board == says({ log: { view: 'far.html' } }), false)
  equal([says({ log: {} }), viewed('not json')], ['', ''])
})
