/// <reference lib="deno.ns" />
// The translation between the page's wire and the store's (page-wire.ts).
// The end-to-end proofs are released_test.ts here and yaks.app's
// serving_test.ts; this is the grammar's own edges, where a value carries the
// character the other wire writes structure with.
import { test } from '@yaks/testing'
import { assertEquals, assertThrows } from '@std/assert'
import { parse } from '@yaks/query'
import { IDEMPOTENCY } from '@yaks/api/log'
import { batched, lined, lineOf, receipt, resend } from './page-wire.ts'

let cases: [string, string][] = [
  // The riders the page writes bare
  ['id=abc', '.entity.eid=abc'],
  ['.doc&limit=10&after=3', '.doc&.limit=10&.after=3'],
  // Everything else is already the same grammar
  ['.doc.title~=cake&.recipe.serves<=4', '.doc.title~=cake&.recipe.serves<=4'],
  ['?doc&.recipe', '?doc&.recipe'],
  // A value the page escaped, so the whole line can be escaped once on the way
  // out: a space, and an `&` that is part of a title rather than a separator
  ['.doc.title~=lemon%20cake', '.doc.title~="lemon cake"'],
  // An `&` is the other wire's separator, so a value carrying one is glued
  // back together with quotes (@yaks/query), as is an escaped space.
  ['.doc.title~=salt%26pepper', '.doc.title~="salt&pepper"'],
  ['.doc.title~=two%20words', '.doc.title~="two words"'],
  ['.doc.title~=a%20.b', '.doc.title~="a .b"'],
  // A list or a range is glued member by member, so it stays a list
  ['.doc.title=lemon%20cake,pie', '.doc.title="lemon cake",pie'],
  ['.doc.title=a%20b,c%26d,e', '.doc.title="a b","c&d",e'],
  ['.at=30s%20ago...now', '.at="30s ago"...now'],
  ['.doc.title="a, b",c%20d', '.doc.title="a, b","c d"'],
  ['.doc.title~=a%20b,c', '.doc.title~="a b,c"'],
  // A bare word is a full-text term and carries no operator
  ['lemon%20drizzle', 'lemon drizzle'],
  ['cake&?doc', 'cake&?doc'],
  // A stray `%` is a value with a `%` in it, not an escape
  ['.doc.title~=100%', '.doc.title~=100%'],
  // The leading `?` a search string arrives with, and nothing at all
  ['?.doc', '.doc'],
  ['', ''],
]

test('a page line, as the store writes it', () => {
  for (let [page, store] of cases) assertEquals(lined(page), store, page)
})

test('wire translation preserves query clauses and quoted values', () => {
  for (
    let q of [
      '.call.source=ba39e5e9-0626-44bc-986d-f8a1471c6409 .count',
      '.build.builder=5914ddc9-63b3-49bb-bf27-7ed74e327353 ?doc .count',
      '(.call.source=a | .call.source=b) .count',
      '.doc.title~="salt & pepper" .count',
      ".doc.title~='salt & pepper' .count",
      '.doc.title~="a&|&b" .count',
      '.doc.title~=cake words',
      '.call.source=a,b .fields=call.source',
      '.doc.title="lemon cake",pie .count',
      '.at="30s ago"...now .count',
      '.comment.reply_to[<=3]->C-1 .count',
    ]
  ) assertEquals(parse(lined(q)), parse(q), q)
  assertEquals(
    parse(lined('(.doc.title~=a%20.b | .doc.title~=salt%26pepper) .count')),
    parse('(.doc.title~="a .b" | .doc.title~="salt&pepper") .count'),
  )
  assertEquals(
    parse(lined('.doc.title~=a%7Cb .count')),
    parse('.doc.title~="a|b" .count'),
  )
})

test('an escaped OR between components stays grammar at the page door', () => {
  for (
    let q of [
      '.guest_message|.image',
      '(.guest_message|.image)',
      '(.guest_message|.image)|.doc',
      '.guest_message|.image|.doc.title~="a|b"',
      '.guest_message|.doc.title~="a .image|b"',
    ]
  ) {
    for (let search of [encodeURI(q), 'q=' + encodeURIComponent(q)]) {
      let url = new URL('https://page.test/api/query?' + search)
      assertEquals(parse(lineOf(url)!), parse(q), search)
    }
  }
})

test('a line escaped whole after the ? is the line ?q= carries', () => {
  for (
    let q of [
      '.farm_change.document="elm-check-counter"&.limit=10000',
      '.doc.title="salt & pepper|x"&?doc',
      ".doc.title='a&b'&?doc",
      '(.doc.title="a|b"|.image)&.limit=3',
      '(.doc.title=a)&(.image.title=b)',
      '.recipe.minutes<=30&!task&.count',
      '.doc.title="50% off"',
      '$t .task; .comment.target=$t',
      'id=x&limit=2',
    ]
  ) {
    let at = (search: string) =>
      lineOf(new URL('https://page.test/api/query?' + search))
    let whole = encodeURIComponent(q)
    assertEquals(at(whole), at('q=' + whole), q)
    // Escaped clause by clause, beside a bare one.
    assertEquals(at(whole + '&.created'), at('q=' + whole + '%26.created'), q)
  }
})

test('an escaped full-text term stays one term', () => {
  let url = new URL('https://page.test/api/query?salt%26pepper&?doc')
  assertEquals(parse(lineOf(url)!), parse('"salt&pepper"&?doc'))
})

test('escaped pipes in values stay literal at the page door', () => {
  for (
    let [q, expected] of [
      ['.doc.title~=a%7Cb', '.doc.title~="a|b"'],
      ['.doc.title~=a)%7Cb', '.doc.title~="a)|b"'],
      ['(.doc.title~=a(b)%7Cc)', '(.doc.title~="a(b)|c")'],
      ['(.doc.title~=a(b)c%7Cd)', '(.doc.title~="a(b)c|d")'],
      ['.doc.title="a .image%7Cb"', '.doc.title="a .image|b"'],
      ['"a .image%7Cb"', '"a .image|b"'],
      [
        '.guest_message%7C.image.title=a%7Cb,c%26d',
        '.guest_message|.image.title="a|b","c&d"',
      ],
    ]
  ) {
    assertEquals(
      parse(lineOf(new URL('https://page.test/api/query?' + q))!),
      parse(expected),
    )
  }
})

test(
  'a batch arrives bare or in a current or published envelope, and never as junk',
  () => {
    let one = [{ entity: { eid: 'e1' }, doc: { title: 'x' } }]
    for (let key of ['bundles', 'entities', 'change']) {
      assertEquals(batched({ [key]: one }), one)
    }
    assertEquals(batched(one), one)
    assertThrows(() => batched({ nope: 1 }), Error, 'bundles')
    assertThrows(() => batched(null), Error, 'bundles')
  },
  { tags: ['published-arguments'] },
)

test('a bundle that names no entity is given one', () => {
  assertEquals(batched([{ doc: { title: 'x' } }]), [
    { doc: { title: 'x' }, entity: { eid: '$new0' } },
  ])
})

test('the answer: the bundles as applied, in the wire they were sent in', () => {
  let cake = {
    entity: { eid: 'e1', num: 4 },
    $alias: '$cake',
    doc: { title: 'Lemon drizzle' },
  }
  let unnamed = { entity: { eid: 'e2' }, $alias: '$new1', doc: { title: 'y' } }
  let gone = { entity: { eid: 'e3' }, tombstone: {} }
  let bundles = [cake, { entity: { eid: 'e2' }, doc: { title: 'y' } }, gone]
  let applied = [cake, unnamed, gone]
  assertEquals(receipt({ entities: [] }, applied), {
    ok: true,
    aliases: { $cake: 'e1' },
    bundles,
  })
  assertEquals(receipt([], applied), bundles)
})

// The door forwards a page's resend identity; the store owns receipt
// persistence and guarded duplicate writes (@yaks/api/log).
test('a resend carries its key on, and an unnamed one carries none', () => {
  let sent = (key?: string) =>
    resend(
      new Request('https://ada.yaks.app/ledger/api/apply', {
        method: 'POST',
        headers: key ? { [IDEMPOTENCY]: key } : {},
      }),
    )
  assertEquals(sent('once'), { [IDEMPOTENCY]: 'once' })
  assertEquals([sent(), sent('')], [{}, {}])
})

test('a misspelling the parser reads keeps its whole value from a page', () => {
  for (
    let [page, means] of [
      ['.app&.doc.title~two%20words', '.app&.doc.title~="two words"'],
      ['.app&.fields:%20doc.title', '.app&.fields=doc.title'],
      [
        '.app&.fields(doc.title,%20doc.body)',
        '.app&.fields=doc.title,doc.body',
      ],
      ['.app&.limit(9)', '.app&.limit=9'],
    ]
  ) assertEquals(parse(lined(page)), parse(means), page)
})
