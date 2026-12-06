// A platform fix is marked by a line of its commit's message, wherever the
// message's paragraphs put it.
import { equal, test } from '@yaks/testing'
import { fixesIn } from './deploy-fixes.ts'

let bug = '23a52afa-c836-84e5-a573-ee8df736bde0'
let cases: [string, string, string[]][] = [
  [
    'in the trailers',
    `Fix\n\nFixes-Platform-Bug: ${bug}\nCo-Authored-By: A <a@b>`,
    [bug],
  ],
  [
    'set apart from a later trailer',
    `Fix\n\nFixes-Platform-Bug: ${bug}\n\nCo-Authored-By: A <a@b>`,
    [bug],
  ],
  [
    'a task id, across commits, once each',
    `A\n\nFixes-Platform-Bug: T-5954\n\nB\n\nfixes-platform-bug: T-5954\nFixes-Platform-Bug: ${bug}`,
    ['T-5954', bug],
  ],
  [
    'not a placeholder or prose',
    'A `Fixes-Platform-Bug: <bug eid>` marks one.\nFixes-Platform-Bug: <bug eid>',
    [],
  ],
]

for (let [name, messages, fixes] of cases) {
  test(`a marked fix ${name}`, () => equal(fixesIn(messages), fixes))
}
