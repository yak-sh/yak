// Releasing a draft keeps what its preview wrote on its branch, out of the
// live rows, until a release asks for them (draft-merge.ts): then they merge
// at once where nothing conflicts, and where the preview and the live app
// changed one property, once the person picks a side, never over a live
// write they did not see.
import { equal, ok, test, until } from '@yaks/testing'
import { type Bundle, mint } from '@yaks/graph'
import { short } from '@yaks/id'
import { appStore } from './directory.ts'
import { merges } from './build-door.ts'
import type { Env } from './env.ts'
import { connectorTools } from './connector-tools.ts'
import { ownedBy } from '../../packages/directory/testing.ts'
import { directory, fetch as directoryFetch } from './directory.ts'
import { platform } from './testing.ts'
import { operatorMemory } from '@yaks/operator/testing'
import { handler } from './kernel.ts'
import { type Ctx, recover, TOOLS } from './tools.ts'
import { KERNEL } from '@yaks/store/meta'
import { DRAFT, settled } from '@yaks/release/draft-merge'

let tools = connectorTools.filter(({ name }) => name == 'app_preview')

// What the space's Operator was asked in its store; the rest
// of the builder is the platform's own.
let asks: Bundle[][] = []
let p = platform('draft merge')
let builder = p.env.BUILDER
p.env.BUILDER = {
  ...builder,
  idFromName: (name: string) => builder.idFromName(name),
  get: (id: never) => ({
    fetch: async (req: Request) => {
      if (new URL(req.url).pathname != '/apply') {
        return builder.get(id).fetch(req)
      }
      let rows = await req.json() as Bundle[]
      asks.push(rows)
      return Response.json(rows)
    },
  }),
} as Env['BUILDER']
let env = p.env
let dir = directory({ fetch: (r) => directoryFetch(r, env) })
let ADA = crypto.randomUUID()
let space = await ownedBy(dir, ADA, 'merging')
let ADA_OWNS = { 'x-yak-person': ADA, 'x-yak-role': 'owner' }
let ctx: Ctx = { env, dir, person: ADA }
let run = (name: string, args: Record<string, unknown>) =>
  TOOLS.find((t) => t.name == name)!.run(ctx, args)

await run('app_new', { slug: 'notes', title: 'Notes', access: 'public' })
await run('app_files', {
  app: 'notes',
  files: [
    { path: 'index.html', content: '<html><body>Notes</body></html>' },
    {
      path: 'vocab.json',
      content: JSON.stringify({
        $defs: { note: { properties: { text: { type: 'string' } } } },
      }),
    },
  ],
})
await run('app_deploy', { app: 'notes', message: 'Notes' })
let app = (await dir.app(space, 'notes'))!
let live = () => appStore(env.STORE, space, app, env)
let liveWrite = (bundles: Bundle[]) =>
  live().consume('/apply', (r) => r.json(), {
    method: 'POST',
    body: JSON.stringify(bundles),
  }, ADA_OWNS)
let texts = async () =>
  Object.fromEntries(
    (await live().consume('/query?q=.note', (r) => r.json(), {}, ADA_OWNS))
      .map((r: { entity: { eid: string }; note: { text: string } }) => [
        r.entity.eid,
        r.note.text,
      ]),
  )
let branches = async () =>
  (await live().consume('/branches', (r) => r.json(), {}, KERNEL)).branches
    .map((b: { id: number }) => b.id)
let note = (eid: string, text: string) => ({ entity: { eid }, note: { text } })
// A new draft, previewed, whose pages write `bundles` on its branch: its id
// and branch.
let drafted = async (word: string, bundles: Bundle[]) => {
  await run('app_files', {
    app: 'notes',
    path: 'index.html',
    content: `<html><body>${word}</body></html>`,
  })
  let out = await tools[0].run(ctx, { app: 'notes', screenshot: false })
  let res = await handler.fetch(
    new Request(new URL('api/apply', String(out.value!.url)), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ entities: bundles }),
    }),
    env,
  )
  equal(res.status, 200, await res.clone().text())
  await res.body?.cancel()
  let d = (await dir.drafts(app)).find((d) => d.eid == out.value!.draft)!
  return { draft: d.eid, branch: d.branch! }
}
let said = (out: { text?: string }) => String(out.text ?? JSON.stringify(out))
let release = async (rows?: string) => {
  let out = await run('app_deploy', { app: 'notes', message: 'Next', rows })
  app = (await dir.app(space, 'notes'))!
  return said(out)
}

let [a, b, c] = [0, 1, 2].map(() => crypto.randomUUID())
await liveWrite([note(a, 'live'), note(b, 'live')])

test('a release whose preview conflicts with nothing merges it at once and drops its branch', async () => {
  let { branch } = await drafted('One', [note(b, 'drafted'), note(c, 'new')])
  // The person goes on writing the live app meanwhile.
  await liveWrite([note(a, 'the person’s')])
  let out = await release('all')
  ok(out.includes('merged what the draft'), out)
  equal(await texts(), { [a]: 'the person’s', [b]: 'drafted', [c]: 'new' })
  ok(!(await branches()).includes(branch))
  equal(asks, [])
})

test('a property both changed waits for the person, and their pick merges the rest', async () => {
  let { branch } = await drafted('Two', [note(a, 'mine'), note(c, 'newer')])
  await liveWrite([note(a, 'theirs')])
  let out = await release('all')
  ok(out.includes('waits for the person to pick'), out)
  equal(await texts(), { [a]: 'theirs', [b]: 'drafted', [c]: 'new' })
  ok((await branches()).includes(branch))
  equal(asks.length, 1)
  equal(asks[0].length, 1)
  let [ask] = asks[0] as Record<string, Record<string, unknown>>[]
  equal([ask.filed.assignee, ask.draft_conflict.eid], [ADA, a])
  let said = JSON.stringify(ask)
  for (let was of ['the person’s', 'mine', 'theirs']) {
    ok(said.includes(was), said)
  }
  let store = operatorMemory()
  store.fx.handle({
    draft_merge: (event) => settled(merges(env), store.g, event.entity.eid),
  })
  let [question] = await store.g.apply(asks[0], { trusted: true })
  let answer = async (q: Bundle) => {
    await store.g.apply([{
      entity: q.entity,
      decided: { choice: DRAFT },
      $actor: { by: ADA },
    }], { trusted: true })
    // The answer owes the Operator store's draft_merge run on it, which
    // its pool works (@yaks/operator/operator-channels `handleChannels`).
    await store.fx.work(store.g, undefined, { passes: 1 })
  }
  // Before the answer reaches the merge, the person writes the live value
  // again: the pick they made saw the one before, so they are asked again.
  await liveWrite([note(a, 'theirs again')])
  await answer(question)
  equal(await texts(), { [a]: 'theirs again', [b]: 'drafted', [c]: 'new' })
  let again = await store.g.read('.draft_conflict !decided')
  equal(again.length, 1)
  await answer(again[0])
  equal(await texts(), { [a]: 'mine', [b]: 'drafted', [c]: 'newer' })
  ok(!(await branches()).includes(branch))
})

let d = crypto.randomUUID()

test("a release keeps its preview's rows on the branch, and app_deploy naming the draft merges them later", async () => {
  let before = await texts()
  let { draft, branch } = await drafted('Three', [note(d, 'a test row')])
  let out = await release()
  ok(out.includes("1 row the draft's preview wrote stays on its branch"), out)
  ok(out.includes(`draft: '${draft}', rows: 'all'`), out)
  equal(await texts(), before)
  ok((await branches()).includes(branch))
  let refused = await run('app_deploy', { app: 'notes', draft }).then(
    said,
    (e) => String(e),
  )
  ok(refused.includes("rows: 'all' merges it"), refused)
  let merged = said(
    await run('app_deploy', { app: 'notes', draft, rows: 'all' }),
  )
  ok(merged.includes('notes was released; of the rows'), merged)
  equal(await texts(), { ...before, [d]: 'a test row' })
  ok(!(await branches()).includes(branch))
  equal(await dir.draftRows(app, draft), null)
})

test('discarding a released draft drops the rows its release kept, and the live app never has them', async () => {
  let before = await texts()
  let { draft, branch } = await drafted('Four', [note(d, 'forgotten')])
  await release()
  let out = said(await run('app_files', { app: 'notes', op: 'discard', draft }))
  ok(out.includes('discarded the 1 row'), out)
  equal(await texts(), before)
  ok(!(await branches()).includes(branch))
  equal(await dir.draftRows(app, draft), null)
})

test('a release whose preview wrote nothing keeps no branch', async () => {
  let { draft, branch } = await drafted('Five', [])
  let out = await release()
  ok(!out.includes('stay on its branch'), out)
  ok(!(await branches()).includes(branch))
  equal(await dir.draftRows(app, draft), null)
})

test('a release whose draft added a property gives the live rows its column', async () => {
  await run('app_files', {
    app: 'notes',
    path: 'vocab.json',
    content: JSON.stringify({
      $defs: {
        note: {
          properties: { text: { type: 'string' }, mood: { type: 'number' } },
        },
      },
    }),
  })
  let e = crypto.randomUUID()
  await drafted('Six', [{ entity: { eid: e }, note: { text: 'six', mood: 3 } }])
  await release()
  equal((await texts())[e], undefined)
  await liveWrite([{ entity: { eid: d }, note: { text: 'calm', mood: 1 } }])
  equal((await texts())[d], 'calm')
})

test('a release keeps the preview branch reachable when storing the row count fails', async () => {
  let id = crypto.randomUUID()
  let { draft, branch } = await drafted('Recovered', [note(id, 'kept')])
  let original = ctx.dir
  ctx.dir = {
    ...dir,
    stamp: (mutation, headers) => {
      if (
        mutation.entities.some((row) =>
          (row.draft_rows as { rows?: number })?.rows
        )
      ) {
        throw Error('Count write interrupted')
      }
      return dir.stamp(mutation, headers)
    },
  }
  let out: string
  try {
    out = await release()
  } finally {
    ctx.dir = original
  }
  ok(out.includes(`draft: '${draft}', rows: 'all'`), out)
  equal((await dir.draftRows(app, draft))?.branch, branch)
  let version = app.version
  await run('app_deploy', { app: 'notes', draft, rows: 'all' })
  equal((await texts())[id], 'kept')
  equal((await dir.app(space, 'notes'))!.version, version)
  equal(await dir.draftRows(app, draft), null)
})

test('a deploy cut off before it counted the preview rows counts them as it recovers', async () => {
  let { draft, branch } = await drafted('Cut off', [
    note(crypto.randomUUID(), 'kept'),
  ])
  let cut = false
  let died: Ctx = {
    ...ctx,
    call: mint(),
    dir: {
      ...dir,
      stamp: (mutation, headers) => {
        if (
          mutation.entities.some((row) =>
            (row.draft_rows as { rows?: number })?.rows
          )
        ) {
          cut = true
          return new Promise(() => {})
        }
        return dir.stamp(mutation, headers)
      },
    },
  }
  let args = { app: 'notes', message: 'Cut off' }
  void TOOLS.find((t) => t.name == 'app_deploy')!.run(died, args)
  await until(() => cut, { label: 'the run reached its count' })
  let out = said((await recover({ ...died, dir }, 'app_deploy', args))!)
  ok(out.includes("1 row the draft's preview wrote stays on its branch"), out)
  equal((await dir.draftRows(app, draft))?.rows, 1)
  await run('app_files', { app: 'notes', op: 'discard', draft })
  ok(!(await branches()).includes(branch))
  app = (await dir.app(space, 'notes'))!
})

test('a released draft is named by its short handle, with or without the #', async () => {
  let handles = { Seven: short, Eight: (id: string) => short(id).slice(1) }
  for (let [word, named] of Object.entries(handles)) {
    let { draft, branch } = await drafted(word, [
      note(crypto.randomUUID(), 'short'),
    ])
    await release()
    let out = said(
      await run('app_files', {
        app: 'notes',
        op: 'discard',
        draft: named(draft),
      }),
    )
    ok(out.includes('discarded the 1 row'), out)
    ok(!(await branches()).includes(branch))
  }
  let id = crypto.randomUUID()
  let { draft } = await drafted('Nine', [note(id, 'merged')])
  await release()
  await run('app_deploy', { app: 'notes', draft: short(draft), rows: 'all' })
  equal((await texts())[id], 'merged')
  equal(await dir.draftRows(app, draft), null)
})
