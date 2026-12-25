import { equal, test } from '@yaks/testing'
import { failureText } from './freeze.ts'

test('freeze failures retain beginning and ending stderr', () => {
  let diagnostic = 'TypeError: generated export is not a function'
  let source = `${
    'bundle'.repeat(1200)
  }\n${diagnostic}\n    at generated.js:23:1`
  let excerpt = failureText(source)

  equal(excerpt.startsWith(source.slice(0, 1000)), true)
  equal(excerpt.includes('…'), true)
  equal(excerpt.includes(diagnostic), true)
  equal(excerpt.endsWith('    at generated.js:23:1'), true)
})
