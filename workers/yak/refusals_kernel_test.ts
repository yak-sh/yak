// The connector's refusals reach the platform store as occurrences, and the
// hourly wake sends Shep what it has not yet counted.
import { mint } from '@yaks/graph'
import { equal, ok, test } from '@yaks/testing'
import { connector, fresh, meta, seed, unique } from './probe.ts'
import { letter } from '../../packages/cloudflare-mail/testing.ts'
import { INTERNAL } from '@yaks/mail/platform-letter'
import { countedIn, KEPT } from '@yaks/tracker/refusals'
import { Wire } from './stream.ts'
import { state } from './testing.ts'

// The hourly job reads refusals across the entire platform.
let k = await fresh()
let space = unique('refusing')
let them = await seed(k, [{ slug: space, apps: ['notes'] }])
let agent = connector(k, them.cookie)
// Its digit makes it a token whatever hex `unique` draws (refusals.ts VALUES).
let nobody = unique('no_such_tool_0')
// A tool nobody offers, and one admitted to the space that refuses there.
let unknown = await agent.call('tools/call', { name: nobody, arguments: {} })
  .catch((err: Error) => err.message)
let { tools: listed } = await agent.call('tools/list') as {
  tools: { name: string }[]
}
let gone = unique('gone')
let missing = await agent.call('tools/call', {
  name: 'app_files',
  arguments: { space, app: gone, op: 'list' },
})
let command = await agent.call('tools/call', {
  name: 'command',
  arguments: { name: 'list_notes', app: space + '/gone' },
})
let ambiguous = await (async () => {
  let app = { space, app: 'notes' }
  await agent.tool('app_files', {
    ...app,
    path: 'notes.txt',
    content: 'first private line\nsecond private line',
  })
  return await agent.call('tools/call', {
    name: 'app_files',
    arguments: {
      ...app,
      op: 'patch',
      path: 'notes.txt',
      find: 'private',
      replace: 'public',
    },
  })
})()
let q = '.doc.title ~ "private query value"'
let syntax = await agent.call('tools/call', {
  name: 'graph_query',
  arguments: { space, app: 'notes', q },
})
let privateRef = 'An unpublished title'
let show = await agent.call('tools/call', {
  name: 'graph_show',
  arguments: { app: 'notes', ids: [privateRef] },
})
await k.settled()
type Row = {
  tool_refusal: { tool: string; space?: string; session?: string }
  refusal: { code: string }
  content: { body: string }
  counted?: { report: string }
}
let heard = async (tool: string) =>
  (await meta(k).query('.tool_refusal *') as unknown as Row[])
    .filter((r) => r.tool_refusal.tool == tool)

test('an unknown tool suggests listed names and is kept as one occurrence', async () => {
  let suggestions = /^Try (.+)\. Call tools\/list/m.exec(unknown)?.[1]
  ok(
    suggestions?.split(', ').every((name) =>
      listed.some((t) => t.name == name)
    ),
  )
  let rows = (await heard(nobody)) as Row[]
  equal(rows.map((r) => [r.refusal.code, r.content.body]), [[
    'tool',
    'Tool <token> not found',
  ]])
})

test('a refusal inside a space keeps the space and never reaches the tracker', async () => {
  equal(missing.isError, true)
  ok(
    missing.content[0].text.startsWith(
      `app_files: App ${gone} not found in space ${space}.`,
    ),
  )
  ok(missing.content[0].text.includes('Active apps (closest first): notes.'))
  let rows = (await heard('app_files')).filter((r) =>
    r.tool_refusal.space == them.eids[space] && r.refusal.code == 'missing'
  )
  equal(rows.length, 1)
  equal(
    rows[0].content.body,
    'App <app> not found in space <space>.',
  )
  equal(
    k.reported.filter((r) => JSON.stringify(r).includes('app_files')).length,
    0,
  )
})

test('a missing command app is reported with a retry instruction', async () => {
  equal(command.isError, true)
  let rows = await heard('command')
  equal(rows.map((r) => r.content.body), [
    'Command target not found. Call app_list() and use the app’s space and slug.',
  ])
})

test('the connector warns inside a repeated refusal and resets after a successful call', async () => {
  let wires = new Map<unknown, Wire>()
  let k = await fresh({}, (env) => {
    env.WIRE = {
      idFromName: (name) => name,
      get: (id) => {
        let wire = wires.get(id)
        if (!wire) wires.set(id, wire = new Wire(state('', false), {}))
        return wire
      },
    } as typeof env.WIRE
  })
  let space = unique('repeat')
  let { cookie } = await seed(k, [{ slug: space, apps: ['notes'] }])
  let agent = connector(k, cookie)
  let call = (name: string, args: Record<string, unknown>) =>
    agent.call('tools/call', { name, arguments: { space, ...args } })
  let warn = (out: unknown) => JSON.stringify(out).includes('Stop retrying')
  let missed = () => call('app_files', { app: 'gone', op: 'list' })
  for (let n = 0; n < 3; n++) {
    let result = await missed()
    ok(result.isError)
    equal(warn(result), n == 2)
    let conflict = await call('app_new', { slug: 'notes', title: 'Again' })
    ok(conflict.isError)
    equal(warn(conflict), n == 2)
    ok(JSON.stringify(conflict).includes('notes-2'))
    ok(JSON.stringify(conflict).includes('app_deploy'))
  }
  await agent.tool('app_files', { space, app: 'notes', op: 'list' })
  await k.settled()
  equal(warn(await missed()), false)
})

test('query syntax reaches its caller and reports only the grammar and position', async () => {
  equal(syntax.isError, true)
  let answer = syntax.content[0].text
  ok(
    answer.includes(
      'an operator joins a property and its value with no spaces',
    ),
  )
  ok(
    answer.includes(`(character 12)\n${q}&.in=${space}/notes\n           ^`),
    answer,
  )
  ok(answer.includes('Try q:'))
  ok(answer.includes('https://yaks.app/docs/querying'))
  let rows = (await heard('graph_query')).filter((r) =>
    r.refusal.code == 'SyntaxError'
  )
  equal(rows.map((r) => [r.refusal.code, r.content.body]), [[
    'SyntaxError',
    'An operator joins a property and its value with no spaces (character <n>)',
  ]])
})

test('a comparison refusal gives the caller a retry without keeping the operand', async () => {
  let operand = '"a private search"'
  let compared = await agent.call('tools/call', {
    name: 'graph_query',
    arguments: { space, app: 'notes', q: `.doc~=${operand}` },
  })
  ok(compared.isError)
  let answer = compared.content[0].text
  ok(answer.includes(operand))
  ok(answer.includes('compares a component'))
  await k.settled()
  let row = (await heard('graph_query')).find((r) =>
    r.content.body.includes('compares a component')
  )
  ok(row && row.content.body.includes('.doc~=<value>'))
  ok(!row?.content.body.includes('a private search'))
})

test('a graph_show miss returns an empty lookup with details only for the caller', async () => {
  ok(!show.isError)
  ok(show.content.at(-1).text.includes(privateRef))
  equal(await heard('graph_show'), [])
})

test('patch context reaches its caller and is absent from refusal reports', async () => {
  equal(ambiguous.isError, true)
  let answer = JSON.stringify(ambiguous)
  ok(answer.includes('line 1, column 7: first private line'))
  ok(answer.includes('line 2, column 8: second private line'))
  let rows = (await heard('app_files')).filter((r) =>
    r.tool_refusal.space == them.eids[space] && r.refusal.code == 'arguments'
  )
  equal(rows.length, 1)
  equal(rows[0].content.body, 'find matched <n> times in <path>.')
  ok(answer.includes('notes.txt'))
  ok(!rows[0].content.body.includes('private line'))
})

test('the hourly wake sends Shep what it counted', async () => {
  await meta(k).apply([{
    entity: { eid: 'yak-refusals' },
    sweep: { kind: 'refusals' },
    fired: { at: new Date().toISOString() },
  }])
  await k.settled()
  let sent = await letter(k, INTERNAL, nobody)
  ok(sent?.subject.startsWith('yaks.app tool refusals: '))
  let { report } = (await heard(nobody))[0].counted!
  ok(sent?.body.includes(countedIn(report)))
  // The letter's own query finds what it counted.
  let rows = await meta(k).query(countedIn(report)) as unknown as Row[]
  ok(rows.some((r) => r.tool_refusal.tool == nobody))
  // The letter is the report, and says it left.
  let [held] = await meta(k).query(`.entity.eid=${report} *`)
  ok(held.refusal_report && held.delivered)
})

test('a firing a month on forgets what a delivered letter counted, and keeps the letter', async () => {
  let { report } = (await heard(nobody))[0].counted!
  // A row of its own: the hourly wake, due at any moment, writes `fired` on
  // the seeded one, and the job reads what the row holds when it runs.
  await meta(k).apply([{
    entity: { eid: mint() },
    sweep: { kind: 'refusals' },
    fired: { at: new Date(Date.now() + KEPT + 3_600_000).toISOString() },
  }])
  await k.settled()
  equal(await heard(nobody), [])
  ok((await meta(k).query(`.entity.eid=${report} .refusal_report`)).length)
})
