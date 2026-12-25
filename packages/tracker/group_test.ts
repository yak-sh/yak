import { line } from '@yaks/query'
import { equal, ok, test } from '@yaks/testing'
import { type Bundle, Stale } from '@yaks/graph'
import { fixture } from './fixture_test.ts'
import { group, grouped, retained, trim } from './group.ts'
import { restoreTrash } from '@yaks/graph/trash'
import { capture } from './report.ts'
import { comp } from './model.ts'
import { runs } from './tools.ts'
import { valueIn } from '@yaks/tools/value'

let app = crypto.randomUUID(), second = crypto.randomUUID()
let person = crypto.randomUUID(), other = crypto.randomUUID()
let a = 'a'.repeat(40), b = 'b'.repeat(40), c = 'c'.repeat(40)

let occurrence = (
  id: string,
  commit = a,
  scope = app,
  by = person,
): Bundle =>
  capture(new TypeError('missing row 42'), {
    sink: () => {},
    eid: id,
    at: `2026-10-02T00:00:${id.padStart(2, '0')}Z`,
    commit,
    during: { app: scope, kind: 'call' },
    tags: { user_id: by },
  })[0]
let put = async (g: ReturnType<typeof fixture>, row: Bundle) => {
  await g.apply([row], { trusted: true })
  await group(g, row.entity.eid)
}
let bugs = (g: ReturnType<typeof fixture>) => g.read('.bug *')

let explicit = async () => {
  let g = fixture()
  let fence = (message: string) =>
    Object.assign(new Error(message), {
      fault: 'directory serving fence collision',
    })
  let errors = [
    fence('a mover lost its fence'),
    new Error('app write failed', { cause: fence('a writer lost its fence') }),
    new Error('app write failed', { cause: Error('a call timed out') }),
    fence('another app lost its fence'),
  ]
  let samples = errors.map((error, i) =>
    capture(error, {
      sink: () => {},
      during: { app: i == 3 ? second : app, kind: 'exception' },
    })[0]
  )
  for (let sample of samples) await put(g, sample)
  return { samples, g }
}
let sameCause = await explicit()
test('explicit causes group wrapped reports but not similar symptoms or another app', async () => {
  let { samples, g } = sameCause
  let ids = samples.map((sample) => sample.entity.eid)
  let occurrences = new Map(
    (await g.get(ids)).map((row) => [row.entity.eid, row]),
  )
  let [mover, writer, timeout, other] = ids.map((id) => occurrences.get(id)!)
  let eid = comp(mover, 'error').bug
  equal(comp(writer, 'error').bug, eid)
  ok(comp(timeout, 'error').bug != eid)
  ok(comp(other, 'error').bug != eid)
  equal(
    comp((await bugs(g)).find((bug) => bug.entity.eid == eid), 'bug').hits,
    2,
  )
  equal(comp(mover, 'exception').value, 'a mover lost its fence')
  equal(comp(writer, 'exception').value, 'app write failed')
  ok(
    String(comp(writer, 'exception').cause).includes('a writer lost its fence'),
  )
})

let imported = (id: string, marks: Record<string, object> = {}): Bundle => {
  let row = occurrence(id)
  return {
    ...row,
    error: { ...comp(row, 'error'), tags: { migration: 'exception/1' } },
    ...marks,
  }
}
let historical: Record<string, { at: string }> = {
  archived: { at: '2026-09-01T00:00:00.000Z' },
  resolved: { at: '2026-09-02T00:00:00.000Z' },
  notified: { at: '2026-09-03T00:00:00.000Z' },
}
let historyGroup = async (...rows: Bundle[]) => {
  let g = fixture()
  for (let row of rows) await put(g, row)
  return (await bugs(g))[0]
}

let allMarked = await historyGroup(
  imported('1', historical),
  imported('2', historical),
)
test('imported marked samples preserve their group lifecycle and notification history', () => {
  for (let name of Object.keys(historical)) {
    equal(allMarked[name], historical[name])
  }
  equal(comp(allMarked, 'bug').status, 'archived')
  equal(comp(allMarked, 'bug').hits, 2)
})

for (let order of ['marked-first', 'active-first']) {
  let rows = [imported('1', historical), imported('2')]
  let mixed = await historyGroup(
    ...(order == 'marked-first' ? rows : rows.toReversed()),
  )
  test(`an active imported sample keeps its group active (${order})`, () => {
    for (let name of Object.keys(historical)) equal(mixed[name], undefined)
    equal(comp(mixed, 'bug').status, 'open')
    equal(comp(mixed, 'bug').hits, 2)
  })
}

let existingLifecycle = await (async () => {
  let g = fixture()
  await put(g, occurrence('1'))
  let [bug] = await bugs(g)
  let marks = {
    resolved: { at: '2026-10-10T00:00:00.000Z' },
    notified: { at: '2026-10-10T00:00:00.000Z' },
  }
  await g.apply([{ entity: bug.entity, ...marks }], { trusted: true })
  let old = imported('2', historical)
  old.error = { ...comp(old, 'error'), commit: b }
  await put(g, old)
  return { bug: (await bugs(g))[0], marks }
})()
test('importing old samples never changes an existing reporter group lifecycle', () => {
  let { bug, marks } = existingLifecycle
  equal(bug.resolved, marks.resolved)
  equal(bug.notified, marks.notified)
  equal(bug.archived, undefined)
  equal(bug.regressed, undefined)
  equal(comp(bug, 'bug').hits, 2)
})

let existingOpen = await historyGroup(
  occurrence('1'),
  imported('2', historical),
)
test('marked imported samples cannot close an existing open reporter group', () => {
  for (let name of Object.keys(historical)) {
    equal(existingOpen[name], undefined)
  }
  equal(comp(existingOpen, 'bug').status, 'open')
})

let later: Record<string, { at: string }> = {
  archived: { at: '2026-10-10T00:00:00.000Z' },
  resolved: { at: '2026-10-11T00:00:00.000Z' },
  notified: { at: '2026-10-12T00:00:00.000Z' },
}
let latestHistorical = await historyGroup(
  imported('1', historical),
  imported('2', later),
)
test('fully marked imported groups keep the latest historical stamps', () => {
  for (let name of Object.keys(later)) {
    equal(latestHistorical[name], later[name])
  }
})

let laterAction = await (async () => {
  let g = fixture()
  await put(g, imported('1', historical))
  let [bug] = await bugs(g)
  await g.apply([{ entity: bug.entity, ...later }], { trusted: true })
  await put(g, imported('2'))
  return (await bugs(g))[0]
})()
test('later group actions outrank lifecycle inherited from imported samples', () => {
  for (let name of Object.keys(later)) equal(laterAction[name], later[name])
})

let markRace = await (async () => {
  let g = fixture()
  await put(g, imported('1', historical))
  let row = imported('2')
  await g.apply([row], { trusted: true })
  let [bug] = await bugs(g)
  let before = await g.read(line`.error.bug=${bug.entity.eid} *`)
  await g.apply([{
    entity: bug.entity,
    archived: later.archived,
    notified: later.notified,
  }], { trusted: true })
  let refused = false
  try {
    await g.apply(grouped(row, bug, before), { trusted: true })
  } catch (error) {
    refused = error instanceof Stale
  }
  await group(g, row.entity.eid)
  return { refused, bug: (await bugs(g))[0] }
})()
test('an action racing imported grouping is guarded and preserved on retry', () => {
  equal(markRace.refused, true)
  equal(markRace.bug.archived, later.archived)
  equal(markRace.bug.notified, later.notified)
  equal(markRace.bug.resolved, undefined)
  equal(comp(markRace.bug, 'bug').hits, 2)
})

test('grouping counts once, scopes apps, and reads people and status', async () => {
  let g = fixture()
  await put(g, occurrence('1'))
  await put(g, occurrence('2'))
  await group(g, '2')
  let [bug] = await bugs(g)
  equal(comp(bug, 'bug').hits, 2)
  equal(comp(bug, 'doc').title, 'TypeError: missing row 42')
  ok(!('title' in comp(bug, 'bug')))
  equal(comp(bug, 'bug').people, 1)
  equal(comp(bug, 'bug').status, 'open')
  await put(g, occurrence('3', a, app, other))
  equal(comp((await bugs(g))[0], 'bug').people, 2)
  await put(g, occurrence('4', a, second))
  equal((await bugs(g)).length, 2)
})

test('old code counts without reopening; a new commit regresses once', async () => {
  let g = fixture()
  await put(g, occurrence('1'))
  let [bug] = await bugs(g)
  await g.apply([{
    entity: bug.entity,
    resolved: { at: '2026-10-02T00:00:01.000Z' },
    notified: {},
  }], {
    trusted: true,
  })
  await put(g, occurrence('2'))
  equal(comp((await bugs(g))[0], 'bug').status, 'resolved')
  await put(g, occurrence('3', b))
  let [back] = await bugs(g)
  equal(comp(back, 'bug').status, 'open')
  equal(comp(back, 'regressed').error, '3')
  equal(comp(back, 'regressed').message, 'TypeError: missing row 42')
  equal(comp(back, 'regressed').commit, b)
  ok(!back.notified && !back.resolved)
  await g.apply([{ entity: back.entity, archived: {} }], { trusted: true })
  await put(g, occurrence('4', c))
  equal(comp((await bugs(g))[0], 'bug').status, 'archived')
})

let warned = (id: string, at?: string): Bundle => {
  let row = occurrence(id)
  let e = comp(row, 'error')
  return { ...row, error: { ...e, level: 'warning', at: at ?? e.at } }
}

test('a warning joins no bug, and its grouping clears those older than the chart', async () => {
  let g = fixture()
  await put(g, warned('1'))
  await put(g, occurrence('2'))
  let [bug] = await bugs(g)
  await g.apply([{
    entity: bug.entity,
    resolved: { at: '2026-10-02T00:00:03.000Z' },
  }], {
    trusted: true,
  })
  await put(g, warned('4', new Date().toISOString()))
  let [still] = await bugs(g)
  equal([comp(still, 'bug').status, comp(still, 'bug').hits], ['resolved', 1])
  equal((await g.read('.error.level=warning')).map((r) => r.entity.eid), ['4'])
})

// A service's silence, met `minute` minutes in.
let silent = (minute: number, type = 'Unsent', said = 'no compiler') => {
  let error = Object.assign(new Error(said), { name: type })
  error.stack = `${type}: ${said}\n    at ask (file:///srv/ask.ts:1:2)`
  return capture(error, {
    sink: () => {},
    at: new Date(Date.now() - 3_600_000 + minute * 60_000).toISOString(),
    during: { kind: 'call' },
  })[0]
}
let silence = async (...rows: Bundle[]) => {
  let g = fixture()
  for (let row of rows) await put(g, row)
  return g
}
let hits = async (g: ReturnType<typeof fixture>) =>
  (await bugs(g)).map((b) => comp(b, 'bug').hits)
let lasted = await silence(...[0, 10, 20, 25].map((m) => silent(m)))
let [lastedBug] = await bugs(lasted)
let brief = await silence(...[0, 5, 14].map((m) => silent(m)))
let apart = await silence(...[0, 20, 50].map((m) => silent(m)))
let mingled = await silence(
  silent(0),
  silent(10, 'Unsent', 'no phone'),
  silent(20),
)
let theirs = await silence(
  ...['ServFail', 'Busy'].flatMap((t) => [0, 10, 20].map((m) => silent(m, t))),
)

test('a service that keeps not answering opens one bug, which later warnings join', () => {
  equal(comp(lastedBug, 'bug').hits, 2)
  equal(comp(lastedBug, 'bug').status, 'open')
})
test('a brief silence, one met now and then, or two services at once open no bug', async () => {
  equal(await hits(brief), [])
  equal(await hits(apart), [])
  equal(await hits(mingled), [])
})
test("a customer's failing DNS and a call still running open no bug however long", async () => {
  equal(await hits(theirs), [])
})

let versions = await (async () => {
  let g = fixture()
  let versioned = (id: string, version: number, commit: string | null) => {
    let row = occurrence(id)
    row.error = { ...comp(row, 'error'), commit, version }
    return row
  }
  await put(g, versioned('1', 1, null))
  await put(g, versioned('2', 2, a))
  let [bug] = await bugs(g)
  let resolved = { at: '2026-10-02T00:00:02.000Z' }
  await g.apply([{ entity: bug.entity, resolved }], { trusted: true })
  await put(g, versioned('3', 1, null))
  let old = (await bugs(g))[0]
  await put(g, versioned('4', 2, null))
  return { old, back: (await bugs(g))[0] }
})()
test('a version seen without a commit counts without reopening; one seen only beside a commit reopens', () => {
  equal(comp(versions.old, 'bug').status, 'resolved')
  equal(comp(versions.back, 'regressed').error, '4')
})

for (let kind of ['commit', 'version', 'no release']) {
  for (
    let [when, at] of [
      ['before', '2026-10-02T00:00:01.000Z'],
      ['equal', '2026-10-02T00:00:02.000Z'],
      ['after', '2026-10-02T00:00:03.000Z'],
    ]
  ) {
    let g = fixture()
    let first = occurrence('1')
    let row = occurrence('2', b)
    row.error = { ...comp(row, 'error'), at, hits: 7 }
    if (kind == 'version') {
      first.error = { ...comp(first, 'error'), commit: null, version: 1 }
      row.error = { ...comp(row, 'error'), commit: null, version: 2 }
    }
    if (kind == 'no release') {
      first.error = { ...comp(first, 'error'), commit: null }
      row.error = { ...comp(row, 'error'), commit: null }
    }
    await put(g, first)
    let [bug] = await bugs(g)
    let marks = {
      resolved: { at: '2026-10-02T00:00:02.000Z' },
      notified: { at: '2026-10-02T00:00:02.000Z' },
    }
    await g.apply([{ entity: bug.entity, ...marks }], { trusted: true })
    await put(g, row)
    await group(g, row.entity.eid)
    let [result] = await bugs(g)
    let [linked] = await g.get([row.entity.eid])
    test(`an unseen ${kind} ${when} resolution counts and only later occurrences reopen`, () => {
      equal(comp(result, 'bug').hits, 8)
      equal(comp(linked, 'error').bug, bug.entity.eid)
      equal(comp(result, 'bug').last, at)
      if (when == 'after') {
        equal(result.resolved, undefined)
        equal(result.notified, undefined)
        equal(comp(result, 'regressed').error, row.entity.eid)
        equal(comp(result, 'bug').status, 'open')
      } else {
        equal(result.resolved, marks.resolved)
        equal(result.notified, marks.notified)
        equal(result.regressed, undefined)
        equal(comp(result, 'bug').status, 'resolved')
      }
    })
  }
}

test('a delayed observation spanning a deploy counts without reopening its bug', async () => {
  let g = fixture()
  let sample = (at: string, windowStart: string, commit: string) =>
    capture(Error('High CPU usage'), {
      sink: () => {},
      fault: 'usage jump|worker yak|cpuTimeUs',
      at: `2026-10-02T00:00:${at}.000Z`,
      windowStart: `2026-10-02T00:00:${windowStart}.000Z`,
      commit,
    })[0]
  await put(g, sample('01', '00', a))
  let [bug] = await bugs(g)
  let resolved = {
    at: '2026-10-02T00:00:05.000Z',
    live: '2026-10-02T00:00:03.000Z',
    cause: 'a change in the runtime',
    recur: 'yes, if the runtime changes again',
  }
  await g.apply([{ entity: bug.entity, resolved, notified: {} }], {
    trusted: true,
  })
  let straddled = sample('06', '02', b)
  await put(g, straddled)
  let [still] = await bugs(g)
  equal(comp(still, 'bug').hits, 2)
  equal(still.resolved, resolved)
  ok(still.notified && !still.regressed)

  let after = sample('07', '03', a)
  await put(g, after)
  let [back] = await bugs(g)
  equal(comp(back, 'bug').hits, 3)
  equal(comp(back, 'regressed').error, after.entity.eid)
  equal(comp(back, 'regressed').commit, undefined)
  ok(!back.resolved && !back.notified)
})

test('retention preserves the first per commit and historical hit count', async () => {
  let g = fixture()
  for (let i = 1; i <= 6; i++) {
    await put(g, occurrence(String(i), i == 3 ? b : a))
  }
  let [bug] = await bugs(g)
  await trim(g, bug.entity.eid, 2)
  let rows = await g.read('.error *')
  equal(rows.map((b) => b.entity.eid).sort(), ['1', '3', '5', '6'])
  equal(comp((await bugs(g))[0], 'bug').hits, 6)
  equal(retained(rows, 2).size, 4)
  let [entry] = await g.storage.trash!(['2'])
  let saved = entry.bundles.find((b) => b.entity.eid == '2')!
  await restoreTrash(g, entry, { trusted: true })
  let [restored] = await g.get(['2'])
  equal(restored.error, saved.error)
  equal(restored.exception, saved.exception)
  equal(comp((await bugs(g))[0], 'bug').hits, 6)
})

test('retention keeps the newest occurrence of each owner whose stopped work it names', () => {
  let rows = ['ada', 'bo', 'ada', '', '', ''].map((rerun, i) => ({
    entity: { eid: String(i) },
    error: { at: `2026-10-02T00:00:0${i}.000Z`, tags: rerun ? { rerun } : {} },
  }))
  equal([...retained(rows, 2)].sort(), ['1', '2', '4', '5'])
})

test('bug tools mark resolve/archive and show retained occurrences', async () => {
  let g = fixture()
  await put(g, occurrence('1'))
  let [bug] = await bugs(g)
  let call: Bundle = {
    entity: { eid: 'call' },
    call: { args: { bug: bug.entity.eid } },
  }
  let tools = runs()
  equal((valueIn(await tools.bug_show(call, g))?.rows as Bundle[]).length, 2)
  await g.apply(await tools.bug_resolve(call, g), { trusted: true })
  equal(
    valueIn(await tools.bug_list({ entity: { eid: 'list' } }, g))?.rows,
    [],
  )
  await g.apply(await tools.bug_archive(call, g), { trusted: true })
  equal(comp((await bugs(g))[0], 'bug').status, 'archived')
})

test('concurrent grouper snapshots cannot lose a hit or count an eid twice', async () => {
  let g = fixture()
  await put(g, occurrence('1'))
  let a = occurrence('2')
  let b = occurrence('3')
  await g.apply([a, b], { trusted: true })
  let [bug] = await bugs(g)
  let before = await g.read(line`.error.bug=${bug.entity.eid} *`)
  await g.apply(grouped(a, bug, before), { trusted: true })
  let failed = false
  try {
    await g.apply(grouped(b, bug, before), { trusted: true })
  } catch {
    failed = true
  }
  ok(failed)
  await group(g, '3')
  await group(g, '2')
  equal(comp((await bugs(g))[0], 'bug').hits, 3)
})

test('reset groups show their wording and keep the deploy id on the occurrence', () => {
  let fault = 'reset:durable object reset because a newer deploy reached it: #'
  let groups = [
    '708ce874-2bc4-434d-ac0b-6f0c19a69fde',
    '8dc1d4c1-345c-411d-b0e7-75100d6a8236',
  ].map((id) => {
    let words = `Durable Object reset because a newer deploy reached it: ${id}`
    let [row] = capture(Error(words), { sink: () => {}, fault })
    let [sample, bug] = grouped(row, undefined, [])
    // The patch merges into the stored occurrence, which keeps its words.
    let kept = { ...comp(row, 'exception'), ...comp(sample, 'exception') }
    equal(kept.value, words)
    equal(comp(bug, 'doc').title, `Error: ${fault.slice('reset:'.length)}`)
    return bug.entity.eid
  })
  equal(groups[0], groups[1])
})

test('a bug wears the session and work of the occurrence that opened it', async () => {
  let g = fixture()
  let session = crypto.randomUUID(), task = crypto.randomUUID()
  let by = (id: string, commit: string, during: object) => {
    let row = occurrence(id, commit)
    return { ...row, during: { ...comp(row, 'during'), ...during } }
  }
  await put(g, by('1', a, { session, entity: task }))
  await put(g, by('2', a, { session: crypto.randomUUID() }))
  equal(comp((await bugs(g))[0], 'during'), {
    session,
    entity: task,
    kind: 'call',
  })
  let [bug] = await bugs(g)
  await g.apply([{
    entity: bug.entity,
    resolved: { at: '2026-10-02T00:00:02.000Z' },
  }], {
    trusted: true,
  })
  await put(g, occurrence('3', b))
  equal((await bugs(g))[0].during, undefined)
})

test('a probe is grouped with a receipt and no bug, and clears spent probes', async () => {
  let g = fixture()
  let probe = (id: string, grouped?: string): Bundle => ({
    ...occurrence(id),
    probe: grouped ? { grouped } : {},
  })
  let recent = new Date(Date.now() - 60_000).toISOString()
  await g.apply([probe('1', '2026-10-02T00:00:01.000Z'), probe('2', recent)], {
    trusted: true,
  })
  await put(g, probe('3'))
  await group(g, '3')
  let [kept, now] = await g.read('.probe * .order=error.at')
  equal(await bugs(g), [])
  equal([kept.entity.eid, comp(kept, 'probe').grouped], ['2', recent])
  equal([now.entity.eid, comp(now, 'error').bug], ['3', undefined])
  ok(comp(now, 'probe').grouped)
})

test('grouping an occurrence trims its bug to what it keeps', async () => {
  let g = fixture({ retain: 2, enrich: (row) => row })
  for (let i = 1; i <= 4; i++) {
    await g.apply([occurrence(String(i))], { trusted: true })
  }
  let rows = await g.read('.error *')
  equal(rows.map((b) => b.entity.eid).sort(), ['1', '3', '4'])
  equal(comp((await bugs(g))[0], 'bug').hits, 4)
})

let activity = fixture()
test('grouping keeps capped minute counts independently of raw hits', async () => {
  let at = '2026-10-02T00:00:59.000Z'
  let sample = occurrence('minute-burst')
  sample.error = { ...comp(sample, 'error'), at, hits: 60 }
  await put(activity, sample)
  let next = occurrence('minute-next')
  next.error = {
    ...comp(next, 'error'),
    at: '2026-10-02T00:01:00.000Z',
    hits: 7,
  }
  await put(activity, next)
  let [bug] = await activity.read('.bug')
  let minute = Math.floor(Date.parse(at) / 60_000)
  equal(comp(bug, 'bug').minutes, { [minute]: 20, [minute + 1]: 7 })
  equal(comp(bug, 'bug').hits, 67)
})
