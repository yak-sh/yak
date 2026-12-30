// The Operator's platform_bug report about a break the tracker already has
// joins that break's bug; only a failure no break records is a bug of its own.
import { operatorMemory } from '@yaks/operator/testing'
import { test } from '@yaks/testing'
import { assertEquals, assertRejects } from '@std/assert'
import type { Bundle } from '@yaks/graph'
import { bugEid, faultOf } from '@yaks/tracker/report'
import { seeded } from './testing.ts'
import { ADA } from '../../packages/identity/testing.ts'
import type { Env } from './env.ts'
import { preparedPlatform } from './testing.ts'
import { operators } from '../../packages/operator/testing-kernel.ts'
import { call } from './tools.ts'
import { noted } from './unseen.ts'
import { ran } from './dispatch.ts'
import { nobody } from '@yaks/platform/caller'
import { within } from '@yaks/workerd/defects'
import { platformBug } from './operator-lent.ts'
import { letterEid } from '@yaks/feedback/support'
import { subjects } from '@yaks/mail'
import { line } from '@yaks/query'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { short } from '@yaks/id'
import { appStore } from './directory.ts'
import { meta } from './speaks.ts'

let platform = (secret: string, vars: Partial<Env> = {}) =>
  preparedPlatform(secret, { BUILDER: operators, ...vars })

let tags = (row: Bundle) =>
  (row.error as { tags?: Record<string, string> } | undefined)?.tags ?? {}

test('platform_bug joins the bug of the break it is about', async () => {
  await using p = platform('unseen-secret')
  let { env } = p
  let { dir, space, app } = await seeded(env)
  let sent: Bundle[] = []
  let send = env.ERRORS!.send.bind(env.ERRORS)
  env.ERRORS = { send: (rows) => (sent.push(...rows), send(rows)) }
  await noted({
    request: 'page /',
    message: "unhandled rejection: Can't find variable: AsyncDisposableStack",
    stack: 'bind@https://yaks.app/__packages/abc/entry-1.js:1:4301',
    version: 41,
  }, { env, space, app })
  let copy = sent.find((r) => tags(r).source == 'app')!
  let source = sent.find((r) => r.entity.eid == tags(copy).occurrence)!
  let ctx = { env, dir, person: ADA }
  let listed = await call(ctx, 'app_errors', { space: 'ada', app: 'cookbook' })
  let id = listed.text.split(' ')[1]

  // No window ever closes: each report is sent as it is made.
  let clock = { now: Date.now, after: () => () => {} }
  let reporter = { ...env, CF_VERSION_METADATA: { id: crypto.randomUUID() } }
  let report = async (args: Record<string, unknown>) => {
    sent.length = 0
    await within(
      reporter,
      {},
      () => platformBug(ctx, space).run(args, {} as never),
      clock,
    )
    return sent.find((r) => r.error)!
  }
  let text = 'The page is clean; @yaks/host uses AsyncDisposableStack.'

  let known = await report({ text, error: id })
  assertEquals(faultOf(known), faultOf(copy))
  assertEquals(known.exception, undefined)
  assertEquals((known.error as { message: string }).message, text)
  assertEquals(tags(known).occurrence, tags(copy).occurrence)
  assertEquals(
    (known.error as { at: string }).at,
    (source.error as { at: string }).at,
  )
  assertEquals(
    (known.error as { commit?: string }).commit,
    (source.error as { commit?: string }).commit,
  )

  let fresh = await report({ text: 'app_deploy lost a file' })
  assertEquals(tags(fresh).waiting, 'operator')
  assertEquals((fresh.error as { fault?: string }).fault, undefined)
  assertEquals(
    (fresh.error as { commit?: string }).commit,
    reporter.CF_VERSION_METADATA.id,
  )
  assertEquals(
    (fresh.error as { message: string }).message,
    'app_deploy lost a file',
  )

  await assertRejects(() => report({ text, error: '#0000000000' }))
})

test('a report about an answered worker 5xx joins the app-specific platform group', async () => {
  await using p = platform('unseen-secret')
  let { env } = p
  let { dir, space, app } = await seeded(env)
  let sent: Bundle[] = []
  let send = env.ERRORS!.send.bind(env.ERRORS)
  env.ERRORS = { send: (rows) => (sent.push(...rows), send(rows)) }
  env.DISPATCH = {
    get: () => ({
      fetch: () => Promise.resolve(new Response('failed', { status: 502 })),
    }),
  }
  let req = new Request('https://ada.yaks.app/cookbook/bank-api/start', {
    method: 'POST',
  })
  await ran(env, space, app, req, nobody)
  let copy = sent.find((r) => tags(r).source == 'app')!
  let ctx = { env, dir, person: ADA }
  let listed = await call(ctx, 'app_errors', { space: 'ada', app: 'cookbook' })
  let id = listed.text.split(' ')[1]
  let text = 'The platform service returned a bad gateway response.'
  sent.length = 0
  await within(
    { ...env, CF_VERSION_METADATA: { id: crypto.randomUUID() } },
    {},
    () => platformBug(ctx, space).run({ text, error: id }, {} as never),
    { now: Date.now, after: () => () => {} },
  )
  let report = sent.find((r) => r.error)!
  assertEquals((report.error as { message: string }).message, text)
  assertEquals(faultOf(report), faultOf(copy))
  assertEquals(tags(report).occurrence, tags(copy).occurrence)
})

test("platform_bug takes the id of a failure the app's own store keeps", async () => {
  await using p = platform('unseen-secret')
  let { env } = p
  let { dir, space, app } = await seeded(env)
  let session = crypto.randomUUID()
  let value = 'unknown prop: .native (closest declared: .notice)'
  await metaOf(appStore(env.STORE, space, app)).apply([
    { entity: { eid: session }, session: { id: session } },
    {
      entity: { eid: '$fault' },
      entry: { session, seq: 1 },
      exception: { type: 'Unknown', value },
      content: { body: `Unknown: ${value}` },
    },
  ], KERNEL)
  let ctx = { env, dir, person: ADA }
  let listed = await call(ctx, 'app_errors', { space: 'ada', app: 'cookbook' })
  let [, id, at] = listed.text.split(' ')
  assertEquals(listed.text.includes(`: session ${short(session)} — `), true)
  let sent: Bundle[] = []
  let send = env.ERRORS!.send.bind(env.ERRORS)
  env.ERRORS = { send: (rows) => (sent.push(...rows), send(rows)) }
  let report = async (args: Record<string, unknown>) =>
    await within(
      { ...env, CF_VERSION_METADATA: { id: crypto.randomUUID() } },
      {},
      () =>
        platformBug(ctx, space).run(
          {
            text: 'A session read a name its store lacks.',
            error: id,
            ...args,
          },
          {} as never,
        ),
      { now: Date.now, after: () => () => {} },
    )
  await report({ app: 'ada/cookbook' })
  let row = sent.find((r) => r.error)!
  assertEquals((row.error as { at: string }).at, at)
  assertEquals(short(tags(row).stored), id)
  assertEquals(tags(row).occurrence, undefined)
  assertEquals(faultOf(row), ':unknown: unknown prop: .#')
  await assertRejects(() => report({ app: 'elsewhere' }))
})

test('platform_bug opens a support thread its answer comes back to', async () => {
  await using p = platform('unseen-secret')
  let { env } = p
  let { dir, space } = await seeded(env)
  let ctx = { env, dir, person: ADA }
  let said = await within(
    { ...env, CF_VERSION_METADATA: { id: crypto.randomUUID() } },
    {},
    () =>
      platformBug(ctx, space).run(
        { text: 'app_transfer refused a Pro space' },
        {} as never,
      ),
    { now: Date.now, after: () => () => {} },
  )
  let thread = String(said).match(/support thread (\S+)\./)?.[1]
  assertEquals(typeof thread, 'string')
  let read = await call(ctx, 'feedback', { thread })
  assertEquals(read.text.includes('app_transfer refused a Pro space'), true)
  let bug = bugEid('', ':app_transfer refused a pro space')
  assertEquals(read.text.includes(`About: ${bug}`), true)
})

test("a follow-up on a report's thread, open or completed, is a message there, not a report", async () => {
  await using p = platform('unseen-secret')
  let { env } = p
  let { dir, space } = await seeded(env)
  let ctx = { env, dir, person: ADA }
  let sent: Bundle[] = []
  let send = env.ERRORS!.send.bind(env.ERRORS)
  env.ERRORS = { send: (rows) => (sent.push(...rows), send(rows)) }
  let report = async (args: Record<string, unknown>) => {
    sent.length = 0
    let said = await within(
      // A binding of its own, so no report waits out another's window.
      { ...env, ERRORS: { ...env.ERRORS! } },
      {},
      () => platformBug(ctx, space).run(args, {} as never),
      { now: Date.now, after: () => () => {} },
    )
    return {
      row: sent.find((r) => r.error),
      thread: String(said).match(/support thread ([0-9a-f-]+)/)?.[1],
    }
  }
  let first = await report({ text: 'task_list missed an open task' })
  let fault = faultOf(first.row!)
  let text = 'Follow-up: the task reads done now, so it may have been a race.'
  let next = await report({ text, thread: first.thread })
  assertEquals(next, { row: undefined, thread: first.thread })

  // Its letter names the bug, so it joins that bug's task.
  let [message] = await meta(env).query(line`.comment.target=${first.thread!}`)
  let [letter] = await meta(env).query(
    line`.entity.eid=${letterEid(message.entity.eid)}&?doc`,
  )
  let { body } = letter.doc as { body: string }
  assertEquals(body.includes(text), true)
  assertEquals(subjects(body), [bugEid('', fault)])

  // Whoever holds the thread reads whether the fault is back.
  await meta(env).apply(
    [{ entity: { eid: first.thread! }, completed: {} }],
    KERNEL,
  )
  let good = 'Retested after the fix: old links still work.'
  let after = await report({ text: good, thread: first.thread })
  assertEquals(after, { row: undefined, thread: first.thread })
  let told = await meta(env).query(line`.comment.target=${first.thread!}&?doc`)
  assertEquals(
    told.some((r) => (r.doc as { body: string }).body.includes(good)),
    true,
  )

  // The same fault reported anew is an occurrence.
  let again = await report({ text: 'task_list missed an open task' })
  assertEquals(faultOf(again.row!), fault)

  let apart = await report({ text, thread: crypto.randomUUID() })
  assertEquals((apart.row!.error as { fault?: string }).fault, undefined)
})

test('a report about what a yak.sh session made names that session', async () => {
  await using p = platform('unseen-secret')
  let { env } = p
  let { dir, space } = await seeded(env)
  let sent: Bundle[] = []
  let send = env.ERRORS!.send.bind(env.ERRORS)
  env.ERRORS = { send: (rows) => (sent.push(...rows), send(rows)) }
  let { g } = operatorMemory()
  let [task, run] = [crypto.randomUUID(), crypto.randomUUID()]
  await g.apply([{
    entity: { eid: task },
    task: {},
    doc: { title: 'water the made-up ferns' },
    yak_run: { id: run },
  }], { trusted: true })
  await within(
    { ...env, CF_VERSION_METADATA: { id: crypto.randomUUID() } },
    {},
    () =>
      platformBug({ env, dir, person: ADA }, space, g).run(
        { text: `${task} has no notice in Updates` },
        {} as never,
      ),
    { now: Date.now, after: () => () => {} },
  )
  let { session, kind } = sent.find((r) => r.error)!.during as {
    session: string
    kind: string
  }
  assertEquals([session, kind], [run, 'made'])
})
