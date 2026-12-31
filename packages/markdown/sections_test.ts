import { equal, ok, test } from '@yaks/testing'
import { sections } from './sections.ts'

let joined = (source: string, most: number) => {
  let cut = sections(source, most)
  return cut.lead + cut.sections.map((s) => s.body).join('')
}

let page =
  '# Page\n\nLead.\n\n## Set up\n\nOne.\n\n```sh\n## not a heading\n```\n\n## Set up\n\nTwo.\n'

test('a document is cut at its sections, each under its own anchor', () => {
  let cut = sections(page, 1000)
  equal(cut.lead, '# Page\n\nLead.\n\n')
  equal(cut.sections.map((s) => s.id), ['set-up', 'set-up-2'])
  ok(cut.sections[0].body.includes('## not a heading'))
  equal(joined(page, 1000), page)
})

let long = `## Keys\n\n${'a'.repeat(60)}\n\n### Asking\n\n${
  'b'.repeat(60)
}\n\n### Using\n\n${'c'.repeat(60)}\n`

test('a section too long for one piece is cut at its subheadings', () => {
  let cut = sections(long, 90).sections
  equal(cut.map((s) => s.id), ['keys', 'keys-part-2', 'keys-part-3'])
  equal(cut.map((s) => s.heads.map((h) => h.id)), [
    ['keys'],
    ['asking'],
    ['using'],
  ])
  equal(joined(long, 90), long)
})

let list = `## All\n\n${
  Array.from({ length: 9 }, (_, i) => `- item ${i}\n  more\n`).join('')
}`

test('a list too long for one piece is cut between its items', () => {
  let cut = sections(list, 60).sections
  ok(cut.length > 1)
  ok(cut.every((s) => s.body.length <= 60))
  ok(cut.slice(1).every((s) => s.body.startsWith('- item')))
  equal(joined(list, 60), list)
})
