// A release through the connector's door runs in the object it may outlast
// its caller in (outlast.ts), as the caller, and answers what it released.
import { clock, test, until } from '@yaks/testing'
import { system } from '@yaks/fp'
import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert'
import { mint } from '@yaks/graph'
import { texts } from '@yaks/tools'
import { imagesIn, valueIn } from '@yaks/tools/value'
import { connector, fresh, seed, unique } from './probe.ts'
import { HELLO } from './mcp-probe.ts'
import { sugared } from './agent.ts'
import { operatorContext } from './operator.ts'
import { Outlast } from './outlast-object.ts'
import { PATIENCE } from '@yaks/tools/outlast'
import { previewWait } from '@yaks/platform/routes'
import type { Outlasts } from './outlast.ts'
import { resultTools } from './result-tools.ts'
import { recompileRelease, TOOLS } from './tools.ts'
import { durable } from '../../packages/durable-object/testing.ts'
import { sandboxes } from '../../packages/sandbox/testing.ts'
import type { Env } from './env.ts'
import { compiled as compiledFile, strip } from '@yaks/esbuild/strip'
import { evaluate } from '../../packages/code-mode/testing.ts'
import { compiler } from './testing.ts'
import { buildPreview } from './preview.ts'
import { RECORD, SETTLE } from '@yaks/platform/preview'
import { decode, META } from '@yaks/platform/release-index'
import { apart } from '@yaks/workerd/hops'
import { crossed } from '../../packages/durable-object/testing.ts'

let outlasts = (
  env: Env,
  named?: (key: string) => void,
  time?: Env['CLOCK'],
  invoke?: (
    send: () => ReturnType<Outlast['invoke']>,
    key: string,
  ) => ReturnType<Outlast['invoke']>,
) => {
  let objects = new Map<string, Outlast>()
  let stores = new Map<string, ReturnType<typeof durable>>()
  env.OUTLAST = {
    idFromName: (name) => (named?.(name), name),
    get: (id) => {
      let name = id as string
      if (!objects.has(name)) {
        let storage = stores.get(name) ?? durable()
        stores.set(name, storage)
        let ctx = {
          storage,
          acceptWebSocket() {},
          getWebSockets: () => [],
        }
        let object = new Outlast(ctx, env, time)
        objects.set(name, object)
        if (name.startsWith('preview:')) {
          let timer = time ?? system
          let set = storage.setAlarm, clear = storage.deleteAlarm
          let ring = async (at: number) => {
            if (objects.get(name) != object || await storage.getAlarm() != at) {
              return
            }
            await clear()
            await object.alarm()
          }
          storage.setAlarm = async (at) => {
            await set(at)
            if (at <= timer.now()) queueMicrotask(() => void ring(at))
            else timer.after(at - timer.now(), () => void ring(at))
          }
        }
      }
      let object = objects.get(name)!
      return {
        call: (asked, key) => object.call(asked, key),
        invokeOperator: (target, key, asked) =>
          object.invokeOperator(target, key, asked),
        effect: (attempt) => object.effect(attempt),
        preparePreview: (work, wait, after) =>
          object.preparePreview(work, wait, after),
        invoke: (target, key, asked) => {
          let send = () => object.invoke(target, key, asked)
          return invoke ? invoke(send, key) : send()
        },
      }
    },
  } satisfies Outlasts
  return (matches: (name: string) => boolean = () => true) => {
    for (let [name, storage] of stores) {
      if (!matches(name)) continue
      stores.set(name, storage.checkpoint()())
      objects.delete(name)
    }
  }
}

let reset = () =>
  crossed(Object.assign(
    Error('Durable Object reset because its code was updated.'),
    { remote: true, retryable: true },
  ))

let scriptOf =
  (agent: ReturnType<typeof connector>) => async (script: string) => {
    let out = await agent.call('tools/call', {
      name: 'code_mode',
      arguments: { script },
    })
    if (out.isError) throw Error(out.content[0].text)
    return out.structuredContent
  }

test('the gateway sends an interrupted code_mode call to the replacement object', async () => {
  let time = clock(Date.now())
  let running = Promise.withResolvers<void>()
  let dropped = Promise.withResolvers<never>()
  let finished = Promise.withResolvers<void>()
  let keys: string[] = []
  let runs = 0
  let restart = () => {}
  let k = await fresh({ ESBUILD: compiler() }, (env) => {
    restart = outlasts(env, undefined, time, (send, key) => {
      keys.push(key)
      return keys.length == 1 ? Promise.race([send(), dropped.promise]) : send()
    })
    env.CODE_MODE = async (...args) => {
      if (++runs == 1) {
        running.resolve()
        await finished.promise
      }
      return await evaluate(args[0], args[1], args[2])
    }
  })
  try {
    let agent = connector(k, k.owner.cookie)
    let answer = scriptOf(agent)('return 42')
    await Promise.race([
      running.promise,
      answer.then((r) => {
        throw Error(JSON.stringify(r))
      }),
    ])
    restart()
    dropped.reject(reset())
    assertEquals((await answer).value, 42)
    assertEquals(runs, 2)
    assertEquals(keys, [keys[0], keys[0]])
  } finally {
    finished.resolve()
    await k.stop()
  }
})

for (let lost of ['reply', 'run']) {
  test(`the gateway does not repeat a code_mode write after losing its ${lost}`, async () => {
    let time = clock(Date.now())
    let committed = Promise.withResolvers<void>()
    let dropped = Promise.withResolvers<never>()
    let finished = Promise.withResolvers<void>()
    let keys: string[] = []
    let runs = 0
    let restart = () => {}
    let k = await fresh({ ESBUILD: compiler() }, (env) => {
      restart = outlasts(env, undefined, time, (send, key) => {
        keys.push(key)
        let reply = send()
        if (keys.length != 1) return reply
        if (lost == 'run') return Promise.race([reply, dropped.promise])
        return reply.then(() => {
          restart()
          committed.resolve()
          throw reset()
        })
      })
      env.CODE_MODE = async (...args) => {
        runs++
        let answer = await evaluate(args[0], args[1], args[2])
        if (lost == 'run') {
          committed.resolve()
          await finished.promise
        }
        return answer
      }
    })
    try {
      let space = unique('outlast')
      let { cookie } = await seed(k, [{ slug: space, apps: [] }])
      let agent = connector(k, cookie)
      let answer = scriptOf(agent)(
        `let result = await tools.yaks.app_new({
          space: ${JSON.stringify(space)}, slug: 'kept', title: 'Kept'
        })
        if (result.isError) throw Error(JSON.stringify(result));
        return 'created'`,
      )
      let checked = lost == 'run'
        ? assertRejects(
          () => answer,
          Error,
          'Check what changed before asking again',
        )
        : answer.then((r) => assertEquals(r.value, 'created'))
      await Promise.race([
        committed.promise,
        checked.then(() => {
          throw Error('The gateway answered before the reset')
        }),
      ])
      if (lost == 'run') {
        restart()
        dropped.reject(reset())
      }
      await checked
      assertEquals(runs, 1)
      assertEquals(keys, [keys[0], keys[0]])
      assertStringIncludes(
        (await agent.answer('app_list', { space })).text,
        'kept',
      )
    } finally {
      finished.resolve()
      await k.stop()
    }
  })
}

test('a code_mode result handle waits for the original invocation', async () => {
  let time = clock(Date.now())
  let started = Promise.withResolvers<void>()
  let ready = Promise.withResolvers<void>()
  let runs = 0
  let restart = () => {}
  let k = await fresh({ ESBUILD: compiler() }, (env) => {
    restart = outlasts(env, undefined, time)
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
    await k.stop()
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
  let k = await fresh({ ESBUILD: compiler() }, (env) => {
    restart = outlasts(env, undefined, time)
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
    await time.advance(PATIENCE)
    for (let pending of await picking) {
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
    await k.stop()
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
  let k = await fresh({ ESBUILD: compiler() }, (env) => {
    restart = outlasts(env, undefined, time)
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
    let space = unique('outlast')
    let { cookie } = await seed(k, [{ slug: space, apps: [] }])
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
    await k.stop()
  }
})

test('a preview refusal is readable by the same handle after the host restarts', async () => {
  let time = clock(Date.now())
  let opening = Promise.withResolvers<void>()
  let finish = Promise.withResolvers<void>()
  let restart = () => {}
  let visits = 0
  let summary = 'Step 1 waited for a visible element matching "#map".'
  let detail = 'HTTP 503 for /api/query'
  let k = await fresh({
    BROWSER: {
      fetch: async () => {
        visits++
        opening.resolve()
        await finish.promise
        return Response.json({
          failed: summary + '\n' + detail,
          refusal: 'browser_wait_expired',
          refusalSummary: summary,
          duration: 100,
        }, { status: 400 })
      },
    },
  }, (env) => restart = outlasts(env, undefined, time))
  try {
    let space = unique('outlast')
    let { cookie } = await seed(k, [{ slug: space, apps: ['site'] }])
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
    finish.resolve()
    await assertRejects(read, Error, summary)
    restart()
    let saved = await assertRejects(read, Error, summary)
    assertStringIncludes(saved.message, detail)
    assertEquals(visits, 1)
  } finally {
    finish.resolve()
    await k.stop()
  }
})

test('a draft preview handle opens its page again after a restart cuts the browser', async () => {
  let time = clock(Date.now())
  let opening = Promise.withResolvers<void>()
  let cut = Promise.withResolvers<void>()
  let visits = 0
  let restart = () => {}
  let k = await fresh({
    BROWSER: {
      fetch: async () => {
        if (++visits == 1) {
          opening.resolve()
          await cut.promise
        }
        return Response.json({
          image: 'shot',
          shots: [],
          text: 'New post',
          status: 200,
          duration: 100,
          console: [],
          errors: [],
          dialogs: [],
          accessibility: { problems: [], review: [] },
        })
      },
    },
  }, (env) => restart = outlasts(env, undefined, time))
  try {
    let space = unique('outlast')
    let { cookie } = await seed(k, [{ slug: space, apps: ['site'] }])
    let agent = connector(k, cookie)
    await agent.tool('app_files', {
      space,
      app: 'site',
      files: [{ path: 'index.html', content: '<button id="new">New</button>' }],
    })
    let first = agent.answer('app_preview', {
      space,
      app: 'site',
      steps: [{ tap: '#new' }],
    })
    await Promise.race([
      opening.promise,
      first.then((out) => {
        throw new Error(out.text)
      }),
    ])
    await time.advance(PATIENCE)
    let { value } = await first
    restart()
    let shown = await agent.answer('result_wait', {
      result_handle: value?.result_handle,
    })
    assertStringIncludes(shown.text, 'Private draft preview')
    assertEquals(visits, 2)
    assertEquals(k.reported.some((row) => row.error), false)
  } finally {
    cut.resolve()
    await k.stop()
  }
})

test('app_deploy through the door runs in its caller’s object, each set of arguments a run of its own, and answers its release', async () => {
  let keys: string[] = []
  let k = await fresh({}, (env) => outlasts(env, (key) => keys.push(key)))
  try {
    let space = unique('outlast')
    let { cookie } = await seed(k, [{ slug: space, apps: ['site'] }])
    let agent = connector(k, cookie)
    let release = async (content: string, args: object) => {
      await agent.tool('app_files', {
        space,
        app: 'site',
        files: [{ path: 'index.html', content }],
      })
      return JSON.stringify(
        await agent.tool('app_deploy', { space, app: 'site', ...args }),
      )
    }
    assertStringIncludes(await release('<h1>Site</h1>', {}), `${space}/site v1`)
    // Another release's arguments are a run of their own, never the first's.
    assertStringIncludes(
      await release('<h1>Two</h1>', { message: 'Two' }),
      `deployed ${space}/site v2`,
    )
    // Both runs were kept in the caller's one app_deploy object, so the
    // second found it made.
    let deploys = keys.filter((key) => key.includes('|app_deploy|'))
    assertEquals(deploys.length, 2)
    assertEquals(deploys[0], deploys[1])
  } finally {
    await k.stop()
  }
})

test('feedback keeps the last app opened by app_new, outlasting deploy and outlasting preview', async () => {
  let k = await fresh({}, (env) => outlasts(env))
  try {
    let space = unique('feedback-app')
    let { cookie } = await seed(k, [{ slug: space, apps: ['site'] }])
    let agent = connector(k, cookie)
    let preparer = connector(k, cookie)
    await agent.call('initialize', HELLO)
    await preparer.tool('app_files', {
      space,
      app: 'site',
      path: 'index.html',
      content: '<h1>Site</h1>',
    })
    let say = (text: string) => agent.tool('feedback', { text })

    await agent.tool('app_new', {
      space,
      slug: 'board',
      title: 'Board',
      blank: true,
    })
    await agent.tool('app_files', {
      space,
      app: 'board',
      path: 'index.html',
      content: '<h1>Board</h1>',
    })
    assertStringIncludes(
      await say('The new board needs a label.'),
      `${space}/board`,
    )

    await agent.tool('app_deploy', { space, app: 'site' })
    assertStringIncludes(
      await say('The site heading wraps.'),
      `${space}/site v1`,
    )

    await agent.tool('app_preview', { space, app: 'board', screenshot: false })
    assertStringIncludes(
      await say('The preview needs more room.'),
      `${space}/board`,
    )
  } finally {
    await k.stop()
  }
})

test('an app_deploy handle recovers the committed release after a restart', async () => {
  let time = clock(Date.now())
  let spread = Promise.withResolvers<void>()
  let held = false
  let purges = 0
  let restart = () => {}
  let k = await fresh({
    PURGER: {
      idFromName: () => 'purger',
      get: () => ({
        purge: async (_, wait) => {
          if (held && wait) {
            purges++
            await spread.promise
          }
        },
      }),
    },
  }, (env) => restart = outlasts(env, undefined, time))
  try {
    let space = unique('outlast')
    let { cookie } = await seed(k, [{ slug: space, apps: ['site'] }])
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
    await k.stop()
  }
})

test('a write to a previewed draft builds its state before the next preview asks', async () => {
  let builds: { source: string; wait: number }[] = []
  let built: PromiseWithResolvers<void> | undefined
  let k = await fresh({}, (env) => {
    outlasts(env)
    let outlast = env.OUTLAST!
    env.OUTLAST = {
      idFromName: (name) => outlast.idFromName(name),
      get: (id) => ({
        ...outlast.get(id),
        preparePreview: async (work, wait) => {
          if ('branch' in work) return apart(() => buildPreview(env, work))
          builds.push({ source: work.source, wait })
          let out = await apart(() => buildPreview(env, work))
          if (!wait) built?.resolve()
          return out
        },
      }),
    }
  })
  try {
    let space = unique('preview-written')
    let { cookie } = await seed(k, [{ slug: space, apps: ['site'] }])
    let agent = connector(k, cookie)
    let scope = { space, app: 'site' }
    let write = (content: string, draft?: string) =>
      agent.answer('app_files', {
        ...scope,
        path: 'index.html',
        content,
        draft,
      })
    let draft = String((await write('<h1>Before</h1>')).value?.draft)
    let show = () =>
      agent.answer('app_preview', { ...scope, draft, screenshot: false })
    await show()
    builds = []
    built = Promise.withResolvers()
    await write('<h1>After</h1>', draft)
    await built.promise
    assertEquals(builds.map((b) => b.wait), [0])
    let preview = await show()
    assertEquals(builds.length, 1, preview.text)
    let link = new URL(String(preview.value?.url))
    let page = await k.at(link.host, link.pathname)
    assertStringIncludes(await page.text(), '<h1>After</h1>')
  } finally {
    await k.stop()
  }
})

test('a write to a draft nobody previewed builds its state before its first preview asks', async () => {
  let builds: number[] = []
  let k = await fresh({}, (env) => {
    outlasts(env)
    let outlast = env.OUTLAST!
    env.OUTLAST = {
      idFromName: (name) => outlast.idFromName(name),
      get: (id) => ({
        ...outlast.get(id),
        preparePreview: (work, wait) => {
          if (!('branch' in work)) builds.push(wait)
          return apart(() => buildPreview(env, work))
        },
      }),
    }
  })
  try {
    let space = unique('preview-first')
    let { cookie } = await seed(k, [{ slug: space, apps: ['site'] }])
    let agent = connector(k, cookie)
    let scope = { space, app: 'site' }
    let wrote = await agent.answer('app_files', {
      ...scope,
      path: 'index.html',
      content: '<h1>First</h1>',
    })
    await k.settled()
    let started = builds.length
    assertEquals(started > 0 && builds.every((wait) => wait == 0), true)
    let preview = await agent.answer('app_preview', {
      ...scope,
      draft: wrote.value?.draft,
      screenshot: false,
    })
    assertEquals(builds.length, started, preview.text)
    let link = new URL(String(preview.value?.url))
    let page = await k.at(link.host, link.pathname)
    assertStringIncludes(await page.text(), '<h1>First</h1>')
  } finally {
    await k.stop()
  }
})

test('the platform admin previews its draft of an app in a space it holds no seat in', async () => {
  let k = await fresh({}, (env) => {
    outlasts(env)
    let outlast = env.OUTLAST!
    env.OUTLAST = {
      idFromName: (name) => outlast.idFromName(name),
      get: (id) => ({
        ...outlast.get(id),
        preparePreview: (work) => apart(() => buildPreview(env, work)),
      }),
    }
  })
  try {
    let space = unique('preview-admin')
    await seed(k, [{ slug: space, apps: ['site'] }])
    let admin = connector(k, k.owner.cookie)
    let scope = { space, app: 'site' }
    let wrote = await admin.answer('app_files', {
      ...scope,
      path: 'index.html',
      content: '<h1>Makeover</h1>',
    })
    let preview = await admin.answer('app_preview', {
      ...scope,
      draft: wrote.value?.draft,
      screenshot: false,
    })
    let link = new URL(String(preview.value?.url))
    let page = await k.at(link.host, link.pathname)
    assertStringIncludes(await page.text(), '<h1>Makeover</h1>')
  } finally {
    await k.stop()
  }
})

test('a burst of writes builds its draft once, after the last, and the preview after it compiles nothing', async () => {
  let time = clock(Date.now())
  let compiles = 0, warms = 0
  let asks: string[] = []
  let k = await fresh({}, (env) => {
    outlasts(env, undefined, time)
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
  try {
    let space = unique('preview-burst')
    let { cookie } = await seed(k, [{ slug: space, apps: ['site'] }])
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
  } finally {
    await k.stop()
  }
})

test('a first draft preview sets up its branch while the draft compiles', async () => {
  let asks: string[] = []
  let compiling = Promise.withResolvers<void>()
  let held = Promise.withResolvers<void>()
  let k = await fresh({}, (env) => {
    outlasts(env)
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
        compiling.resolve()
        await held.promise
        return Response.json({
          pages: { 'main.ts': 'export {}' },
          assets: {},
          installed: [],
          notes: [],
          errors: [],
        })
      },
    }
  })
  try {
    let space = unique('preview-beside')
    let { cookie } = await seed(k, [{ slug: space, apps: ['site'] }])
    let agent = connector(k, cookie)
    let scope = { space, app: 'site' }
    let wrote = await agent.answer('app_files', {
      ...scope,
      files: [
        {
          path: 'index.html',
          content: '<script type="module" src="main.ts"></script>',
        },
        { path: 'main.ts', content: 'let n: number = 1' },
      ],
    })
    let preview = agent.answer('app_preview', {
      ...scope,
      draft: wrote.value?.draft,
      screenshot: false,
    })
    await compiling.promise
    await until(() => asks.includes('branch'), {
      label: 'the branch asked for while the draft compiles',
    })
    held.resolve()
    let shown = await preview
    assertEquals(shown.value?.draft, wrote.value?.draft, shown.text)
  } finally {
    held.resolve()
    await k.stop()
  }
})

test('a draft preview keeps the state it built when its serving release is made again', async () => {
  let asks: string[] = []
  let compiles = 0
  let remake: (() => Promise<void>) | undefined
  let written = Promise.withResolvers<void>()
  let bindings!: Env
  let k = await fresh({}, (env) => {
    bindings = env
    outlasts(env)
    let outlast = env.OUTLAST!
    env.OUTLAST = {
      idFromName: (name) => outlast.idFromName(name),
      get: (id) => ({
        ...outlast.get(id),
        preparePreview: async (work, wait) => {
          if (!wait) {
            let out = await apart(() => buildPreview(env, work))
            written.resolve()
            return out
          }
          asks.push('branch' in work ? 'branch' : 'files')
          // The remake a page of the live app asked for lands under the
          // preview, after the write built the draft's state.
          let made = remake
          remake = undefined
          await made?.()
          return outlast.get(id).preparePreview(work, wait)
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
  try {
    let space = unique('preview-remade')
    let { cookie } = await seed(k, [{ slug: space, apps: ['site'] }])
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
    await agent.answer('app_deploy', { ...scope, draft: first.value?.draft })
    written = Promise.withResolvers()
    let wrote = await agent.answer('app_files', {
      ...scope,
      draft: 'new',
      path: 'main.ts',
      content: 'let n: number = 2',
    })
    await written.promise
    let at = (await k.dir.space(space))!
    let app = (await k.dir.app(at, 'site'))!
    // A deploy of the platform brings a new toolkit, and the release is
    // compiled again by it as itself (remake.ts).
    remake = async () => {
      let assets = bindings.ASSETS
      bindings.ASSETS = {
        fetch: (req) =>
          new URL(req.url).pathname == '/_compiler/toolkit.json'
            ? Promise.resolve(Response.json({
              '@yaks/esbuild': { version: 'sha256:new', uses: [] },
            }))
            : assets.fetch(req),
      }
      await recompileRelease({ env: bindings, dir: k.dir, person: '' }, at, app)
    }
    let built = compiles
    let preview = await agent.answer('app_preview', {
      ...scope,
      draft: wrote.value?.draft,
      screenshot: false,
    })
    assertEquals(remake, undefined, preview.text)
    k.dir.reread()
    assertEquals((await k.dir.app(at, 'site'))?.source == app.source, false)
    // The state the write built stands: only the remake compiled.
    assertEquals(asks, ['branch'])
    assertEquals(compiles, built + 1)
  } finally {
    await k.stop()
  }
})

test('app_preview follows the same draft after an edit supersedes its build', async () => {
  let edit: () => Promise<void>
  let sources: string[] = []
  let k = await fresh({}, (env) => {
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
  try {
    let space = unique('preview-moved')
    let { cookie } = await seed(k, [{ slug: space, apps: ['site'] }])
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
  } finally {
    await k.stop()
  }
})

test('a draft preview handle resumes preparation after a restart', async () => {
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
  let restart: ReturnType<typeof outlasts>
  let k = await fresh({}, (env) => {
    restart = outlasts(env, (name) => {
      if (name.includes('|app_preview|')) previewing = true
      if (!name.startsWith('preview:')) return
      if (previewing) asked.resolve()
      if (replaced) resumed.resolve()
    }, time)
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
    let space = unique('outlast')
    let { cookie } = await seed(k, [{ slug: space, apps: ['site'] }])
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
    let result = agent.answer('result_wait', {
      result_handle: progress.value?.result_handle,
    })
    await Promise.race([
      resumed.promise,
      result.then(({ text }) => {
        throw Error(text)
      }),
    ])
    compiled.resolve()
    let preview = await result
    assertStringIncludes(String(preview.value?.url), '/site/~')
    assertEquals(builds, 1)
    assertEquals(k.reported.some((row) => row.error), false)
    assertEquals(
      timings.some((t) => t.includes('tool_compiler_install;dur=17')),
      true,
    )
  } finally {
    compiled.resolve()
    await k.stop()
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
  let k = await fresh({}, (env) => {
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
  try {
    let space = unique('preview-compile')
    let { cookie } = await seed(k, [{ slug: space, apps: ['site'] }])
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
    // ranges again. Changing the manifest discards the generated pins.
    await write('main.ts', 'let n: number = 2')
    await preview()
    assertEquals(locks, [undefined, lock])
    await write('package.json', '{"dependencies":{"example":"^2.0.0"}}')
    await preview()
    assertEquals(locks, [undefined, lock, undefined])
  } finally {
    await k.stop()
  }
})

test('a sandbox command handle recovers its process without launching it twice', async () => {
  let time = clock(Date.now())
  let { WORKBENCH, ran } = sandboxes(() => ({ stdout: 'kept output\n' }))
  let waiting = Promise.withResolvers<void>()
  let release = Promise.withResolvers<void>()
  let restart: ReturnType<typeof outlasts>
  let paused = false
  let k = await fresh({}, (env) => {
    restart = outlasts(env, undefined, time)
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
    let space = unique('outlast')
    let { cookie } = await seed(k, [{ slug: space, apps: [] }])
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
    assertEquals(k.reported.some((row) => row.error), false)
  } finally {
    release.resolve()
    await k.stop()
  }
})

test('parallel Operator previews return handles and keep each viewport and screenshot', async () => {
  let time = clock(Date.now())
  let ready = Promise.withResolvers<void>()
  let finish = Promise.withResolvers<void>()
  let visits = 0
  let bindings!: Env
  let k = await fresh({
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
    outlasts(env, undefined, time)
  })
  try {
    let space = unique('outlast')
    let { person, cookie, eids } = await seed(k, [{
      slug: space,
      apps: ['site'],
    }])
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
    await k.stop()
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
  let k = await fresh({}, (env) => {
    bindings = env
    outlasts(env, undefined, time)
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
    let space = unique('link')
    let { cookie } = await seed(k, [{ slug: space, apps: ['site'] }])
    let agent = connector(k, cookie)
    let args = { space, app: 'site' }
    let first = await agent.answer('app_preview', {
      ...args,
      screenshot: false,
    })
    let link = new URL(String(first.value?.url))
    let record: string | undefined
    let recordReads = 0
    let get = bindings.BLOBS.get.bind(bindings.BLOBS)
    bindings.BLOBS.get = (key, options) => {
      if (key == record) recordReads++
      return get(key, options)
    }
    let put = bindings.BLOBS.put.bind(bindings.BLOBS)
    bindings.BLOBS.put = (key, bytes) => {
      if (
        key.includes('/.releases/') && key.endsWith(META) &&
        bytes instanceof Uint8Array
      ) {
        record = decode(bytes)[RECORD]?.key ?? record
      }
      return put(key, bytes)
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
    assertEquals(k.reported.some((row) => row.error), false)
  } finally {
    compiled.resolve()
    await k.stop()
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
  let k = await fresh({}, (env) => {
    outlasts(env, undefined, time)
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
    let space = unique('outlast')
    let { cookie } = await seed(k, [{ slug: space, apps: [] }])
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
    await k.stop()
  }
})
