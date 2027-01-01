// A release through the connector's door runs in the object it may outlast
// its caller in (@yaks/connector/outlasted-call), as the caller, and answers what it released.
import { cleanup, type Clock, clock, test, until } from '@yaks/testing'
import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert'
import { mint } from '@yaks/graph'
import { DEPLOY_RECEIPTS, IDEMPOTENCY } from '@yaks/api/headers'
import { texts } from '@yaks/tools'
import { imagesIn, valueIn } from '@yaks/tools/value'
import { connector, fresh, seed, unique } from './probe.ts'
import { HELLO } from '../../packages/mcp/testing.ts'
import { sugared } from './agent.ts'
import { operatorContext } from './operator-lent.ts'
import { outlasts, reset } from './outlast-testing.ts'
import { PATIENCE } from '@yaks/tools/outlast'
import { previewWait } from '@yaks/platform/routes'
import { resultTools } from './result-tools.ts'
import { TOOLS } from './tools.ts'
import { sandboxes } from '../../packages/sandbox/testing.ts'
import type { Env } from './env.ts'
import { compiled as compiledFile, strip } from '@yaks/esbuild/strip'
import { evaluate } from '../../packages/code-mode/testing.ts'
import { compiler } from '../../packages/esbuild/testing.ts'
import { buildPreview } from './preview.ts'
import { RECORD, SETTLE } from '@yaks/release/preview'
import { decode, META } from '@yaks/platform/release-index'
import { apart } from '@yaks/workerd/hops'

// One kernel for the file. A case lends the kernel's bindings what it needs,
// and they are put back as it ends; what the kernel reported before it began
// is not its own.
let k = await fresh()
let lend = async (bindings: Partial<Env>, prepare?: (env: Env) => void) => {
  await k.flushReports()
  k.reported.length = 0
  let before = { ...k.env }
  Object.assign(k.env, bindings)
  prepare?.(k.env)
  cleanup(() => {
    for (let key of Object.keys(k.env)) {
      if (!(key in before)) delete k.env[key as keyof Env]
    }
    Object.assign(k.env, before)
  })
}

// What the kernel reported since the case began, a line each, so a case that
// expects nothing says what it heard within the lines a failure is cut to.
let failures = () =>
  k.reported.filter((row) => row.error).map(({ error, exception }) => {
    let { fault, level, tags } = error as Record<string, unknown>
    let { type, value } = (exception ?? {}) as Record<string, unknown>
    return JSON.stringify({ type, value, fault, level, tags })
  })

// Each case's own person and space, seeded as the file loads, with an app
// named site where the case works on one.
let seeded = async (apps: Record<string, string[]>) => {
  let made: Record<
    string,
    { space: string } & Awaited<ReturnType<typeof seed>>
  > = {}
  for (let [name, its] of Object.entries(apps)) {
    let space = unique(name)
    made[name] = { space, ...await seed(k, [{ slug: space, apps: its }]) }
  }
  return made
}
let site = ['site']
let sites = await seeded({
  lostRun: [],
  writeBegun: [],
  cut: site,
  deploy: site,
  replayDeploy: site,
  feedback: site,
  recovers: site,
  operatorDeploy: site,
  admin: site,
  burst: site,
  remade: site,
  moved: site,
  resumes: site,
  pins: site,
  sandbox: [],
  parallel: site,
  rejoined: site,
  link: site,
  sandboxWait: [],
})

// The clock moved a patience at a time until `work` ends: a call sets its
// wait once it reaches its object, which in a runtime busy with other work
// can come after a single move has passed it by.
let waited = async <T>(time: Clock, work: Promise<T>) => {
  let done = false
  let end = () => void (done = true)
  work.then(end, end)
  while (!done) await time.advance(PATIENCE)
  return await work
}

let scriptOf =
  (agent: ReturnType<typeof connector>) => async (script: string) => {
    let out = await agent.call('tools/call', {
      name: 'code_mode',
      arguments: { script },
    })
    if (out.isError) throw Error(out.content[0].text)
    return out.structuredContent
  }

// A script whose object is replaced under it once it began a write is never
// run again: the gateway sends the same key to the object made in its place,
// which says the write may have happened. How the door and object answer a
// call cut before its effect, or a reply lost once its run ended, is
// outlast-object_test.ts's.
test('the gateway does not repeat a code_mode write after losing its run', async () => {
  let time = clock(Date.now())
  let committed = Promise.withResolvers<void>()
  let dropped = Promise.withResolvers<never>()
  let finished = Promise.withResolvers<void>()
  let keys: string[] = []
  let runs = 0
  let restart = () => {}
  await lend({ ESBUILD: compiler() }, (env) => {
    restart = outlasts(env, {
      time,
      invoke: (send, key) => {
        keys.push(key)
        let reply = send()
        return keys.length == 1 ? Promise.race([reply, dropped.promise]) : reply
      },
    })
    env.CODE_MODE = async (...args) => {
      runs++
      let answer = await evaluate(args[0], args[1], args[2])
      committed.resolve()
      await finished.promise
      return answer
    }
  })
  try {
    let { space, cookie } = sites.lostRun
    let agent = connector(k, cookie)
    let answer = scriptOf(agent)(
      `let result = await tools.yaks.app_new({
        space: ${JSON.stringify(space)}, slug: 'kept', title: 'Kept'
      })
      if (result.isError) throw Error(JSON.stringify(result));
      return 'created'`,
    )
    let checked = assertRejects(
      () => answer,
      Error,
      'Check what changed before asking again',
    )
    await Promise.race([
      committed.promise,
      checked.then(() => {
        throw Error('The gateway answered before the reset')
      }),
    ])
    restart()
    dropped.reject(reset())
    await checked
    assertEquals(runs, 1)
    assertEquals(keys, [keys[0], keys[0]])
    assertStringIncludes(
      (await agent.answer('app_list', { space })).text,
      'kept',
    )
  } finally {
    finished.resolve()
  }
})

test('a code_mode result handle waits for the original invocation', async () => {
  let time = clock(Date.now())
  let started = Promise.withResolvers<void>()
  let ready = Promise.withResolvers<void>()
  let runs = 0
  let restart = () => {}
  await lend({ ESBUILD: compiler() }, (env) => {
    restart = outlasts(env, { time })
    env.CODE_MODE = async (...args) => {
      runs++
      started.resolve()
      await ready.promise
      return await evaluate(args[0], args[1], args[2])
    }
  })
  try {
    let agent = connector(k, k.owner.cookie)
    let result = agent.call('tools/call', {
      name: 'code_mode',
      arguments: { script: 'const answer: number = 21 * 2; return answer' },
    })
    await Promise.race([
      started.promise,
      result.then((out) => {
        throw new Error(JSON.stringify(out))
      }),
    ])
    await time.advance(PATIENCE)
    let returned = await result
    let pending = returned.structuredContent.result_handle
    assertEquals(JSON.parse(returned.content[0].text), {
      running: true,
      result_handle: pending,
    })
    let missing = await assertRejects(
      () => agent.answer('result_wait', { result_handle: 'unknown' }),
      Error,
      'No pending tool result with that handle.',
    )
    assertStringIncludes(missing.message, 'client tool history')
    assertStringIncludes(missing.message, 'full result_handle')
    ready.resolve()
    let answer = await agent.answer('result_wait', { result_handle: pending })
    assertEquals(answer.value?.value, 42)
    restart()
    let picked = await agent.answer('result_wait', { result_handle: pending })
    assertEquals(picked.value?.value, 42)
    assertEquals(runs, 1)
  } finally {
    ready.resolve()
  }
})

test('concurrent result_wait calls share a read restarted on the same handle', async () => {
  let time = clock(Date.now())
  let entered = Promise.withResolvers<void>()
  let abandoned = Promise.withResolvers<void>()
  let resumed = Promise.withResolvers<void>()
  let ready = Promise.withResolvers<void>()
  let runs = 0
  let restart = () => {}
  await lend({ ESBUILD: compiler() }, (env) => {
    restart = outlasts(env, { time })
    env.CODE_MODE = async (...args) => {
      if (++runs == 1) {
        entered.resolve()
        await abandoned.promise
      } else {
        resumed.resolve()
        await ready.promise
      }
      return await evaluate(args[0], args[1], args[2])
    }
  })
  try {
    let agent = connector(k, k.owner.cookie)
    let first = scriptOf(agent)(`
      let reply = await tools.yaks.app_list({})
      if (reply.isError) throw Error(JSON.stringify(reply))
      return 42
    `)
    await Promise.race([
      entered.promise,
      first.then(() => {
        throw Error('The script answered before going pending')
      }),
    ])
    await time.advance(PATIENCE)
    let handle = (await first).result_handle
    let read = () => agent.answer('result_wait', { result_handle: handle })

    restart()
    let picking = Promise.all([read(), read()])
    await Promise.race([
      resumed.promise,
      picking.then(() => {
        throw Error('The handle answered before resuming')
      }),
    ])
    for (let pending of await waited(time, picking)) {
      assertEquals(pending.value?.result_handle, handle)
      assertStringIncludes(
        texts(pending.rows).join(' '),
        'recovering after a restart',
      )
    }
    let picks = Promise.all([read(), read()])
    ready.resolve()
    assertEquals((await picks).map((pick) => pick.value?.value), [42, 42])
    restart()
    assertEquals((await read()).value?.value, 42)
    assertEquals(runs, 2)
  } finally {
    abandoned.resolve()
    ready.resolve()
  }
})

test('a write begun after the handle was issued is never replayed on pickup', async () => {
  let time = clock(Date.now())
  let entered = Promise.withResolvers<void>()
  let write = Promise.withResolvers<void>()
  let committed = Promise.withResolvers<void>()
  let finished = Promise.withResolvers<void>()
  let runs = 0
  let restart = () => {}
  await lend({ ESBUILD: compiler() }, (env) => {
    restart = outlasts(env, { time })
    env.CODE_MODE = async (...args) => {
      runs++
      entered.resolve()
      await write.promise
      let answer = await evaluate(args[0], args[1], args[2])
      committed.resolve()
      await finished.promise
      return answer
    }
  })
  try {
    let { space, cookie } = sites.writeBegun
    let agent = connector(k, cookie)
    let first = scriptOf(agent)(`
      let reply = await tools.yaks.app_new({
        space: ${JSON.stringify(space)}, slug: 'kept', title: 'Kept'
      })
      if (reply.isError) throw Error(JSON.stringify(reply))
      return 'created'
    `)
    await Promise.race([
      entered.promise,
      first.then(() => {
        throw Error('The script answered before going pending')
      }),
    ])
    await time.advance(PATIENCE)
    let handle = (await first).result_handle
    write.resolve()
    await committed.promise
    assertStringIncludes(
      (await agent.answer('app_list', { space })).text,
      'kept',
    )

    restart()
    let read = () => agent.answer('result_wait', { result_handle: handle })
    let picked = assertRejects(read, Error, 'restarted before recording')
    await time.advance(PATIENCE)
    await picked
    await assertRejects(read, Error, 'restarted before recording')
    assertEquals(runs, 1)
  } finally {
    write.resolve()
    finished.resolve()
  }
})

test('a draft preview handle opens its page again after a restart cuts the browser, and reads the refusal it heard after another', async () => {
  let time = clock(Date.now())
  let opening = Promise.withResolvers<void>()
  let cut = Promise.withResolvers<void>()
  let restart = () => {}
  let visits = 0
  let summary = 'Step 1 waited for a visible element matching "#map".'
  let detail = 'HTTP 503 for /api/query'
  await lend({
    BROWSER: {
      fetch: async () => {
        if (++visits == 1) {
          opening.resolve()
          await cut.promise
        }
        return Response.json({
          failed: summary + '\n' + detail,
          refusal: 'browser_wait_expired',
          refusalSummary: summary,
          duration: 100,
        }, { status: 400 })
      },
    },
  }, (env) => restart = outlasts(env, { time }))
  try {
    let { space, cookie } = sites.cut
    let agent = connector(k, cookie)
    await agent.tool('app_files', {
      space,
      app: 'site',
      files: [{ path: 'index.html', content: '<h1>Map</h1>' }],
    })
    let first = agent.call('tools/call', {
      name: 'app_preview',
      arguments: { space, app: 'site', steps: [{ tap: '#map' }] },
    })
    await Promise.race([
      opening.promise,
      first.then((out) => {
        throw new Error(JSON.stringify(out))
      }),
    ])
    await time.advance(PATIENCE)
    let out = await first
    let handle = out.structuredContent.result_handle
    assertEquals(JSON.parse(out.content[0].text).result_handle, handle)
    assertEquals(valueIn(out.structuredContent.result)?.result_handle, handle)
    let read = () => agent.answer('result_wait', { result_handle: handle })
    restart()
    await assertRejects(read, Error, summary)
    restart()
    let saved = await assertRejects(read, Error, summary)
    assertStringIncludes(saved.message, detail)
    assertEquals(visits, 2)
    assertEquals(failures(), [])
  } finally {
    cut.resolve()
  }
})

// That each set of arguments is a run of its own in the caller's one object
// for the tool is outlast-object_test.ts's, on a stand-in for app_deploy.
test('app_deploy through the door runs in its caller’s object and answers its release', async () => {
  let names: string[] = []
  await lend(
    {},
    (env) => outlasts(env, { named: (name) => void names.push(name) }),
  )
  let { space, cookie, person } = sites.deploy
  let agent = connector(k, cookie)
  assertStringIncludes(
    await agent.tool('app_deploy', { space, app: 'site' }),
    `deployed ${space}/site v1`,
  )
  assertEquals(names.filter((name) => name.includes('|app_deploy|')), [
    `${person}|app_deploy|`,
  ])
})

test('an app_deploy whose reply was lost returns its original release on resend', async () => {
  await lend({}, (env) => outlasts(env))
  let { space, cookie } = sites.replayDeploy
  let key = mint()
  let deploy = async (receipt: string) => {
    let answer = await k.at(k.host, '/mcp', {
      method: 'POST',
      headers: {
        cookie,
        'content-type': 'application/json',
        [IDEMPOTENCY]: receipt,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'app_deploy',
          arguments: { space, app: 'site', message: 'Release once' },
        },
      }),
    })
    assertEquals(answer.status, 200)
    assertEquals(answer.headers.get(DEPLOY_RECEIPTS), '1')
    let reply = await answer.json()
    return valueIn(reply.result.structuredContent.result)?.version
  }
  assertEquals(await deploy(key), 1)
  assertEquals(await deploy(key), 1)
  assertEquals(await deploy(mint()), 2)
})

// An app_deploy is followed as an app_preview is: both run in the object,
// which keeps the app the run opened for the session that asked.
test('feedback keeps the last app opened by app_new, outlasting preview', async () => {
  await lend({}, (env) => outlasts(env))
  let { space, cookie } = sites.feedback
  let agent = connector(k, cookie)
  await agent.call('initialize', HELLO)
  let say = (text: string) => agent.tool('feedback', { text })

  await agent.tool('app_new', {
    space,
    slug: 'board',
    title: 'Board',
    blank: true,
  })
  assertStringIncludes(
    await say('The new board needs a label.'),
    `${space}/board`,
  )

  await agent.tool('app_preview', { space, app: 'site', screenshot: false })
  assertStringIncludes(
    await say('The preview needs more room.'),
    `${space}/site`,
  )
})

test('an app_deploy handle recovers the committed release after a restart', async () => {
  let time = clock(Date.now())
  let spread = Promise.withResolvers<void>()
  let held = false
  let purges = 0
  let restart = () => {}
  await lend({
    PURGER: {
      idFromName: () => 'purger',
      get: () => ({
        // A first release waits for its purge to be acknowledged.
        purge: async () => {
          if (held) {
            purges++
            await spread.promise
          }
        },
      }),
    },
  }, (env) => restart = outlasts(env, { time }))
  try {
    let { space, cookie } = sites.recovers
    let agent = connector(k, cookie)
    let target = { space, app: 'site' }
    let staged = await agent.answer('app_files', {
      ...target,
      files: [{ path: 'index.html', content: '<h1>Outlast</h1>' }],
    })
    held = true
    let first = agent.answer('app_deploy', target)
    let home = (await k.dir.space(space))!
    let app = await until(async () => {
      let current = await k.dir.app(home, 'site')
      return current?.version == 1 && purges == 1 ? current : undefined
    }, { timeout: 10_000, label: 'the release committed during the purge' })
    await time.advance(PATIENCE)
    let pending = await first
    assertEquals(pending.value?.running, true)
    restart()
    // A newer release and an open draft are both unrelated to this handle.
    held = false
    let second = await agent.answer('app_files', {
      ...target,
      files: [{ path: 'index.html', content: '<h1>Second release</h1>' }],
    })
    let deployed = await agent.answer('app_deploy', {
      ...target,
      draft: second.value?.draft,
    })
    assertEquals(deployed.value?.version, 2)
    let newer = await agent.answer('app_files', {
      ...target,
      files: [{ path: 'index.html', content: '<h1>Not released</h1>' }],
    })
    let pick = () =>
      agent.answer('result_wait', {
        result_handle: pending.value?.result_handle,
      })
    let answer = await pick()
    assertStringIncludes(answer.text, `deployed ${space}/site v1`)
    assertEquals(answer.value, {
      deployed: true,
      version: 1,
      draft: staged.value?.draft,
    })
    restart()
    assertEquals((await pick()).value, answer.value)
    assertEquals((await k.dir.deploys(app)).map((r) => r.version).sort(), [
      1,
      2,
    ])
    assertEquals(
      (await k.dir.draftsOf([app])).get(app.eid)?.map((d) => d.eid),
      [
        newer.value?.draft,
      ],
    )
    assertEquals(purges, 1)
  } finally {
    spread.resolve()
  }
})

// A release holds its app's fence while it runs, and an app_deploy's recovery
// lifts the fence of a run that died. The Operator's object can restart while
// the release goes on in this one, so it asks here how the run ended.
test('an Operator that restarts under an app_deploy hears the release it started, whose fence stands', async () => {
  let time = clock(Date.now())
  let reached = Promise.withResolvers<void>()
  let spread = Promise.withResolvers<void>()
  let names: string[] = []
  let bindings!: Env
  let restart = () => {}
  await lend({
    PURGER: {
      idFromName: () => 'purger',
      get: () => ({
        purge: async () => {
          reached.resolve()
          await spread.promise
        },
      }),
    },
  }, (env) => {
    bindings = env
    restart = outlasts(env, { time, named: (name) => void names.push(name) })
  })
  try {
    let { space, person, cookie, eids } = sites.operatorDeploy
    let home = (await k.dir.at(eids[space]))!
    await connector(k, cookie).answer('app_files', {
      space,
      app: 'site',
      files: [{ path: 'index.html', content: '<h1>Map</h1>' }],
    })
    // The tool as each incarnation of the Operator's object makes it.
    let deploy = async () =>
      sugared(
        await operatorContext(bindings, { person }, home, () => k.dir),
        TOOLS.find((t) => t.name == 'app_deploy')!,
      )
    let asking = () => ({
      entity: { eid: mint() },
      call: { args: { space, app: 'site', message: 'Release the map' } },
    })
    let call = asking()
    let first = Promise.resolve((await deploy()).run(call, undefined!))
    await Promise.race([
      reached.promise,
      first.then((rows) => {
        throw Error(texts(rows).join('\n'))
      }),
    ])
    let again = Promise.resolve((await deploy()).recover!(call, undefined!))
    // Past the wait a connector's caller gets, it is still the release it
    // waits for and not a handle to it.
    await time.advance(PATIENCE)
    spread.resolve()
    for (let rows of [await first, await again]) {
      assertStringIncludes(texts(rows).join('\n'), `deployed ${space}/site v1`)
      assertEquals((valueIn(rows) as { version?: number }).version, 1)
    }
    assertEquals(
      new Set(names.filter((n) => n.includes('|app_deploy|'))).size,
      1,
    )
    restart()
    let kept = await (await deploy()).recover!(call, undefined!)
    assertEquals((valueIn(kept) as { version?: number }).version, 1)
    // A call this object never took is recovered from the release history,
    // and releases nothing.
    let lost = await (await deploy()).recover!(asking(), undefined!)
    assertStringIncludes(texts(lost).join('\n'), 'no version of')
    assertEquals((await k.dir.app(home, 'site'))?.version, 1)
  } finally {
    spread.resolve()
  }
})

// The platform's admin holds no seat in the space, and stands as its owner
// at the preview's doors: the job's and the link's (preview.ts `targetOf`,
// checked in preview-target_test.ts).
test('a write builds its draft’s state before a preview asks, previewed or not, for the platform admin in a space it holds no seat in', async () => {
  let builds: number[] = []
  await lend({}, (env) => {
    outlasts(env)
    let outlast = env.OUTLAST!
    env.OUTLAST = {
      idFromName: (name) => outlast.idFromName(name),
      get: (id) => ({
        ...outlast.get(id),
        preparePreview: (work, wait) => {
          if ('branch' in work) return apart(() => buildPreview(env, work))
          builds.push(wait)
          return apart(() => buildPreview(env, work))
        },
      }),
    }
  })
  let { space } = sites.admin
  let admin = connector(k, k.owner.cookie)
  let scope = { space, app: 'site' }
  let write = async (content: string, draft?: string) => {
    let wrote = await admin.answer('app_files', {
      ...scope,
      path: 'index.html',
      content,
      draft,
    })
    // The write's build runs behind its answer.
    await k.settled()
    return String(wrote.value?.draft)
  }
  let show = async (draft: string, content: string) => {
    let preview = await admin.answer('app_preview', {
      ...scope,
      draft,
      screenshot: false,
    })
    let link = new URL(String(preview.value?.url))
    let page = await k.at(link.host, link.pathname)
    assertStringIncludes(await page.text(), content, preview.text)
  }
  // Nobody has previewed the draft its first write makes.
  let draft = await write('<h1>First</h1>')
  assertEquals(builds, [0])
  await show(draft, '<h1>First</h1>')
  assertEquals(builds, [0])
  await write('<h1>After</h1>', draft)
  assertEquals(builds, [0, 0])
  await show(draft, '<h1>After</h1>')
  assertEquals(builds, [0, 0])
})

test('a draft builds at its first write and once more after a burst settles, and the preview after it compiles nothing', async () => {
  let time = clock(Date.now())
  let compiles = 0, warms = 0
  let asks: string[] = []
  await lend({}, (env) => {
    outlasts(env, { time })
    let outlast = env.OUTLAST!
    env.OUTLAST = {
      idFromName: (name) => outlast.idFromName(name),
      get: (id) => ({
        ...outlast.get(id),
        preparePreview: (work, wait, after) => {
          if (wait) asks.push('branch' in work ? 'branch' : 'files')
          return outlast.get(id).preparePreview(work, wait, after)
        },
      }),
    }
    let assets = env.ASSETS
    env.ASSETS = {
      fetch: (req) =>
        new URL(req.url).pathname == '/_compiler/packages.json'
          ? Promise.resolve(Response.json({}))
          : assets.fetch(req),
    }
    env.ESBUILD = {
      strip,
      warm: () => (warms++, Promise.resolve()),
      compiled: compiledFile,
      fetch: () =>
        Promise.resolve(Response.json({
          pages: { 'main.ts': `export {} // ${++compiles}` },
          assets: {},
          installed: [],
          notes: [],
          errors: [],
        })),
    }
  })
  let { space, cookie } = sites.burst
  let agent = connector(k, cookie)
  let scope = { space, app: 'site' }
  await k.settled()
  let made = compiles
  let first = await agent.answer('app_files', {
    ...scope,
    files: [
      {
        path: 'index.html',
        content: '<script type="module" src="main.ts"></script>',
      },
      { path: 'main.ts', content: 'let n: number = 1' },
    ],
  })
  let draft = String(first.value?.draft)
  // The first write came alone, so its build waits for nothing.
  await k.settled()
  await time.advance(0)
  await until(() => compiles == made + 1, { label: 'the first write built' })
  made++
  for (let n of [2, 3]) {
    await agent.answer('app_files', {
      ...scope,
      draft,
      path: 'main.ts',
      content: `let n: number = ${n}`,
    })
  }
  await k.settled()
  assertEquals(compiles, made)
  // The compiler wakes while the writes settle, before the build asks.
  assertEquals(warms > 0, true)
  await time.advance(SETTLE)
  await until(() => compiles == made + 1, { label: 'the last write built' })
  let preview = await agent.answer('app_preview', {
    ...scope,
    draft,
    screenshot: false,
  })
  assertEquals(preview.value?.draft, draft, preview.text)
  assertEquals(compiles, made + 1)
  assertEquals(asks.filter((a) => a == 'branch').length, 1)
})

test('an unedited draft rebuilds once after a toolkit change', async () => {
  let asks: string[] = []
  let toolkit = 'before'
  let compiles = 0
  let written = Promise.withResolvers<void>()
  await lend({}, (env) => {
    outlasts(env)
    let outlast = env.OUTLAST!
    env.OUTLAST = {
      idFromName: (name) => outlast.idFromName(name),
      get: (id) => ({
        ...outlast.get(id),
        preparePreview: async (work, wait) => {
          if (!wait) {
            let out = await outlast.get(id).preparePreview(work, PATIENCE)
            written.resolve()
            return out
          }
          asks.push('branch' in work ? 'branch' : 'files')
          return outlast.get(id).preparePreview(work, wait)
        },
      }),
    }
    let assets = env.ASSETS
    env.ASSETS = {
      fetch: (req) =>
        new URL(req.url).pathname == '/_compiler/packages.json'
          ? Promise.resolve(Response.json({}))
          : new URL(req.url).pathname == '/_compiler/toolkit.json'
          ? Promise.resolve(Response.json({
            '@yaks/esbuild': { version: toolkit, uses: [] },
          }))
          : assets.fetch(req),
    }
    env.ESBUILD = {
      strip,
      warm: () => Promise.resolve(),
      compiled: compiledFile,
      fetch: () =>
        Promise.resolve(Response.json({
          pages: { 'main.ts': `export {} // ${++compiles}` },
          assets: {},
          installed: [],
          notes: [],
          errors: [],
        })),
    }
  })
  let { space, cookie } = sites.remade
  let agent = connector(k, cookie)
  let scope = { space, app: 'site' }
  let first = await agent.answer('app_files', {
    ...scope,
    files: [
      {
        path: 'index.html',
        content: '<script type="module" src="main.ts"></script>',
      },
      { path: 'main.ts', content: 'let n: number = 1' },
    ],
  })
  // The first write's build ends before `written` is made again, so that only
  // the second write's build settles the new one.
  await written.promise
  await agent.answer('app_deploy', { ...scope, draft: first.value?.draft })
  written = Promise.withResolvers()
  let wrote = await agent.answer('app_files', {
    ...scope,
    draft: 'new',
    path: 'main.ts',
    content: 'let n: number = 2',
  })
  await written.promise
  let preview = () =>
    agent.answer('app_preview', {
      ...scope,
      draft: wrote.value?.draft,
      screenshot: false,
    })
  let original = await preview()
  assertEquals(original.value?.draft, wrote.value?.draft, original.text)
  assertEquals(asks, ['branch'])
  asks.length = 0
  let built = compiles

  toolkit = 'after'
  let updated = await preview()
  assertEquals(updated.value?.draft, original.value?.draft, updated.text)
  assertEquals(asks, ['files'])
  assertEquals(compiles, built + 1)
  let again = await preview()
  assertEquals(again.value?.draft, original.value?.draft, again.text)
  assertEquals(asks, ['files'])
  assertEquals(compiles, built + 1)
})

test('app_preview follows the same draft after an edit supersedes its build', async () => {
  let edit: () => Promise<void>
  let sources: string[] = []
  await lend({}, (env) => {
    outlasts(env)
    let outlast = env.OUTLAST!
    env.OUTLAST = {
      idFromName: (name) => outlast.idFromName(name),
      get: (id) => ({
        ...outlast.get(id),
        preparePreview: async (work, wait) => {
          // A write's own build is left armed, so the preview's runs it.
          if (!wait) return null
          if (!('branch' in work)) {
            sources.push(work.source)
            if (sources.length == 1) await edit()
          }
          return apart(() => buildPreview(env, work))
        },
      }),
    }
  })
  let { space, cookie } = sites.moved
  let agent = connector(k, cookie)
  let scope = { space, app: 'site' }
  let write = (content: string, draft?: string) =>
    agent.answer('app_files', {
      ...scope,
      path: 'index.html',
      content,
      draft,
    })
  let first = await write('<h1>Before</h1>')
  let draft = String(first.value?.draft)
  edit = async () => {
    let wrote = await write('<h1>After</h1>', draft)
    assertEquals(wrote.value?.draft, draft, wrote.text)
    let read = await agent.answer('app_files', {
      ...scope,
      draft,
      op: 'read',
      path: 'index.html',
    })
    assertEquals(read.value?.content, '<h1>After</h1>', read.text)
  }
  let preview = await agent.answer('app_preview', {
    ...scope,
    draft,
    screenshot: false,
  })
  assertEquals(preview.value?.draft, draft, preview.text)
  assertEquals(sources.length, 2)
  assertEquals(new Set(sources).size, 2)
  let link = new URL(String(preview.value?.url))
  let page = await k.at(link.host, link.pathname)
  assertEquals(page.status, 200)
  assertStringIncludes(await page.text(), '<h1>After</h1>')
})

test('a first draft preview sets up its branch while the draft compiles, and its handle resumes preparation after a restart', async () => {
  let time = clock(Date.now())
  let compiling = Promise.withResolvers<void>()
  let compiled = Promise.withResolvers<void>()
  let builds = 0
  let timings: string[] = []
  let resumed = Promise.withResolvers<void>()
  // The write starts the build, and the preview asks for the same one.
  let asked = Promise.withResolvers<void>()
  let previewing = false
  let replaced = false
  let asks: string[] = []
  let restart: ReturnType<typeof outlasts>
  await lend({}, (env) => {
    restart = outlasts(env, {
      named: (name) => {
        if (name.includes('|app_preview|')) previewing = true
        if (!name.startsWith('preview:')) return
        if (previewing) asked.resolve()
        if (replaced) resumed.resolve()
      },
      time,
    })
    let outlast = env.OUTLAST!
    env.OUTLAST = {
      idFromName: (name) => outlast.idFromName(name),
      get: (id) => ({
        ...outlast.get(id),
        preparePreview: (work, wait, after) => {
          if (wait) asks.push('branch' in work ? 'branch' : 'files')
          return outlast.get(id).preparePreview(work, wait, after)
        },
      }),
    }
    let assets = env.ASSETS
    env.ASSETS = {
      fetch: (req) =>
        new URL(req.url).pathname == '/_compiler/packages.json'
          ? Promise.resolve(Response.json({}))
          : assets.fetch(req),
    }
    env.ESBUILD = {
      strip,
      warm: () => Promise.resolve(),
      compiled: compiledFile,
      fetch: async () => {
        builds++
        compiling.resolve()
        await compiled.promise
        return Response.json({
          pages: { 'main.ts': 'export {}' },
          assets: {},
          installed: [],
          notes: [],
          errors: [],
        }, { headers: { 'server-timing': 'compiler_install;dur=17' } })
      },
    }
  })
  try {
    let { space, cookie } = sites.resumes
    let agent = connector({
      host: k.host,
      at: async (...args) => {
        let r = await k.at(...args)
        timings.push(r.headers.get('server-timing') ?? '')
        return r
      },
    }, cookie)
    await agent.tool('app_files', {
      space,
      app: 'site',
      files: [
        {
          path: 'index.html',
          content: '<script type="module" src="main.ts"></script>',
        },
        { path: 'main.ts', content: 'let number: number = 42' },
      ],
    })
    let args = { space, app: 'site', screenshot: false }
    let first = agent.answer('app_preview', args)
    await Promise.race([
      Promise.all([compiling.promise, asked.promise]),
      first.then((out) => {
        throw new Error(out.text)
      }),
    ])
    // The write's build can be compiling before the preview has its link.
    await until(() => asks.includes('branch'), {
      label: 'the branch asked for while the draft compiles',
    })
    await time.advance(PATIENCE)
    let progress = await first
    assertEquals(progress.value?.running, true)
    let words = texts(progress.rows).join(' ')
    assertStringIncludes(words, 'the draft is building')
    assertStringIncludes(
      words,
      'Call result_wait with the result_handle',
    )
    restart!((name) => name.includes('|app_preview|'))
    replaced = true
    let files = () => asks.filter((a) => a == 'files').length
    let before = files()
    let result = agent.answer('result_wait', {
      result_handle: progress.value?.result_handle,
    })
    await Promise.race([
      resumed.promise,
      result.then(({ text }) => {
        throw Error(text)
      }),
    ])
    // The write's own build is under way: the resumed preview joins it.
    await until(() => files() > before, {
      label: 'the resumed preview asked for the files',
    })
    compiled.resolve()
    let preview = await result
    assertStringIncludes(String(preview.value?.url), '/site/~')
    assertEquals(builds, 1)
    assertEquals(failures(), [])
    assertEquals(
      timings.some((t) => t.includes('tool_compiler_install;dur=17')),
      true,
    )
  } finally {
    compiled.resolve()
  }
})

test('draft previews reuse the compile and npm pins after edits', async () => {
  let locks: (string | undefined)[] = []
  let lock = JSON.stringify({
    lockfileVersion: 3,
    packages: {
      '': { dependencies: { example: '^1.0.0' } },
      'node_modules/example': { version: '1.0.0' },
    },
  }) + '\n'
  await lend({}, (env) => {
    outlasts(env)
    let assets = env.ASSETS
    env.ASSETS = {
      fetch: (req) =>
        new URL(req.url).pathname == '/_compiler/packages.json'
          ? Promise.resolve(Response.json({}))
          : assets.fetch(req),
    }
    env.ESBUILD = {
      strip,
      warm: () => Promise.resolve(),
      compiled: compiledFile,
      fetch: async (req) => {
        let { ask } = await req.json() as {
          ask: { files: Record<string, string> }
        }
        locks.push(ask.files['package-lock.json'])
        return Response.json({
          pages: { 'main.ts': 'export {}' },
          assets: {},
          installed: [],
          notes: [],
          errors: [],
          lock,
        })
      },
    }
  })
  let { space, cookie } = sites.pins
  let agent = connector(k, cookie)
  let scope = { space, app: 'site' }
  let first = await agent.answer('app_files', {
    ...scope,
    files: [
      {
        path: 'index.html',
        content: '<script type="module" src="main.ts"></script>',
      },
      { path: 'main.ts', content: 'let n: number = 1' },
      { path: 'style.css', content: 'body { color: blue }' },
      {
        path: 'package.json',
        content: '{"dependencies":{"example":"^1.0.0"}}',
      },
    ],
  })
  let draft = String(first.value?.draft)
  let preview = async () => {
    let result = await agent.answer('app_preview', {
      ...scope,
      draft,
      screenshot: false,
    })
    assertEquals(result.value?.draft, draft, result.text)
    return new URL(String(result.value?.url))
  }
  let write = async (path: string, content: string) => {
    let result = await agent.answer('app_files', {
      ...scope,
      draft,
      path,
      content,
    })
    assertEquals(result.value?.draft, draft, result.text)
  }
  await preview()
  assertEquals(locks, [undefined])

  // The deployed compiler accounts for the lock it produced in its cache
  // key. A CSS-only edit must neither lose that cache hit nor serve old CSS.
  await write('style.css', 'body { color: red }')
  let url = await preview()
  assertEquals(locks, [undefined])
  let css = await k.at(url.hostname, url.pathname + 'style.css')
  assertEquals(await css.text(), 'body { color: red }')

  // A code edit must recompile, but doesn't need to resolve the same npm
  // ranges again. Which lock a state compiles with, and that a changed
  // manifest discards the pins, is @yaks/platform/preview `starting`'s.
  await write('main.ts', 'let n: number = 2')
  await preview()
  assertEquals(locks, [undefined, lock])
})

test('a sandbox command handle recovers its process without launching it twice', async () => {
  let time = clock(Date.now())
  let { WORKBENCH, ran } = sandboxes(() => ({ stdout: 'kept output\n' }))
  let waiting = Promise.withResolvers<void>()
  let release = Promise.withResolvers<void>()
  let restart: ReturnType<typeof outlasts>
  let paused = false
  await lend({}, (env) => {
    restart = outlasts(env, { time })
    env.WORKBENCH = {
      ...WORKBENCH,
      get: (id) => {
        let box = WORKBENCH.get(id)
        return {
          ...box,
          getProcess: async (process) => {
            if (!paused) {
              paused = true
              waiting.resolve()
              await release.promise
            }
            return await box.getProcess(process)
          },
        }
      },
    }
  })
  try {
    let { space, cookie } = sites.sandbox
    let agent = connector(k, cookie)
    let cmd = 'echo kept output'
    let first = agent.answer('sandbox_exec', { cmd, space, timeout: 5 })
    await Promise.race([
      waiting.promise,
      first.then(({ text }) => {
        throw Error(text)
      }),
    ])
    await time.advance(PATIENCE)
    let { value } = await first
    restart!()
    let answer = await agent.answer('result_wait', {
      result_handle: value?.result_handle,
    })
    assertStringIncludes(answer.text, 'exited 0\nkept output')
    assertEquals(ran.filter((line) => line == cmd), [cmd])
    assertEquals(failures(), [])
  } finally {
    release.resolve()
  }
})

test('parallel Operator previews return handles and keep each viewport and screenshot', async () => {
  let time = clock(Date.now())
  let ready = Promise.withResolvers<void>()
  let finish = Promise.withResolvers<void>()
  let visits = 0
  let bindings!: Env
  await lend({
    BROWSER: {
      fetch: async (req: Request) => {
        let { view: { width } } = await req.json()
        if (++visits == 2) ready.resolve()
        await finish.promise
        return Response.json({
          image: String(width),
          shots: [],
          text: 'Loading the page',
          status: 200,
          duration: 200,
          loading: 'document',
          console: [],
          errors: [],
          dialogs: [],
          accessibility: { problems: [], review: [] },
        })
      },
    },
  }, (env) => {
    bindings = env
    outlasts(env, { time })
  })
  try {
    let { space, person, cookie, eids } = sites.parallel
    let agent = connector(k, cookie)
    let files = await agent.answer('app_files', {
      space,
      app: 'site',
      files: [{ path: 'index.html', content: '<h1>Map</h1>' }],
    })
    let ctx = await operatorContext(
      bindings,
      { person },
      (await k.dir.at(eids[space]))!,
      () => k.dir,
    )
    let appPreview = sugared(ctx, TOOLS.find((t) => t.name == 'app_preview')!)
    let call = (args: Record<string, unknown>) => ({
      entity: { eid: mint() },
      call: { args },
    })
    let wait = resultTools(ctx).find((t) => t.name == 'result_wait')!
    let picking = Promise.all([1280, 390].map((width) =>
      appPreview.run(
        call({
          space,
          app: 'site',
          draft: files.value?.draft,
          width,
          path: width == 1280 ? '/tree' : '/research',
        }),
        undefined!,
      )
    ))
    await Promise.race([
      ready.promise,
      picking.then(() => {
        throw Error('Both browser visits must start before either completes')
      }),
    ])
    await time.advance(PATIENCE)
    let handles = (await picking).map((rows) => valueIn(rows)?.result_handle)
    assertEquals(handles.map((handle) => typeof handle), ['string', 'string'])
    finish.resolve()
    let results = await Promise.all(
      handles.map((result_handle) =>
        wait.run(call({ result_handle }), undefined!)
      ),
    )
    assertEquals(results.map((rows) => valueIn(rows)?.width), [1280, 390])
    for (let rows of results) {
      assertEquals(imagesIn(rows), [{
        data: String(valueIn(rows)?.width),
        mime_type: 'image/png',
      }])
      assertStringIncludes(
        texts(rows).join('\n'),
        'The page was still loading when captured.',
      )
    }
  } finally {
    finish.resolve()
  }
})

test('an Operator that restarts under a preview hears the run it started, not a second one', async () => {
  let time = clock(Date.now())
  let opened = Promise.withResolvers<void>()
  let finish = Promise.withResolvers<void>()
  let visits = 0
  let bindings!: Env
  let restart = () => {}
  await lend({
    BROWSER: {
      fetch: async () => {
        visits++
        opened.resolve()
        await finish.promise
        return Response.json({
          image: 'shot',
          shots: [],
          text: 'Map',
          status: 200,
          duration: 200,
          loading: 'complete',
          console: [],
          errors: [],
          dialogs: [],
          accessibility: { problems: [], review: [] },
        })
      },
    },
  }, (env) => {
    bindings = env
    restart = outlasts(env, { time })
  })
  try {
    let { space, person, cookie, eids } = sites.rejoined
    let files = await connector(k, cookie).answer('app_files', {
      space,
      app: 'site',
      files: [{ path: 'index.html', content: '<h1>Map</h1>' }],
    })
    // The tool as each incarnation of the Operator's object makes it.
    let preview = async () =>
      sugared(
        await operatorContext(
          bindings,
          { person },
          (await k.dir.at(eids[space]))!,
          () => k.dir,
        ),
        TOOLS.find((t) => t.name == 'app_preview')!,
      )
    let call = {
      entity: { eid: mint() },
      call: {
        args: { space, app: 'site', draft: files.value?.draft, width: 390 },
      },
    }
    let first = Promise.resolve((await preview()).run(call, undefined!))
    await Promise.race([
      opened.promise,
      first.then((rows) => {
        throw Error(texts(rows).join('\n'))
      }),
    ])
    let again = (await preview()).recover!(call, undefined!)
    finish.resolve()
    let shot = [{ data: 'shot', mime_type: 'image/png' }]
    assertEquals(imagesIn(await again), shot)
    assertEquals(imagesIn(await first), shot)
    restart()
    let kept = await (await preview()).recover!(call, undefined!)
    assertEquals(imagesIn(kept), shot)
    assertEquals(visits, 1)
  } finally {
    finish.resolve()
  }
})

test('a private preview link reports preparation while draft files build', async () => {
  let time = clock(Date.now())
  let compiling = Promise.withResolvers<void>()
  let compiled = Promise.withResolvers<void>()
  let builds = 0
  let errors: string[] = []
  let bindings!: Env
  let watched = false
  let paged = false
  await lend({}, (env) => {
    bindings = env
    outlasts(env, { time })
    let outlast = env.OUTLAST!
    env.OUTLAST = {
      idFromName: (name) => outlast.idFromName(name),
      get: (id) => {
        let object = outlast.get(id)
        return {
          ...object,
          preparePreview: (work, wait) => {
            if (watched && wait) paged = true
            return object.preparePreview(work, wait)
          },
        }
      },
    }
    let assets = env.ASSETS
    env.ASSETS = {
      fetch: (req) =>
        new URL(req.url).pathname == '/_compiler/packages.json'
          ? Promise.resolve(Response.json({}))
          : assets.fetch(req),
    }
    env.ESBUILD = {
      strip,
      warm: () => Promise.resolve(),
      compiled: compiledFile,
      fetch: async () => {
        builds++
        compiling.resolve()
        await compiled.promise
        return Response.json({
          pages: { 'main.ts': 'export {}' },
          assets: {},
          installed: [],
          notes: [],
          errors,
        })
      },
    }
  })
  try {
    let { space, cookie } = sites.link
    let agent = connector(k, cookie)
    let args = { space, app: 'site' }
    let first = await agent.answer('app_preview', {
      ...args,
      screenshot: false,
    })
    let link = new URL(String(first.value?.url))
    let record: string | undefined
    let recordReads = 0
    // The blobs are the file's kernel's, kept as they were once this ends.
    let blobs = bindings.BLOBS, { get, put } = blobs
    cleanup(() => Object.assign(blobs, { get, put }))
    blobs.get = (key, options) => {
      if (key == record) recordReads++
      return get.call(blobs, key, options)
    }
    blobs.put = (key, bytes) => {
      if (
        key.includes('/.releases/') && key.endsWith(META) &&
        bytes instanceof Uint8Array
      ) {
        record = decode(bytes)[RECORD]?.key ?? record
      }
      return put.call(blobs, key, bytes)
    }
    await agent.tool('app_files', {
      ...args,
      files: [
        {
          path: 'index.html',
          content:
            '<h1>Updated</h1><script type="module" src="main.ts"></script>',
        },
        { path: 'main.ts', content: 'let number: number = 42' },
      ],
    })
    bindings.CLOCK = time
    let read = () => k.at(link.host, link.pathname)
    // The write started the build; the page waits on it.
    await compiling.promise
    watched = true
    let opening = read()
    // Its admission's directory turn runs on this clock too.
    await until(async () => (await time.advance(0), paged), {
      label: 'the page waiting on the build',
    })
    await time.advance(previewWait.kernel)
    let waiting = await opening
    assertEquals(waiting.status, 202)
    assertEquals(waiting.headers.get('retry-after'), '2')
    assertEquals(waiting.headers.get('referrer-policy'), 'no-referrer')
    await time.advance(30_000)
    compiled.resolve()
    await k.flushReports()
    await k.deliveries()
    let retried = await read()
    assertEquals(retried.status, 200)
    assertStringIncludes(await retried.text(), '<h1>Updated</h1>')
    assertEquals(builds, 1)
    assertEquals(typeof record, 'string')
    assertEquals(recordReads, 0)

    errors = ['main.ts cannot resolve its import']
    await agent.tool('app_files', {
      ...args,
      files: [{ path: 'main.ts', content: 'let number: number = 43' }],
    })
    for (let attempt of [1, 2]) {
      let failed = await read()
      assertEquals(failed.status, 409, `visit ${attempt}`)
      assertStringIncludes(await failed.text(), errors[0])
    }
    assertEquals(builds, 2)
    assertEquals(failures(), [])
  } finally {
    compiled.resolve()
  }
})

test('sandbox_wait and sandbox_exec report progress and resume after workbench preparation', async () => {
  let time = clock(Date.now())
  let { WORKBENCH, ran } = sandboxes(() => ({ stdout: 'complete output\n' }))
  let gate: {
    wake: PromiseWithResolvers<void>
    preparing: PromiseWithResolvers<void>
  } | undefined
  let lookups = 0
  await lend({}, (env) => {
    outlasts(env, { time })
    env.WORKBENCH = {
      ...WORKBENCH,
      get: (id) => {
        let box = WORKBENCH.get(id)
        return {
          ...box,
          prepare: async () => {
            if (gate) {
              gate.preparing.resolve()
              await gate.wake.promise
            }
            await box.prepare()
          },
          getProcess: (process) => {
            lookups++
            return box.getProcess(process)
          },
        }
      },
    }
  })
  try {
    let { space, cookie } = sites.sandboxWait
    let agent = connector(k, cookie)
    let pause = async (tool: string, args: Record<string, unknown>) => {
      let wake = Promise.withResolvers<void>()
      let preparing = Promise.withResolvers<void>()
      gate = { wake, preparing }
      let first = agent.answer(tool, args)
      await Promise.race([
        preparing.promise,
        first.then((out) => {
          throw new Error(out.text)
        }),
      ])
      await time.advance(PATIENCE)
      time.after(1_000, wake.resolve)
      await time.advance(1_000)
      let progress = await first
      assertEquals(progress.value?.running, true)
      let words = texts(progress.rows).join(' ')
      assertStringIncludes(words, 'the sandbox is waking')
      assertStringIncludes(words, 'Call result_wait')
    }
    let cmd = 'echo complete output'
    await pause('sandbox_exec', { cmd, space, timeout: 5 })
    let shell = await agent.tool('sandbox_exec', { space, timeout: 5, cmd })
    assertEquals(ran.filter((line) => line == cmd), [cmd])
    let process = shell.match(/process ([\w-]+)/)?.[1]
    if (!process) throw new Error(shell)
    lookups = 0
    await pause('sandbox_wait', { process, timeout: 5000, space })
    let resumed = await agent.tool('sandbox_wait', {
      space,
      process,
      timeout: 5000,
    })
    assertStringIncludes(
      resumed,
      `process ${process} exited 0\ncomplete output`,
    )
    assertEquals(lookups, 1)
  } finally {
    gate?.wake.resolve()
  }
})
