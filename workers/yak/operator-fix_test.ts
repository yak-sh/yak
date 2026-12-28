import { BROWSER_UA } from './report-testing.ts'
import { test, until } from '@yaks/testing'
import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert'
import { connector, fresh, meta, seed, signIn, unique } from './probe.ts'
import { ai, type Turn } from './testing.ts'
import type { Env } from './env.ts'
import { managePath } from '@yaks/platform/routes'
import { budgetOf } from '@yaks/billing/meter'

let vocab = (defs: Record<string, unknown>) => JSON.stringify({ $defs: defs })
let recipe = { recipe: { properties: { serves: { type: 'number' } } } }
let share = { asm_share: { properties: { code: { type: 'string' } } } }

test('a break starts one Operator run that fixes the app', async () => {
  let script: Turn[] = [
    {
      calls: [{
        name: 'app_files',
        arguments: {
          app: 'msp',
          files: [{
            path: 'vocab.json',
            content: vocab({ ...recipe, ...share }),
          }],
        },
      }],
    },
    {
      calls: [{
        name: 'app_deploy',
        arguments: { app: 'msp', message: 'Release the fix for msp.' },
      }],
    },
    { text: 'Declared asm_share in vocab.json and deployed.' },
    { text: 'Investigated the unknown property.' },
    { text: 'I investigated once the cap was raised.' },
  ]
  let model = ai(script)
  let k = await fresh({ AI: model as Env['AI'] })
  try {
    let slug = unique('fixme')
    let { cookie, eids } = await seed(k, [{ slug, apps: ['msp'] }])
    let agent = connector(k, cookie)
    let app = { space: slug, app: 'msp' }
    await agent.tool('app_files', {
      ...app,
      files: [
        { path: 'index.html', content: '<h1>MSP430</h1>' },
        { path: 'vocab.json', content: vocab(recipe) },
      ],
    })
    await agent.tool('app_deploy', app)

    let write = () =>
      k.at(`${slug}.yaks.app`, '/msp/api/apply', {
        method: 'POST',
        headers: {
          cookie,
          'x-yak-version': '1',
          'content-type': 'application/json',
        },
        body: JSON.stringify([{
          entity: { eid: crypto.randomUUID() },
          asm_share: { code: 'mov #1, r4' },
        }]),
      })
    // The page breaks twice: one break, one run.
    let refused = await Promise.all([write(), write()])
    for (let r of refused) {
      assertEquals(r.status, 400)
      assertStringIncludes(await r.text(), 'asm_share')
    }

    let answered = (n: number) =>
      until(async () => {
        await k.settled()
        return model.asked.length >= n
      })
    await answered(3)
    assertEquals(model.asked.length, 3, 'one run, three turns')
    let tasks = JSON.parse(
      String((await agent.answer('operator_read', { space: slug })).text),
    ).tasks
    assertEquals(tasks.length, 1)
    // A task number naming nothing is answered with the recent ones to use.
    let unknown = await assertRejects(
      () => agent.tool('operator_read', { space: slug, task: 'T-999999' }),
      Error,
      'T-999999 names nothing',
    )
    assertStringIncludes(unknown.message, tasks[0].entity.eid)
    let retry = /Read again with no task, using (\{[^}]+\})\./.exec(
      unknown.message,
    )
    let recent = JSON.parse(
      await agent.tool('operator_read', JSON.parse(retry![1])),
    )
    let read = JSON.parse(
      await agent.tool('operator_read', {
        space: slug,
        task: recent.tasks[0].entity.eid,
      }),
    )
    assertEquals(read.task.entity.eid, tasks[0].entity.eid)

    // The app keeps what it was refused before.
    assertEquals((await write()).status, 200)

    let missing = await k.at(`${slug}.yaks.app`, '/msp/api/query?.nothing', {
      headers: { cookie, 'x-yak-version': '1' },
    })
    assertEquals(missing.status, 400)
    await missing.body?.cancel()
    await answered(4)
    assertEquals(
      JSON.stringify(model.asked[3].input).includes(
        'no component called nothing',
      ),
      false,
    )
    assertStringIncludes(
      await agent.tool('app_errors', app),
      'no component called nothing',
    )
    // It is taken up in the app's one task, where the first fix is in view,
    // never a second run of its own beside it (T-3724).
    assertEquals(
      JSON.parse(
        String((await agent.answer('operator_read', { space: slug })).text),
      ).tasks.length,
      1,
    )
    let files = await agent.tool('app_files', {
      ...app,
      op: 'read',
      path: 'vocab.json',
    })
    assertStringIncludes(files, 'asm_share')

    // A space that spent its model budget keeps the repair until funds return.
    let now = new Date()
    let space = await k.dir.withBudget((await k.dir.at(eids[slug]))!)
    await k.dir.stamp({
      entities: [{
        entity: { eid: eids[slug] },
        meter: {
          month: now.toISOString().slice(0, 7),
          models: budgetOf(space, now),
        },
      }],
    })
    let asked = model.asked.length
    let broke = await k.at(`${slug}.yaks.app`, '/msp/api/query?.spent', {
      headers: { cookie, 'x-yak-version': '1' },
    })
    await broke.body?.cancel()
    await k.settled()
    assertEquals(model.asked.length, asked)

    // Its owner lets it spend past its plan, billed on its subscription.
    await k.dir.stamp({
      entities: [{
        entity: { eid: eids[slug] },
        plan: {
          tier: 'plus',
          customer: 'cus_fix',
          subscription: 'sub_fix',
          status: 'active',
        },
        overage: { cap: 10 },
      }],
    })
    await answered(asked + 1)
    assertEquals(
      JSON.stringify(model.asked.at(-1)!.input).includes(
        'no component called spent',
      ),
      false,
    )
    assertStringIncludes(
      await agent.tool('app_errors', app),
      'no component called spent',
    )
    assertEquals(model.asked.length, asked + 1)

    let colleague = await signIn(k)
    await meta(k).apply([{
      entity: { eid: '$seat' },
      member: { space: eids[slug], person: colleague.person, role: 'owner' },
    }])
    let page = await k.at('yaks.app', managePath('apps', slug), {
      headers: { cookie: colleague.cookie },
    })
    assertEquals(page.status, 200)
    let shown = await page.text()
    assertEquals(shown.includes('unknown component: asm_share'), false)
    assertEquals(shown.includes('See what it did'), false)
  } finally {
    await k.stop()
  }
})

// The Operator is an agent working for the owner, never their own hand
// (M-31958): what it drafts while fixing a break is its session's own draft,
// which says who wrote it, and never the draft the owner's own hand shares.
test("the Operator's draft names its session, not the owner's hand", async () => {
  let model = ai([
    {
      calls: [{
        name: 'app_files',
        arguments: {
          app: 'msp',
          files: [{
            path: 'vocab.json',
            content: vocab({ ...recipe, ...share }),
          }],
        },
      }],
    },
    { text: 'Drafted the declaration.' },
  ])
  let k = await fresh({ AI: model as Env['AI'] })
  try {
    let slug = unique('drafter')
    let { cookie } = await seed(k, [{ slug, apps: ['msp'] }])
    let app = { space: slug, app: 'msp' }
    let agent = connector(k, cookie)
    await agent.tool('app_files', {
      ...app,
      files: [{ path: 'vocab.json', content: vocab(recipe) }],
    })
    await agent.tool('app_deploy', app)
    let broke = await k.at(`${slug}.yaks.app`, '/msp/api/query?.nothing', {
      headers: { cookie, 'x-yak-version': '1' },
    })
    await broke.body?.cancel()
    let drafts = await until(async () => {
      await k.settled()
      let rows = await meta(k).query('.app_draft')
      return rows.length ? rows : null
    }, { timeout: 10_000 })
    let [draft] = drafts.map((r) =>
      r.app_draft as { by?: unknown; via?: string }
    )
    assertEquals([drafts.length, typeof draft.via, !!draft.by], [
      1,
      'string',
      true,
    ])
  } finally {
    await k.stop()
  }
})

test('a broken release reaches the Operator, which can roll back only that app', async () => {
  let model = ai([
    { calls: [{ name: 'app_versions', arguments: { app: 'recipes' } }] },
    { calls: [{ name: 'app_rollback', arguments: { app: 'garden' } }] },
    {
      calls: [{
        name: 'app_rollback',
        arguments: { app: 'recipes', version: 1 },
      }],
    },
    { text: 'Restored the previous recipe release.' },
  ])
  let k = await fresh({ AI: model as Env['AI'] })
  try {
    let slug = unique('releasefix')
    let host = `${slug}.yaks.app`
    let { cookie, eids } = await seed(k, [{
      slug,
      apps: ['recipes', 'garden'],
    }])
    let agent = connector(k, cookie)
    let space = (await k.dir.at(eids[slug]))!
    let live = async (app = 'recipes') => (await k.dir.app(space, app))!.version
    let deploy = async (app: string, content: string) => {
      await agent.tool('app_files', {
        space: slug,
        app,
        path: 'index.html',
        content,
      })
      await agent.tool('app_deploy', { space: slug, app })
    }
    await deploy('recipes', '<h1>Recipe book</h1>')
    await deploy('garden', '<h1>Seedlings</h1>')

    let args = { space: slug, app: 'recipes' }
    assertEquals(await live(), 1)
    assertStringIncludes(
      await (await k.at(host, '/recipes/')).text(),
      'Recipe book',
    )
    await k.settled()
    assertEquals(model.asked.length, 0)

    // A dynamic import cannot always be resolved from the release's files.
    await agent.tool('app_files', {
      ...args,
      files: [
        {
          path: 'index.html',
          content:
            '<h1>New recipes</h1><script type="module" src="./main.js"></script>',
        },
        { path: 'main.js', content: "import('./' + 'missing.js')" },
      ],
    })
    await agent.tool('app_deploy', args)
    let page = await k.at(host, '/recipes/')
    assertEquals(page.status, 200)
    assertStringIncludes(await page.text(), 'New recipes')
    assertEquals(await live(), 2)
    await k.settled()
    assertEquals(model.asked.length, 0)

    let file = `https://${host}/recipes/missing.js`
    let missing = await k.at(host, '/recipes/missing.js')
    assertEquals(missing.status, 404)
    await missing.body?.cancel()
    let report = await k.at(host, '/recipes/api/report', {
      method: 'POST',
      headers: { 'user-agent': BROWSER_UA },
      body: JSON.stringify({
        version: 2,
        page: `https://${host}/recipes/`,
        url: file,
        message: `failed to load script https://${host}/recipes/main.js`,
      }),
    })
    assertEquals(report.status, 204)
    await until(async () => {
      await k.settled()
      return model.asked.length >= 4
    })
    assertEquals(await live(), 1)
    assertEquals(await live('garden'), 1)
    let [first, versions, refused] = model.asked.map(({ input }) =>
      JSON.stringify(input)
    )
    assertEquals(first.includes(file), false)
    assertStringIncludes(await agent.tool('app_errors', args), file)
    assertStringIncludes(first, 'in version 2')
    assertStringIncludes(first, 'app_rollback')
    assertStringIncludes(versions, 'v2 (live)')
    assertStringIncludes(
      refused,
      'this recovery can only roll back the app that broke',
    )
    assertStringIncludes(await agent.tool('app_errors', args), 'recipes v2:')
    assertStringIncludes(
      await (await k.at(host, '/recipes/')).text(),
      'Recipe book',
    )
  } finally {
    await k.stop()
  }
})
