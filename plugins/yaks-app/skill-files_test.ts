import { equal, ok, test } from '@yaks/testing'
import { MOST, skillFiles } from './skill-files.ts'

let guide = (slug: string, body: string) => ({
  slug,
  title: slug,
  description: 'What it covers.',
  body,
})
let filler = 'word '.repeat(MOST / 8).trim()
let files = skillFiles([
  guide(
    'long',
    `# Long\n\nSee [keys](#asking).\n\n## Set up\n\n${filler}\n\n## Keys\n\n${filler}\n\n### Asking\n\nAsk.\n`,
  ),
  guide('short', '# Short\n\n[Keys](./long.md#asking), [all](./long.md).\n'),
])

test('a long page is an index and a file for each section', () => {
  equal(Object.keys(files), [
    'long/SKILL.md',
    'long/set-up.md',
    'long/keys.md',
    'short/SKILL.md',
  ])
  ok(files['long/SKILL.md'].includes('- [Keys](keys.md): Asking'))
  ok(!files['long/SKILL.md'].includes(filler))
})

test('a link to a section leads to the file that holds it', () => {
  ok(files['long/SKILL.md'].includes('[keys](keys.md#asking)'))
  ok(files['short/SKILL.md'].includes('[Keys](../long/keys.md#asking)'))
  ok(files['short/SKILL.md'].includes('[all](../long/SKILL.md)'))
})
