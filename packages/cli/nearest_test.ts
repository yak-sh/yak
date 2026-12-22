/// <reference lib="deno.ns" />
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { nearest } from './nearest.ts'

let words = ['task', 'session', 'secret', 'serve', 'list', 'app_list']

test('a mistyped word finds the words within two edits, closest first', () => {
  assertEquals(nearest('sesion', words), ['session'])
  assertEquals(nearest('secert', words), ['secret'])
  assertEquals(nearest('lst', words), ['list'])
  assertEquals(nearest('app_lst', words), ['app_list'])
  assertEquals(nearest('lit', ['split', 'list', 'lint']), [
    'list',
    'lint',
    'split',
  ])
})

test('a word’s beginning finds the words that start with it', () => {
  assertEquals(nearest('se', words), ['serve', 'secret', 'session'])
  assertEquals(nearest('se', words, 1), ['serve'])
})

test('a word near nothing finds nothing', () => {
  assertEquals(nearest('bogus', words), [])
  assertEquals(nearest('', words), [])
  assertEquals(nearest('ab', ['cd', 'xy']), [])
})
