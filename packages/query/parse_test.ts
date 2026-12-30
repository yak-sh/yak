// Format -> AST, across every operator and literal form, and the equivalence
// that defines the boundary: a parsed string equals the builder calls for it.
// No schema, no vocabulary, no storage appears anywhere here — if a case needed
// one, the design leaked coupling.

import { test } from '@yaks/testing'
import { assert, assertEquals, assertThrows } from '@std/assert'
import {
  absent,
  after,
  and,
  contains,
  count,
  distinct,
  ensure,
  eq,
  every,
  fields,
  gate,
  ge,
  gone,
  gt,
  hasRefs,
  le,
  limit,
  list,
  lt,
  mutable,
  ne,
  near,
  never,
  or,
  order,
  parse,
  present,
  range,
  refs,
  resource,
  retired,
  scalar,
  tally,
  text,
  variable,
  walk,
  want,
} from './mod.ts'

// Each row: a query string, and the builder AST it must parse to.
let cases: [string, ReturnType<typeof and>][] = [
  ['.status=open', and(eq('status', 'open'))],
  ['.priority<=1', and(le('priority', '1'))],
  ['.priority<1', and(lt('priority', '1'))],
  ['.priority>=2', and(ge('priority', '2'))],
  ['.priority>2', and(gt('priority', '2'))],
  ['.status!=done', and(ne('status', 'done'))],
  ['.title~=word', and(contains('title', 'word'))],
  ['.domain=Ops,Eng', and(eq('domain', list('Ops', 'Eng')))],
  // a quoted member may hold what a bare one cannot
  ['.tag="a b",c', and(eq('tag', list('a b', 'c')))],
  // quoted first and last members are still three, never one quoted value
  [".tag='a b',c,'d e'", and(eq('tag', list('a b', 'c', 'd e')))],
  ['.tag="a\\"b",c', and(eq('tag', list('a"b', 'c')))],
  // A quoted value is one literal, as its author typed it: a comma or `..`
  // inside quotes is text. A list of quoted values quotes each member.
  ['.body="Hi, there."', and(eq('body', 'Hi, there.'))],
  ['.tag="a,b"', and(eq('tag', 'a,b'))],
  [".tag='a,b'", and(eq('tag', 'a,b'))],
  [".tag='a..b'", and(eq('tag', 'a..b'))],
  ['.tag="a, b","c"', and(eq('tag', list('a, b', 'c')))],
  ['.tag=x,"a..b"', and(eq('tag', list('x', 'a..b')))],
  ['.tag=x,a..b', and(eq('tag', list('x', range('a', 'b'))))],
  ['$x="a, b"', and({ kind: 'var', name: 'x', value: scalar('a, b') })],
  ['.p="a b".."c d"', and(eq('p', range('a b', 'c d')))],
  ['.p="30s ago"...now', and(eq('p', range('30s ago', 'now', true)))],
  ['.p=1.."c d"', and(eq('p', range('1', 'c d')))],
  ['.p="a..b".."c,d"', and(eq('p', range('a..b', 'c,d')))],
  ['.p="a b"..z,"c d"', and(eq('p', list(range('a b', 'z'), 'c d')))],
  [
    '.entity.eid=root,dependent',
    and(eq('entity.eid', list('root', 'dependent'))),
  ],
  ['.priority=1..5', and(eq('priority', range('1', '5')))],
  ['.priority=1...5', and(eq('priority', range('1', '5', true)))],
  ['.created.at=2026-07-25', and(eq('created.at', scalar('2026-07-25')))],
  // presence and absence
  ['.assignee', and(present('assignee'))],
  // a name vocab.json allows: digits after its first letter
  ['.sol62_book', and(present('sol62_book'))],
  ['.sol62_book.title2=x', and(eq('sol62_book.title2', 'x'))],
  ['!assignee', and(absent('assignee'))],
  ['.created.at', and(present('created.at'))],
  // the rule sigils
  ['+created', and(ensure('created'))],
  ['+!created', and(gate('created'))],
  ['*created', and(mutable('created'))],
  // `-comp` is a removal: what the batch took, which no row can be asked
  ['-created', and(gone('created'))],
  ['.task -claim', and(present('task'), gone('claim'))],
  // a resource is capitalized: it binds beside the components, not among them
  ['#Clock', and(resource('Clock'))],
  ['#3f9a1c2e7b', and(eq('entity.eid', '#3f9a1c2e7b'))],
  [
    '#1234567890 .doc',
    and(eq('entity.eid', '#1234567890'), present('doc')),
  ],
  ['$e', and(variable('e'))],
  ['.entity,+!created', and(present('entity'), gate('created'))],
  ['.entity, +!created', and(present('entity'), gate('created'))],
  ['.entity +!created', and(present('entity'), gate('created'))],
  // `?comp` is the prefix mirror of `!comp`
  ['?doc', and(want('doc'))],
  ['!doc ?former', and(absent('doc'), want('former'))],
  [
    '.task !doc ?former .status=open',
    and(
      present('task'),
      absent('doc'),
      want('former'),
      eq('status', 'open'),
    ),
  ],
  // `,` between clauses is optional; inside a value it stays any-of
  [
    '.status=open,.priority<=1&*task',
    and(
      eq('status', list('open', '.priority<=1')),
      mutable('task'),
    ),
  ],
  ['.task,.doc', and(present('task'), present('doc'))],
  // the dot is accepted, never required, once a token carries an operator
  ['status=open', and(eq('status', 'open'))],
  ['comment.target=T-3', and(eq('comment.target', 'T-3'))],
  [
    '.comment.target.doc.title~=foo',
    and(contains('comment.target.doc.title', 'foo')),
  ],
  ['.pin.x=12', and(eq('pin.x', '12'))],
  // a hyphen inside a word is a letter; `<` before a negative number stays a
  // comparison, never a walk
  ['.blocked-by=T-1', and(eq('blocked-by', 'T-1'))],
  ['.priority<-1', and(lt('priority', '-1'))],
  ['.x<-1.5', and(lt('x', '-1.5'))],
  // rankings and directives
  ['.order=hot', and(order('hot'))],
  ['.order[last]=-doc.title', and(order('-doc.title', true))],
  ['.sort=hot', and(order('hot'))],
  ['.with=created,execution', and(fields('created', 'execution'))],
  ['.sort[last]=-doc.title', and(order('-doc.title', true))],
  ['.sort.direction=asc', and(eq('sort.direction', 'asc'))],
  [
    '.reviews!.sort=asc',
    and({ ...eq('reviews.sort', 'asc'), not: true }),
  ],
  ['.near=T-3', and(near('T-3'))],
  ['.refs=T-3', and(refs('T-3'))],
  ['!refs', and(refs(''))],
  ['.refs', and(hasRefs())],
  ['.count', and(count())],
  ['.distinct=domain', and(distinct('domain'))],
  ['.tally=task.domain', and(tally('task.domain'))],
  ['.fields=pin.x,pin.z~', and(fields('pin.x', 'pin.z~'))],
  ['.fields=*', and(every())],
  // `*` is the widest projection, and only as a whole token: a trailing star
  // on a word stays the full-text prefix term.
  ['*', and(every())],
  ['.recipe&*', and(present('recipe'), every())],
  // `?*` asks for every component, the way `?doc` asks for one
  ['?topic ?* .limit=2', and(want('topic'), every(), limit(2))],
  ['.recipe,?*', and(present('recipe'), every())],
  ['lemo*', and(text('lemo*'))],
  ['.limit=200', and(limit(200))],
  ['.take=200', and(limit(200))],
  ['.after=13882', and(after(13882))],
  // a human id is the same number wearing its display prefix
  ['.after=T-13882', and(after(13882))],
  ['.after=child:abc', and(after('child:abc'))],
  // a content address is an eid, even one written in decimal digits alone
  [`.after=${'20'.padStart(64, '0')}`, and(after('20'.padStart(64, '0')))],
  [`.after=${'7'.repeat(40)}`, and(after('7'.repeat(40)))],
  // the walk: a path, its optional cap, an arrow, one entity
  ['.requires->T-42', and(walk('requires', '->', 'T-42'))],
  ['.requires<-T-42', and(walk('requires', '<-', 'T-42'))],
  ['.requires[<=3]->T-42', and(walk('requires', '->', 'T-42', 3))],
  ['.fork.from[<=2]<-S-7', and(walk('fork.from', '<-', 'S-7', 2))],
  [
    '.requires[cut]->T-42',
    and({ ...walk('requires', '->', 'T-42'), cut: true }),
  ],
  ['requires->T-42', and(walk('requires', '->', 'T-42'))],
  ['.requires<-3fa85f64-5717', and(walk('requires', '<-', '3fa85f64-5717'))],
  // text terms, and a search-style mix
  ['runner', and(text('runner'))],
  ['runner exit', and(text('runner'), text('exit'))],
  ['runner .status=done', and(text('runner'), eq('status', 'done'))],
  // separators: & and whitespace both mean AND
  ['.status=open&.priority<=1', and(eq('status', 'open'), le('priority', '1'))],
  ['.status=open .priority<=1', and(eq('status', 'open'), le('priority', '1'))],
  [
    '.requires[<=2]->T-1&.status=open',
    and(walk('requires', '->', 'T-1', 2), eq('status', 'open')),
  ],
  // a bracket after the operator is part of the value
  ['.title~=x[1]', and(contains('title', 'x[1]'))],
  ['.tag=a[1],b', and(eq('tag', list('a[1]', 'b')))],
]

for (let [q, want] of cases) {
  test(`parse ${q}`, () => assertEquals(parse(q), want))
}

// Every term stands alone: a pasted line parses to the same thing whether the
// terms arrive together or one at a time (the shell-pasting property).
test('each term stands alone', () => {
  let line = '.requires[<=3]->T-42 .status=open ?doc *task !done runner'
  assertEquals(
    parse(line),
    and(...line.split(' ').flatMap((t) => parse(t).clauses)),
  )
})

// The empty query selects nothing.
test('| is OR, looser than the AND of adjacent terms; ( ) groups', () => {
  assertEquals(
    parse('.a=1 .b=2|.c=3'),
    and(or(and(eq('a', '1'), eq('b', '2')), eq('c', '3'))),
  )
  assertEquals(
    parse('.a=1&(.b=2|.c=3&.d=4)'),
    and(eq('a', '1'), or(eq('b', '2'), and(eq('c', '3'), eq('d', '4')))),
  )
  // a group without | is just its terms, flattened into the list
  assertEquals(parse('(.a=1 .b=2)'), and(eq('a', '1'), eq('b', '2')))
  // a group's commas are its clauses' own lists, never a split of the group
  assertEquals(
    parse('.s&(.a=1,2|.b=3)'),
    and(present('s'), or(eq('a', list('1', '2')), eq('b', '3'))),
  )
  // quotes inside a group still glue
  assertEquals(
    parse('(.t~="a|b"|.c=3)'),
    and(or(contains('t', 'a|b'), eq('c', '3'))),
  )
})

// What an agent writes when it means one thing reads as that thing: the
// eid every entity has on its spine, and a component's one property given one
// value as a bundle writes it.
for (
  let [q, means] of [
    ['.eid=T-7', '.entity.eid=T-7'],
    ['.eid!=a1,b2', '.entity.eid!=a1,b2'],
    ['.space{slug="chata"}', '.space.slug="chata"'],
    ['.app{name:"menu"} .doc', '.app.name="menu" .doc'],
    ['.space{slug="claude review"}', '.space.slug="claude review"'],
    ['.check&.select=check.note', '.check&.fields=check.note'],
    ['.doc .fields=doc.title,.doc.body~', '.doc .fields=doc.title,doc.body~'],
    ['.task .fields:doc.title,doc.body', '.task .fields=doc.title,doc.body'],
    ['.fields(doc.title,doc.body) .task', '.fields=doc.title,doc.body .task'],
    ['.house_file{} .limit(500)', '.house_file .limit=500'],
    ['.task .limit:500', '.task .limit=500'],
    ['.task .limit: 5 cake', '.task .limit=5 cake'],
    ['.fields(doc.title, doc.body) .task', '.fields=doc.title,doc.body .task'],
    ['.fields: doc.title .limit( 5 )', '.fields=doc.title .limit=5'],
    ['.order(created.at desc)', '.order=-created.at'],
    ['.order:created.at:desc', '.order=-created.at'],
    ['.task .order:-created.at', '.task .order=-created.at'],
    ['.sort=created.at:desc', '.order=-created.at'],
    ['.order=tool_refusal.at:asc', '.order=tool_refusal.at'],
    ['.task !.assignee', '.task !assignee'],
    ['.task ?.doc', '.task ?doc'],
    ['.task !.@yaks/model:cost', '.task !@yaks/model:cost'],
    ['.meeting?doc', '.meeting&?doc'],
    ['.meeting?@yaks/model:doc', '.meeting&?@yaks/model:doc'],
    ['-.created', '-created'],
    ['+!.created', '+!created'],
    ['+.doc.title=$x', '+doc.title=$x'],
    ['.web.url~cloudflare', '.web.url~=cloudflare'],
    ['doc.title~copy', '.doc.title~=copy'],
    ['.doc.title~a,b', '.doc.title~=a,b'],
    ['.comments!.doc.title~x', '.comments!.doc.title~=x'],
    // `==` is `=`, and `=~` is contains: what the writer meant
    ['.doc.title==cake', '.doc.title=cake'],
    ['.tag==a,b', '.tag=a,b'],
    ['.doc.title=~cake', '.doc.title~=cake'],
    ['.title=~"two words"', '.title~="two words"'],
  ]
) {
  test(`${q} reads as ${means}`, () => assertEquals(parse(q), parse(means)))
}

// A refusal is a SyntaxError naming what the query needs instead. Each row: a
// query, and what its refusal says.
let refused = (rows: [string, string][]) => {
  for (let [q, said] of rows) {
    test(`${q} is refused: ${said}`, () => {
      assertThrows(() => parse(q), SyntaxError, said)
    })
  }
}

refused([
  [".'face", `Unexpected apostrophe "'" in .'face. Use .face. (character 2)`],
  ['.order=face.photo\\', 'Use face.photo. (character 18)'],
  ['.fields=face.photo\\,entity.eid', 'Try q: ".fields=face.photo,entity.eid"'],
  [
    '.plan .fields=?plan,?doc.title~ .limit=1',
    'Try q: ".plan .fields=plan,doc.title~ .limit=1"',
  ],
  ['.order=face.photo,entity', 'Unexpected comma "," after face.photo'],
  [
    '.order=face.photo，entity',
    'Unexpected full-width comma "，" after face.photo',
  ],
  ['.entity.eid=', 'needs an entity id, for example .entity.eid=#3b5bc70420'],
  ['.eid!=', 'needs an entity id, for example .entity.eid!=#3b5bc70420'],
  ['.doc.title=', 'is written !doc.title'],
  ['.doc&.in=', '.in= needs an app after it'],
  // a `!` with a value is no search for its characters
  ['!entry.session=abc', 'Try q: ".entry.session!=abc"'],
  ['.entry !task.status!=open', 'Try q: ".entry .task.status=open"'],
  ['!task.n<3', 'Try q: ".task.n>=3"'],
  ['!task.status=open,done', 'Try q: ".task.status!=open,done"'],
  ['!doc.title~=cake', 'a ! marks a name alone, as in !doc.title'],
  ['!doc.title==cake', 'Try q: ".doc.title!=cake"'],
  ['!doc.title=~cake', 'a ! marks a name alone, as in !doc.title'],
  ['.app{name:', 'a property is queried as .app.<prop>=<value>'],
  [
    '$photo .wedding_photo; $face .face.photo=$photo.wedding_photo.blob .limit=2',
    'separates the bundles of a batch',
  ],
  ['.a=1|', 'empty alternative'],
  ['(.a=1', 'unclosed group'],
  // a directive's property path takes no stray dot, and says what it takes
  ['?app .order=.num', '.order=.num: .order takes a property as comp.prop'],
  ['.order=-.num', '(.order=-created.at, .order=entity.num)'],
  ['.order=', 'or a ranking (hot; search with words; similar with .near)'],
  ['.take=all', '.limit takes a whole number: .limit=200'],
  [
    '.attachment.group .group=attachment.group .count',
    '.attachment.group .tally=attachment.group',
  ],
  [
    '.where=.task.status=open',
    'write the filter directly, for example .task.status=open',
  ],
  [
    '.order=face.photo,entity',
    '.order takes one property. To return several, write .fields=face.photo,entity. Every projected row already includes entity.eid.',
  ],
  ['.distinct=face.photo,entity', 'write .fields=face.photo,entity'],
  ['.tally=face.photo,entity', 'write .fields=face.photo,entity'],
  ['.tool_refusal.at:desc', 'is written .order=-tool_refusal.at'],
  ['.tally=.filed.project', 'with no leading dot: .tally=filed.project'],
  ['.distinct=filed.', '.distinct=filed.project'],
  ['.doc .fields>doc.title', 'Try q: ".doc .fields=doc.title"'],
  // a refusal names its nearest form whenever one is known
  ['.task .doc.title!=', 'Try q: ".task .doc.title"'],
  ['.task .limit={5}', 'Try q: ".task .limit=5"'],
  ['.task .limit>5', 'Try q: ".task .limit=5"'],
  // and a second refusal past the first correction is placed in the fixed query
  [
    '.doc.title^cake .x{a=1,b=2}',
    'With that fixed, q: ".doc.title=cake .x{a=1,b=2}" still fails:\nnot a clause: .x{a=1; a property is queried as .x.<prop>=<value> (character 17)\n.doc.title=cake .x{a=1,b=2}\n                ^',
  ],
  // an operator with spaces around it is refused with the clause it was part of
  [
    '.entity ~= mossvale',
    '.entity ~= mossvale is written .entity~=mossvale: an operator joins a property and its value with no spaces',
  ],
  // `~ =` is one operator in pieces, wherever the spaces fall
  ['.doc.title ~ = cake', 'is written .doc.title~=cake'],
  ['.doc.title ~ =cake', 'is written .doc.title~=cake'],
  ['.doc.title~ = cake', 'is written .doc.title~=cake'],
  ['.doc.title ~', '(.doc.title~=cake)'],
  ['.doc.title = "two words"', 'is written .doc.title="two words"'],
  ['.task (.a=1 | .b >= 2)', '.b >= 2 is written .b>=2'],
  ['= open', '(.doc.title=cake)'],
  ['.requires ->', '(.requires->T-42)'],
])

test('a full-width comma separates clauses, fields and list members', () => {
  assertEquals(
    parse('.face，.face.photo=a，b&.fields=face.photo，entity.eid'),
    parse('.face,.face.photo=a,b&.fields=face.photo,entity.eid'),
  )
  assertEquals(parse('.doc.title="a，b"'), and(eq('doc.title', 'a，b')))
})

test('a directive shapes the whole query, wherever it is written', () => {
  let a = present('a')
  let b = present('b')
  for (
    let q of [
      '.a|.b&.limit=2',
      '.a&.limit=2|.b',
      '.a|.b|.limit=2',
      '(.a|.b .limit=2)',
      '(.a .limit=2)|.b',
    ]
  ) assertEquals(parse(q), and(or(a, b), limit(2)), q)
  assertEquals(
    parse('.c (.a|.b&.order=hot) *'),
    and(present('c'), or(a, b), order('hot'), every()),
  )
  // `.refs` is a reserved name, but it filters
  assertEquals(parse('.a|.refs=T-1'), and(or(a, refs('T-1'))))
})

// A compiler keys its compiled form on the tree, so the same text is read once
// into one tree, and nobody holding it can change it under the others.
test('the same text reads to one tree that no caller can change', () => {
  let tree = parse('.status=open .priority<=1')
  assertEquals(parse('.status=open .priority<=1') === tree, true)
  assertThrows(() => tree.clauses.push(never()), TypeError)
  assertThrows(() => {
    ;(tree.clauses[0] as { op: string }).op = '!='
  }, TypeError)
  // a text read as rules is a different reading of the same text
  assertThrows(() => parse('open', { text: false }), SyntaxError)
  assertEquals(parse('open'), and(text('open')))
})

test('empty query is never', () => {
  assertEquals(parse(''), and(never()))
  assertEquals(parse('   '), and(never()))
})

// A quoted value glues across '&' and whitespace into one predicate; unquoted,
// whitespace ends the value and the rest is the next term.
test('quotes glue a value across & and spaces', () => {
  assertEquals(
    parse('.web.url="https://x/p?a=1&b=2"'),
    and(eq('web.url', 'https://x/p?a=1&b=2')),
  )
  assertEquals(
    parse('.title~="two words"'),
    and(contains('title', 'two words')),
  )
  assertEquals(parse(".status='open wip'"), and(eq('status', 'open wip')))
  assertEquals(
    parse('.title~=two words'),
    and(contains('title', 'two'), text('words')),
  )
  // a backslash escapes inside quotes
  assertEquals(
    parse('.title~="say \\"hi\\""'),
    and(contains('title', 'say "hi"')),
  )
  assertThrows(() => parse('.title~="open'), Error, 'unclosed quote')
  assertThrows(() => parse('.after='), Error, 'entity number or eid')
  assertThrows(() => parse('.limit=T-3'), Error, 'whole number')
})

// A quoted bare word stays one phrase text term; an apostrophe inside a word
// opens nothing.
test('quoted phrase is one text term', () => {
  assertEquals(parse('"two words"'), and(text('two words')))
  assertEquals(parse("'two words'"), and(text('two words')))
  assertEquals(parse("jeff's"), and(text("jeff's")))
})

// A list is one token: a space beside its comma, or an empty member, is refused
// rather than read as the caller's most likely meaning.
test('a list has no spaces and no empty member', () => {
  assertThrows(() => parse('.status=open, wip'), Error, 'no spaces')
  assertThrows(() => parse('.status=open ,wip'), Error, 'no spaces')
  assertThrows(() => parse('.status=open,'), Error, 'no spaces')
  assertThrows(() => parse('.status=open,,wip'), Error, 'no spaces')
  // with a clause on the far side, the comma is the optional separator
  assertEquals(
    parse('.status=open, .p=1'),
    and(eq('status', 'open'), eq('p', '1')),
  )
  assertEquals(
    parse('*trashed, !trashed.at, #Actor'),
    and(mutable('trashed'), absent('trashed.at'), resource('Actor')),
  )
})

// A bare word is one thing wherever it stands: a search term. The component it
// might name is the dot-marked form.
test('a comma between clauses means nothing', () => {
  assertEquals(
    parse('!foo, bar hello there'),
    and(absent('foo'), text('bar'), text('hello'), text('there')),
  )
  assertEquals(parse('!foo, .bar'), and(absent('foo'), present('bar')))
})

// A dot-marked word is the component, present; the same word bare is searched
// for. Quotes make a text term of anything, operators included.
test('the dot tells a component from a word', () => {
  assertEquals(parse('.env'), and(present('env')))
  assertEquals(parse('env'), and(text('env')))
  assertEquals(parse('"comp.prop=1"'), and(text('comp.prop=1')))
})

// `text: false` — a rule, or a saved filter, takes no bare-word search terms.
test('text: false refuses a bare word', () => {
  assertEquals(
    parse('.doc, *task', { text: false }),
    and(present('doc'), mutable('task')),
  )
  assertThrows(
    () => parse('.doc hello', { text: false }),
    SyntaxError,
    `Try q: ${JSON.stringify('.doc "hello"')}`,
  )
  // quoting is how a strict query still asks for a word
  assertEquals(parse('"hello"', { text: false }), and(text('hello')))
})

test('strict rules can bind a resource by handle', () => {
  assertEquals(
    parse('#1234567890', { text: false }),
    and(resource('1234567890')),
  )
})

// A list of ranges, one value.
test('list of ranges', () => {
  assertEquals(
    parse('.priority=1..5,10..20'),
    and(eq('priority', list(range('1', '5'), range('10', '20')))),
  )
})

// The bracket binds to the path and each clause says what it accepts: the
// walk takes one depth cap, nothing else takes any — an unknown qualifier is
// refused by name, never dropped.
refused([
  ['.status[<=3]=open', 'no qualifier'],
  ['.doc[x]', 'no qualifier'],
  ['.order[k=v]=doc.title', 'the one qualifier .order takes is last'],
  ['.order[last]=hot', 'a ranking has no empty values'],
  ['.requires[<=0]->X', 'at least one'],
  ['.requires[<=]->X', 'one depth cap'],
  ['.requires[3]->X', 'one depth cap'],
  ['.requires[cut,<=3]->X', 'one depth cap'],
  ['.requires[<=3,<=4]->X', 'one depth cap'],
  ['.requires[]->X', 'empty qualifier'],
  ['.requires[<=3->X', 'unclosed bracket'],
  ['.requires->', 'one entity'],
  ['.requires->a,b', 'one entity'],
  // a written property takes one value; an unquoted comma makes a list
  ['+doc.body=Hi,there', 'is a list; quote a value'],
  ['+doc.body="Hi, there.",x', 'is a list; quote a value'],
  ['*task.priority=1..3', 'is a range; quote a value'],
  // a kept release's suffix excuses no bracket
  ['.drill[foo]!', 'no qualifier'],
  ['.doc[foo]?', 'no qualifier'],
])

test('whitespace inside the bracket is the bracket’s own', () => {
  assertEquals(
    parse('.requires[ <= 3 ]->T-1'),
    and(walk('requires', '->', 'T-1', 3)),
  )
})

// Malformed or ambiguous forms are refused at the format layer.
test('refusals', () => {
  assertThrows(() => parse('.limit=abc'), Error, 'whole number')
  assertThrows(() => parse('.distinct='), Error, 'names a property')
  assertThrows(() => parse('.refs<3'), Error, '.refs')
  // Mid-path bang is reverse negation; the vocabulary validates the name.
  assertEquals(
    parse('.comments!.status=done'),
    and({ ...eq('comments.status', 'done'), not: true }),
  )
  // the removed syntax of the walk: its bracket is an unknown qualifier
  assertThrows(
    () => parse('.reaches[requires,<=3]=T-42'),
    Error,
    'no qualifier',
  )
  assertThrows(() => parse('?doc[x]'), Error, 'not a clause')
})

refused([
  [
    '.task (.doc.title^cake | .doc.title~pie) .limit=5',
    'Try q: ".task (.doc.title=cake | .doc.title~pie) .limit=5"',
  ],
  // an operator the grammar lacks is never read as one that asks another thing
  ['.doc.title!~cake', 'No operator leaves out a substring'],
  ['.doc.title!~"two words"', '.doc.title~="two words" finds the rows'],
  ['.doc.title*=cake', 'Try q: ".doc.title~=cake"'],
  ['?doc[x]', 'Try q: "?doc"'],
  [
    '.task.status=open, .doc.title^cake',
    'Try q: ".task.status=open, .doc.title=cake"',
  ],
  [
    '.task .comments!.doc.title^cake',
    'Try q: ".task .comments!.doc.title=cake"',
  ],
  ['.task .cake/recipes', `Try q: ${JSON.stringify('.task ".cake/recipes"')}`],
])

// A `~` with nothing after it, or inside braces, is refused with the match it
// meant.
for (
  let [token, meant] of [
    ['.doc.title~', '.doc.title~='],
    ['.deploy{message~"Saved a minute"}', '.deploy.message~="Saved a minute"'],
  ]
) {
  test(`${token} is refused with ${meant}`, () => {
    assertThrows(
      () => parse(token),
      SyntaxError,
      `${token} is written ${meant}`,
    )
  })
}

test('a standalone tilde suggests the contains operator', () => {
  assertThrows(
    () => parse('~'),
    SyntaxError,
    '.doc.title~=cake',
  )
  assertThrows(
    () => parse('.doc.title ~ "two words"'),
    SyntaxError,
    '.doc.title~="two words"',
  )
})

// Kept app releases still send suffix presence and optional forms; each reads
// as the prefix form it has now, in a strict query too.
for (
  let [old, now] of [
    ['.drill!', '.drill'],
    ['.drill!&.doc?', '.drill&?doc'],
    ['.loan?', '?loan'],
    ['.doc.title!', '.doc.title'],
    ['.refs!', '.refs'],
    ['.count!', '.count'],
    ['(.drill!|.doc!)&?created', '(.drill|.doc)&?created'],
    ['.drill!,.doc!', '.drill,.doc'],
    ['.doc.title="Wow!"&.drill!', '.doc.title="Wow!"&.drill'],
    ['.doc.title=Wow!&.drill!', '.doc.title=Wow!&.drill'],
    ['.comments!.doc.title=Wow!&.drill!', '.comments!.doc.title=Wow!&.drill'],
  ]
) {
  test(`a kept release's ${old} reads as ${now}`, () => {
    for (let opts of [{}, { text: false }]) {
      assertEquals(parse(old, opts), parse(now, opts))
    }
  })
}

// Other spellings are refused by their accepted form.
refused(
  [
    ['assignee!', '.assignee'],
    ['loan?', '?loan'],
    ['.assignee!=', '.assignee'],
    ['.assignee=', '!assignee'],
    ['created.at=', '!created.at'],
    ['.refs=', '!refs'],
    ['.doc{title}', '.doc.title'],
    ['.app.name{x=1}', '.app.name.x=1'],
  ].map(([old, now]): [string, string] => [
    `.task ${old}`,
    `${old} is written ${now}`,
  ]),
)

// A reserved word without its bracket is just a raw path here — validating it
// is schema. `.reaches=X` is an ordinary predicate, not a traversal.
test('bracketless reserved word is a plain predicate', () => {
  assertEquals(parse('.reaches=X'), and(eq('reaches', 'X')))
})

// Kept releases still send the `.edges` rider, which nothing answers: each
// spelling reads as the query without it, and is named as retired.
for (
  let rider of [
    '.edges',
    '.edges!',
    '.edges[cites]',
    '.edges[cites]!',
    'edges[referenced,entry.session]',
    '.edges[referenced, entry.session]',
    '.edges[a,b,c]',
    '.edges.peers=status,title',
    'edges.limit=12',
    '.edges.limit=-1',
  ]
) {
  test(`a kept release's ${rider} reads as nothing`, () => {
    for (
      let [q, plain] of [
        [`.post&${rider}`, '.post'],
        [`${rider} .post`, '.post'],
        [`.post|.doc ${rider}`, '.post|.doc'],
        [`.post|${rider}`, '.post'],
      ]
    ) {
      for (let opts of [{}, { text: false }]) {
        assertEquals(parse(q, opts), parse(plain, opts))
        assertEquals(retired(parse(q, opts)), [rider])
      }
    }
  })
}

test('nested reverse negations preserve each quantifier', () => {
  let one = parse('.reviews!.stars=5').clauses[0]
  assertEquals(
    parse('.comments!.reviews!.stars=5'),
    and({
      kind: 'pred',
      path: ['comments'],
      op: '!',
      value: null,
      not: true,
      where: one,
    }),
  )
  assertEquals(
    parse('.comments.reviews!.stars=5'),
    and({ kind: 'pred', path: ['comments'], op: '!', value: null, where: one }),
  )
})

test('a quoted sentence is the one value a rule writes', () => {
  assertEquals(
    parse('+doc.body="Hi, there."'),
    and({
      kind: 'ensure',
      comp: 'doc',
      prop: 'body',
      value: scalar('Hi, there.'),
    }),
  )
})

// A clause head names a word by its bare label, its full label (a namespace's
// label, a colon, the word) or its identity, under every prefix and in a
// directive's path (D-338). The parser keeps each name as written; what it
// means is the vocabulary's to say.
let C = '0f8fad5b-d9cb-469f-a165-70867728950e'
let P = 'abcdef12-abcd-4bcd-abcd-abcdefabcdef'
for (
  let [q, tree] of [
    ['.yourname/trip:cost.euros>10', and(gt('yourname/trip:cost.euros', '10'))],
    ['.@yaks/model:cost', and(present('@yaks/model:cost'))],
    ['!@yaks/model:cost', and(absent('@yaks/model:cost'))],
    ['!media:failed', and(absent('media:failed'))],
    ['.media:failed.at=today', and(eq('media:failed.at', 'today'))],
    ['?@yaks/model:cost', and(want('@yaks/model:cost'))],
    ['+yourname/trip:cost', and(ensure('yourname/trip:cost'))],
    ['-yourname/trip:cost', and(gone('yourname/trip:cost'))],
    ['+!@yaks/model:cost', and(gate('@yaks/model:cost'))],
    [
      '+yourname/trip:cost.euros=5',
      and(ensure('yourname/trip:cost', 'euros', '5')),
    ],
    ['.doc.yourname/a:rating>=4', and(ge('doc.yourname/a:rating', '4'))],
    ['.yourname/trip-2:my-cost', and(present('yourname/trip-2:my-cost'))],
    [`.${C}.${P}>10`, and(gt(`${C}.${P}`, '10'))],
    [`!${C}`, and(absent(C))],
    [`?${C}.${P}`, and(want(`${C}.${P}`))],
    [`+${C}`, and(ensure(C))],
    [`.${C}[<=2]->T-1`, and(walk(C, '->', 'T-1', 2))],
    [
      '.yourname/trip:cost.euros=1,2 .@yaks/model:cost.dollars~=x',
      and(
        eq('yourname/trip:cost.euros', list('1', '2')),
        contains('@yaks/model:cost.dollars', 'x'),
      ),
    ],
    [
      '.fields=yourname/trip:cost.euros,@yaks/model:cost',
      and(fields('yourname/trip:cost.euros', '@yaks/model:cost')),
    ],
    [`.order=-${C}.${P}`, and(order(`-${C}.${P}`))],
    ['.tally=@yaks/model:cost.dollars', and(tally('@yaks/model:cost.dollars'))],
    [
      '.yourname/trip:comment!.doc.title=x',
      and({
        kind: 'pred',
        path: ['yourname/trip:comment', 'doc', 'title'],
        op: '=',
        value: scalar('x'),
        not: true,
      }),
    ],
    // What is not a name stays what it was: a word, or a UUID run on into
    // more of one, is searched for.
    [C, and(text(C))],
    [`.${C}x`, and(text(`.${C}x`))],
    ['trip:cost', and(text('trip:cost'))],
    ['yourname/trip:cost', and(text('yourname/trip:cost'))],
  ] as const
) {
  test(`a head may be a full label or an identity: ${q}`, () =>
    assertEquals(parse(q), tree))
}

refused([
  ['?@yaks/model:cost[x]', 'not a clause'],
])

// An inbox asks after every thread it holds in one line, thousands of ids
// long. A list costs a pass over it, not a pass per member: twenty thousand
// read in a quadratic took seconds.
test('a long any-of list reads in one pass', () => {
  let ids = Array.from({ length: 20000 }, (_, i) => `e${i}`)
  let t = performance.now()
  assertEquals(parse(`.entity.eid=${ids}`), and(eq('entity.eid', list(...ids))))
  let ms = performance.now() - t
  assert(ms < 1000, `read 20000 ids in ${Math.round(ms)}ms`)
})

// A refusal report keeps only the summary, so each names its own mistake.
test('a refusal summary says which spelling was wrong, and none of the value', () => {
  let said = [
    '.doc{title}',
    '!doc.title=cake',
    '.doc.title:desc',
    '.doc.title^cake',
    '.doc.title*=cake',
    '.doc.title!~cake',
    '.doc.title=',
    'doc!',
    '?doc[cake]',
  ].map((q) => {
    try {
      parse(q)
    } catch (e) {
      return (e as { summary: string }).summary
    }
    throw new Error(`${q} was read`)
  })
  assertEquals(new Set(said).size, said.length)
  assert(!said.some((s) => s.includes('cake')))
})
