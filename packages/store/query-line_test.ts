import { parse, whole, windowOf } from '@yaks/query'
import { assertEquals, assertStringIncludes, assertThrows } from '@std/assert'
import { test } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { ram } from '@yaks/ram'
import { matcher } from '@yaks/match'
import { archetypeDoc, archetypes } from '@yaks/archetype'
import {
  addressOf,
  confirmedRefusal,
  firstQueryPage,
  readable,
  scope,
  unasked,
} from './query-line.ts'
import { asking, screened } from '@yaks/platform/listing'

// A line naming only its app reads nothing, and an empty answer reads as an
// empty app; the refusal hands over a line that reads what the app keeps.
let choresVocab = loadVocab({
  $defs: {
    chore: { component: true },
    doc: { component: true, properties: { title: { type: 'string' } } },
  },
})
let chores = graph({ vocab: choresVocab, storage: ram(choresVocab) })
chores.apply([{
  entity: { eid: 'c' },
  chore: {},
  doc: { title: 'sweep' },
}])

let argsOf = (said: string) =>
  [...said.matchAll(/graph_query\(q: ("(?:[^"\\]|\\.)*")\)/g)]
    .map(([, json]) => JSON.parse(json) as string)

// A store answers words and `.near` from its indexes; the vocabulary check
// compiles them too, so it confirms the word the store refused beside them.
for (let q of ['sweep .pick', '.near=c .pick', '.pick']) {
  test(`the current code confirms ${q} refuses .pick`, () => {
    let old = { error: 'Unknown', prop: 'pick' } as const
    assertEquals(confirmedRefusal(q, choresVocab, old)?.name, 'Unknown')
    assertEquals(readable(q, choresVocab), false)
  })
}

test('a line of words and .near over known words is readable', () => {
  assertEquals(readable('sweep .near=c&.chore', choresVocab), true)
})

test('an app-only query suggests a bounded read of the same app', async () => {
  let [retry] = argsOf(unasked('chores').text)
  let selection = scope(retry)
  assertEquals(selection.said, 'chores')
  assertEquals(
    (await chores.read(whole(selection.line))).map((row) => row.entity.eid),
    ['c'],
  )
})

test('a query over budget returns rows and a cursor for the same selection', async () => {
  let selected = ['a', 'b', 'c', 'd', 'e']
  let read = (q: string) => {
    let { line, said } = scope(q)
    let ast = parse(line)
    assertEquals(said, 'chores')
    assertEquals(ast.clauses[0].kind, 'or')
    assertStringIncludes(line, '.order=entity.eid')
    let window = windowOf(ast)
    let size = window.limit!
    if (size > 2) {
      throw Object.assign(
        new Error('Query page exceeds the Store read budget.'),
        { limit: 2 },
      )
    }
    return Promise.resolve(
      selected.slice(selected.indexOf(String(window.after)) + 1).slice(0, size)
        .map((eid) => ({ entity: { eid } })),
    )
  }
  let { rows, note, page } = await firstQueryPage(
    '.chore|.doc&.limit=40&.order=entity.eid&.after=a&.in=chores',
    read,
  )
  assertEquals(rows.map((row) => row.entity.eid), ['b', 'c'])
  assertEquals(page, { after: 'c', left: 38 })
  let [next] = argsOf(note!)
  assertEquals((await read(next)).map((row) => row.entity.eid), ['d', 'e'])
})

test('a row wider than the read budget returns its ID', async () => {
  let { rows, note, page } = await firstQueryPage(
    '.doc&.fields=doc.body&.limit=5',
    (q) => {
      if (!q.includes('.fields=entity.eid')) {
        throw Object.assign(
          new Error('Query page exceeds the Store read budget.'),
          { limit: 0 },
        )
      }
      return Promise.resolve([{ entity: { eid: 'a' } }])
    },
  )
  assertEquals(rows, [{ entity: { eid: 'a' } }])
  assertStringIncludes(note!, 'only entity IDs')
  assertEquals(page, { ids: true })
})

for (
  let [q, position, retry] of [
    ['.x{name, empty |', 3, '.x.name, empty'],
    ['.a||.b', 4, '.a|.b'],
    ['.x.name="some words', 20, '.x.name="some words"'],
  ] as const
) {
  test(`a query syntax refusal locates and repairs ${q}`, () => {
    let error = assertThrows(() => parse(q), SyntaxError)
    assertStringIncludes(error.message, `character ${position})`)
    let suggested = JSON.parse(error.message.split('Try q: ')[1])
    assertEquals(suggested, retry)
    assertEquals(parse(suggested).kind, 'and')
  })
}

// A line naming no component reads what the app keeps, and the store's own
// rows (its archetypes, its effects queue, who may reach it) stay out of the
// answer unless the line names one.
let kept = loadVocab([archetypeDoc, {
  $defs: {
    item: { component: true, properties: { name: { type: 'string' } } },
  },
}])
let store = graph({
  vocab: kept,
  storage: ram(kept),
  plugins: [archetypes()],
})
store.apply([{ entity: { eid: 'milk' }, item: { name: 'milk' } }])

let words = screened((w) => !!kept.comp(w), false)
let rows = await store.read('*')
let queries = new Map(
  ['.limit=5', '*', '.limit=50', '.archetype'].map((
    q,
  ) => [q, matcher(asking(whole(q), words), kept)]),
)
let keptIds = (q: string) => queries.get(q)!(rows).map((b) => b.entity.eid)

test('a read naming no component answers only what the app keeps', () => {
  assertEquals(keptIds('.limit=5'), ['milk'])
})

for (let q of ['*', '.limit=50']) {
  test(`a read of ${q} answers only what the app keeps`, () => {
    assertEquals(keptIds(q), ['milk'])
  })
}

test('a read naming archetypes includes the store archetypes', () => {
  assertEquals(keptIds('.archetype').length > 0, true)
})

test('an app named with its space reads as the two it names, and a space named differently is refused', () => {
  assertEquals(addressOf(undefined, 'checks/card-box'), {
    space: 'checks',
    app: 'card-box',
  })
  assertEquals(addressOf('checks', 'checks/card-box'), {
    space: 'checks',
    app: 'card-box',
  })
  assertEquals(addressOf('checks', 'card-box'), undefined)
  assertThrows(
    () => addressOf('elsewhere', 'checks/card-box'),
    Error,
    'names space checks, and space names elsewhere',
  )
})
