import { equal, test } from '@yaks/testing'
import { held } from './held.ts'

test('a long text is held beside short ones while they fit', () => {
  let kept = held<string>(50_000)
  let long = 'x'.repeat(30_000)
  kept.set('short', 'a')
  kept.set(long, 'b')
  equal([kept.get('short'), kept.get(long)], ['a', 'b'])
})

test('what a value holds counts, and one past the limit lets nothing else go', () => {
  let kept = held<string>(10, (value) => value.length)
  kept.set('a', '1234')
  kept.set('b', '1234567890')
  equal([kept.get('a'), kept.get('b')], ['1234', undefined])
  kept.set('c', '123456')
  equal([kept.get('a'), kept.get('c')], [undefined, '123456'])
})

test('a text set again counts once', () => {
  let kept = held<number>(4)
  kept.set('ab', 1)
  kept.set('ab', 2)
  kept.set('cd', 3)
  equal([kept.get('ab'), kept.get('cd')], [2, 3])
})
