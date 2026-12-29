// The report groups redacted causes without copying caller recovery details.
import { equal, ok, test } from '@yaks/testing'
import { letter, occurrence } from './refusals.ts'

let heard = (tool: string, said: string, args: object = {}, summary?: string) =>
  occurrence(
    { code: 'arguments', said, summary },
    { entity: { eid: 'call' }, call: { args } },
    tool,
    {},
    '2026-12-29T20:00:00Z',
    'test release',
  )

let compared = (operand: string) =>
  `example/notes: Try .doc.title~=${operand} or .doc.body~=${operand}. ` +
  `.doc~=${operand} compares a component. Compare one of its properties. ` +
  `Use the bare word ${operand} to search all indexed text.`

test('component comparisons lose the operand in the diagnosis, both suggestions and the bare search', () => {
  let rows = ['needle', '"hidden, two words"'].map((v) =>
    heard('graph_query', compared(v), { q: `.doc~=${v}` })
  )
  equal(rows[0].content?.body, rows[1].content?.body)
  let { title, body } = letter('report', rows)
  ok(title.endsWith('in 1 group'))
  ok(body.includes('Try .doc.title~=<value> or .doc.body~=<value>'))
  ok(body.includes('.doc~=<value> compares a component'))
  ok(body.includes('Use the bare word <value> to search all indexed text.'))
  ok(!/needle|hidden/.test(body))
})

test('an old query cause cannot copy an inline operand or a full retry into mail', () => {
  let row = heard('graph_query', 'placeholder')
  row.content = {
    body: 'Read .doc.title="secret one","secret two". ' +
      'Try q: ".doc.title=hidden&additional-words".',
  }
  let { body } = letter('report', [row])
  ok(!/secret|hidden|additional-words/.test(body))
  ok(body.includes('.doc.title=<value>'))
  ok(body.includes('Try q: <query>'))
  ok(body.includes('<value> is a query operand'))
  ok(body.includes('<path> a file path'))
  ok(!/\$[123]/.test(body))
})

test('file causes do not keep the requested path, a retry or nearby filenames', () => {
  let path = 'private folder/"note".txt'
  let said = `no file ${path} in live v1. ` +
    `To create it, call app_files(op: "write", path: ${
      JSON.stringify(path)
    }). ` +
    'It holds other.txt.'
  let row = heard('app_files', said, { path }, said)
  equal(row.content?.body, 'No file at <path>.')
  row.content = { body: said } // already kept, not yet mailed
  let patched = heard(
    'app_files',
    `find matched 2 times in ${path} (edits[0])`,
    {
      edits: [{ path }],
    },
  )
  equal(patched.content?.body, 'find matched <n> times in <path>.')
  let { body } = letter('report', [row, patched])
  ok(!/private folder|note|other\.txt/.test(body))
})

test('file history and batch refusals replace literal and JSON-escaped paths', () => {
  let path = `private folder/"note".txt`
  let row = heard(
    'app_files',
    `Could not open ${path}. Try path: ${JSON.stringify(path)}.`,
    { paths: [path] },
  )
  equal(row.content?.body, 'Could not open <path>. Try path: "<path>".')
})
