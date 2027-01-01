import { adopt, and, eq, parse } from '@yaks/query'
import { vocab } from './types.ts'
import { test } from '@yaks/testing'
import './testing.ts'
import { assertEquals, assertStringIncludes, assertThrows } from '@std/assert'
import { Unknown } from '@yaks/vocab'
import { scalar } from '@yaks/query'
import {
  fieldsOf,
  matchQuery,
  pageRanked,
  parseQuery,
  resolveRefs,
  windowOf,
} from './query.ts'

let titles = ['a,b', 'a..b', 'a', 'b']
let select = (q: string) => {
  let preds = parseQuery(q)
  return titles.filter((title) => matchQuery({ doc: { title } }, preds))
}

test('browser matching and drops take a quoted value as one literal', () => {
  assertEquals(select('.doc.title="a,b"'), ['a,b'])
  assertEquals(select(".doc.title='a..b'"), ['a..b'])
  assertEquals(adopt(parse('.doc.title="a,b"'), vocab), {
    doc: { title: 'a,b' },
  })
})

test('browser matching reads a bare list, which no drop adopts', () => {
  assertEquals(select('.doc.title=a,b'), ['a', 'b'])
  assertEquals(adopt(parse('.doc.title=a,b'), vocab), {})
})

test('browser matching keeps a quoted list item whole and reads a bare range', () => {
  assertEquals(select('.doc.title="a,b",a'), ['a,b', 'a'])
  assertEquals(select('.doc.title=a..b'), titles)
})

test('browser matching and adoption take a literal AST scalar as one value', () => {
  for (let value of ['a,b', 'a..b']) {
    let preds = [{
      comp: 'doc',
      prop: 'title',
      op: '',
      value,
      operand: scalar(value),
    }]
    assertEquals(
      titles.filter((title) => matchQuery({ doc: { title } }, preds)),
      [value],
    )
    assertEquals(adopt(and(eq('doc.title', scalar(value))), vocab), {
      doc: { title: value },
    })
  }
})

test('saved reference literals resolve as one operand', () => {
  let eid = '11111111-1111-4111-8111-111111111111'
  for (let name of ['person,one', 'person..two']) {
    let seen: string[] = []
    let preds = resolveRefs(
      [{
        comp: 'filed',
        prop: 'assignee',
        op: '',
        value: name,
        operand: scalar(name),
      }],
      (value) => {
        seen.push(value)
        return eid
      },
    )
    assertEquals(seen, [name])
    assertEquals(matchQuery({ filed: { assignee: eid } }, preds), true)
  }
})

test('a web query pages past an entity without a number', () => {
  let win = windowOf(parseQuery('.limit=2&.after=child:abc'))
  assertEquals(win, { limit: 2, after: 'child:abc' })
  assertEquals(
    pageRanked([
      { eid: 'first' },
      { eid: 'child:abc' },
      { eid: 'last' },
    ], win).map((row) => row.eid),
    ['last'],
  )
})

test('a saved reference query resolves against each caller without changing it', () => {
  let line = '.filed.assignee=person'
  for (
    let eid of [
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
    ]
  ) {
    assertEquals(resolveRefs(parseQuery(line), () => eid)[0].value, eid)
    assertEquals(parseQuery(line)[0].value, 'person')
  }
})

test('a drop on a board of everything under a project files it there', () => {
  assertEquals(adopt(parse('.filed.project->p1&.filed.priority=2'), vocab), {
    filed: { project: 'p1', priority: 2 },
  })
  assertEquals(adopt(parse('.filed.project<-p1'), vocab), {})
})

test('the browser refuses a value compared with a component, as every door does', () => {
  let error = assertThrows(() => parseQuery('.doc~=spring'), Unknown)
  assertEquals(error.prop, 'doc')
  assertStringIncludes(error.message, '.doc.title~=spring')
})

test('a component named whole in .fields is each of its columns, as the store answers it', () => {
  let named = fieldsOf(parseQuery('.task&.fields=doc'))
  assertEquals(
    named,
    fieldsOf(parseQuery(
      `.task&.fields=${vocab.props('doc').map((p) => `doc.${p}`)}`,
    )),
  )
})
