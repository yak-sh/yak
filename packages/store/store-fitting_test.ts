import { assertEquals, assertStrictEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { preparedDriver, snapshot } from '../sqlite/testing.ts'
import { storeFitting } from './store-fitting.ts'
import { passed, type Shape } from './store-schema.ts'
import type { StoreKind } from './store-words.ts'

let vocab = loadVocab({})
let file = preparedDriver(snapshot(vocab))

let made = (kind: StoreKind = 'app') => {
  let slots = new Map([['name', 'me/app'], ['vocab', '{}']])
  let branches: string[] = [], asked: (string | null | undefined)[] = []
  let kept: string[] = []
  let fitting = storeFitting({
    kind: () => kind,
    shapeOf: (_kind, declared) => {
      asked.push(declared)
      return {
        vocab,
        derived: {},
        beside: [],
        own: false,
        key: `app ${declared}`,
        print: 'fitting print',
        stamp: 'fitting stamp',
      } as unknown as Shape
    },
    versioned: () => false,
    version: () => 'v1',
    driver: () => file,
    read: (key) => slots.get(key) ?? null,
    write: (key, value) => void slots.set(key, value),
    hold: (key, value) => {
      kept.push(key)
      slots.set(key, value)
    },
    branches: () => branches,
    words: (text) => JSON.parse(text),
    take: (body) => body(),
  })
  return { fitting, slots, branches, asked, kept }
}

let draft = JSON.stringify({
  $defs: {
    recipe: { component: true, properties: { serves: { type: 'number' } } },
  },
})

test('a store without branches is fitted to its own words', () => {
  let { fitting } = made()
  let shape = fitting.shape()
  assertStrictEquals(fitting.fitted(shape), shape)
})

test('a branch widens the schema, worked out once while the words stand', () => {
  let { fitting, branches, asked } = made()
  let shape = fitting.shape()
  branches.push(draft)
  let fitted = fitting.fitted(shape)
  assertEquals(Object.keys(JSON.parse(asked[1]!).$defs), ['recipe'])
  assertStrictEquals(fitting.fitted(shape), fitted)
  assertEquals(asked.length, 2)
  branches.push(draft.replace('recipe', 'menu'))
  fitting.fitted(shape)
  assertEquals(Object.keys(JSON.parse(asked[2]!).$defs), ['recipe', 'menu'])
})

test("the platform's own stores hold no branch's words", () => {
  let { fitting, branches } = made('directory')
  branches.push(draft)
  let shape = fitting.shape()
  assertStrictEquals(fitting.fitted(shape), shape)
})

test('a schema found unmoved is kept once, and is not a full fit', () => {
  let { fitting, slots, kept } = made()
  let shape = fitting.shape()
  assertEquals(fitting.unmoved(shape), false)
  passed(file, shape, null, () => [])
  slots.set('schema', shape.stamp)
  assertEquals([fitting.unmoved(shape), fitting.unmoved(shape)], [true, true])
  assertEquals(kept, ['unmoved'])
  assertEquals(fitting.stood(shape), false)
})
