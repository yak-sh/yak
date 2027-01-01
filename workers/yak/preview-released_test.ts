// app_preview with released: true opens the released app at its own address,
// over its live store: a public app as a visitor sees it, a private one as
// the caller does, signed in for that render alone (preview.ts `released`).
// The browser here loads the page through the kernel with the cookies it was
// handed, so what it reads is what the address answers them.
import { cleanup, equal, test } from '@yaks/testing'
import type { Comp } from '@yaks/graph'
import { assertRejects, assertStringIncludes } from '@std/assert'
import { system } from '@yaks/fp'
import { parseHTML } from 'linkedom'
import {
  answer,
  type Browsing,
  PREVIEW_STEPS,
  PREVIEW_WAIT,
  type Visit,
} from '@yaks/browser/visit'
import { FIT } from '@yaks/browser/preview-fit'
import { checking } from '@yaks/browser/checking'
import { actions } from '@yaks/browser/testing'
import { connector, fresh, type Kernel, seed } from './probe.ts'
import { verify } from '@yaks/identity/token'

let visits: Visit[] = []
let did: string[] = []
let k: Kernel
let blocking: number | undefined
let holdTimings = false
let browsing: Browsing = {
  acquire: () => Promise.resolve('session'),
  connect: () => {
    let visit = visits.at(-1)!
    let location = new URL(visit.url)
    let document: ReturnType<typeof parseHTML>['document']
    let input = actions((line) => did.push(line))
    return Promise.resolve({
      newPage: () =>
        Promise.resolve({
          ...input,
          waitForSelector: async (selector, options) => {
            if (selector == '#refersh') {
              throw new Error(`Waiting failed: ${options.timeout}ms exceeded`)
            }
            return await input.waitForSelector(selector, options)
          },
          on: () => {},
          setViewport: () => Promise.resolve(),
          emulateMediaFeatures: () => Promise.resolve(),
          setCookie: () => Promise.resolve(),
          goto: async (url: string) => {
            location = new URL(url)
            let cookie = (visit.cookies ?? [])
              .map((c) => `${c.name}=${c.value}`).join('; ')
            let r = await k.at(location.host, location.pathname, {
              headers: { cookie },
            })
            document = parseHTML(await r.text()).document
            for (let el of document.querySelectorAll('script, style')) {
              el.remove()
            }
            for (let el of document.querySelectorAll('body *')) {
              el.getClientRects = () => [{}] as unknown as DOMRectList
            }
            return { status: () => r.status }
          },
          createCDPSession: () =>
            Promise.resolve({
              on: () => {},
              send: (method: string, params?: { expression?: string }) => {
                let expression = params?.expression
                if (
                  holdTimings && expression?.includes('long-animation-frame')
                ) {
                  return new Promise(() => {})
                }
                let width = visit.view.width
                let value = expression?.includes('innerText')
                  ? new Function(
                    'document',
                    'location',
                    'CSS',
                    'getComputedStyle',
                    'return ' + expression,
                  )(
                    document,
                    location,
                    { escape: (value: string) => value },
                    () => ({ visibility: 'visible' }),
                  )
                  : expression?.startsWith(FIT)
                  ? { page: width, window: width, past: [] }
                  : expression?.includes('axe.run(document')
                  ? { violations: [], incomplete: [] }
                  : expression?.includes('PerformanceObserver') &&
                      expression.includes('longtask')
                  ? blocking == null ? null : {
                    distance: 500,
                    tasks: 2,
                    longest: 160,
                    blocking,
                  }
                  : []
                return Promise.resolve(
                  method == 'Page.getFrameTree'
                    ? { frameTree: { frame: { id: 'main' } } }
                    : method == 'Page.createIsolatedWorld'
                    ? { executionContextId: 1 }
                    : { result: { value } },
                )
              },
            }),
          screenshot: () => Promise.resolve('png'),
        }),
    })
  },
  release: () => Promise.resolve(),
  axe: { source: '', version: 'test' },
}
let rendering = answer(browsing, {
  ...system,
  after: (ms, callback) =>
    system.after(ms <= PREVIEW_WAIT.maximum ? 0 : ms, callback),
})
let coldly: unknown[] = []
let delayRead: PromiseWithResolvers<void> | undefined
// While set, the browser answers only once the cold reader has been asked,
// or a second has passed, and says which.
let asked: PromiseWithResolvers<void> | undefined
let askedFirst: boolean[] = []
k = await fresh({}, (env) => {
  let model = env.AI!
  env.AI = {
    run: async (name: string, input: unknown, ...rest: unknown[]) => {
      // The kernel also uses this binding for embeddings, which its own
      // model answers. Only a copy request is the cold reader's, and only it
      // releases the browser or is held by the test.
      if (
        (input as { response_format?: { type: string } })
          ?.response_format?.type != 'json_object'
      ) {
        return await (model.run as (...a: unknown[]) => unknown)(
          name,
          input,
          ...rest,
        )
      }
      coldly.push(input)
      asked?.resolve()
      await delayRead?.promise
      return {
        response: JSON.stringify({
          odd: [
            { line: 'Refresh', why: 'nobody asked' },
            { line: 'We never sell your data.', why: 'not on the page' },
          ],
        }),
      }
    },
  } as unknown as typeof env.AI
  env.BROWSER = {
    fetch: async (req: Request) => {
      visits.push(await req.clone().json())
      if (asked) {
        let first = await Promise.race([
          asked.promise.then(() => true),
          new Promise<boolean>((done) => setTimeout(done, 1000, false)),
        ])
        askedFirst.push(first)
      }
      return rendering(req)
    },
  } as unknown as typeof env.BROWSER
})

cleanup(() => k.stop())

let space = `rel${crypto.randomUUID().slice(0, 8)}`
let owner = await seed(k, [{ slug: space, apps: ['shut', 'open'] }])
let agent = connector(k, owner.cookie)
for (let app of ['shut', 'open']) {
  await agent.tool('app_files', {
    space,
    app,
    path: 'index.html',
    content:
      `<html><head><title>Released app</title></head><body><main id="panel"><h1>The ${app} release</h1><button id="refresh">Refresh</button></main></body></html>`,
  })
  await agent.tool('app_deploy', { space, app })
}
await agent.tool('app_set', { space, app: 'shut', access: 'private' })
let opened = (app: string) =>
  agent.answer('app_preview', { space, app, released: true })

test('a null draft previews the live app without opening a browser', async () => {
  let args = { space, app: 'shut', screenshot: false }
  let live = await agent.answer('app_preview', { ...args, released: true })
  let preview = await agent.answer('app_preview', { ...args, draft: null })
  equal(preview.value, live.value)
})

test('a preview with no current draft returns the live address and says why', async () => {
  let args = { space, app: 'shut', screenshot: false, path: 'details.html' }
  let live = await agent.answer('app_preview', { ...args, released: true })
  let count = visits.length
  let preview = await agent.answer('app_preview', args)
  equal(preview.value, live.value)
  equal(visits.length, count)
  assertStringIncludes(String(preview.text), 'No current draft is open.')
})

test('a preview with no current draft renders the private release signed in', async () => {
  let preview = await agent.answer('app_preview', { space, app: 'shut' })
  equal(visits.at(-1)?.url, checking(`https://${space}.${k.host}/shut/`))
  assertStringIncludes(String(preview.text), 'No current draft is open.')
  assertStringIncludes(String(preview.text), 'as you see it signed in')
  assertStringIncludes(String(preview.text), 'The shut release')
})

test('a private release opens signed in as the caller, for its space alone', async () => {
  let said = await opened('shut')
  let visit = visits.at(-1)!
  equal(visit.url, checking(`https://${space}.${k.host}/shut/`))
  let [cookie] = visit.cookies!
  let claims = await verify(cookie.value, k.secret)
  equal([claims?.person, claims?.space], [owner.person, owner.eids[space]])
  equal(cookie.domain, `${space}.${k.host}`)
  assertStringIncludes(String(said.text), 'as you see it signed in')
  assertStringIncludes(String(said.text), 'The shut release')
})

test('a public release opens as a visitor sees it', async () => {
  let said = await opened('open')
  equal(visits.at(-1)!.cookies, [])
  assertStringIncludes(String(said.text), 'as a visitor sees it')
  assertStringIncludes(String(said.text), 'The open release')
})

test('app_preview says when browser diagnostics are incomplete, outside page errors', async () => {
  holdTimings = true
  try {
    let said = await opened('open')
    assertStringIncludes(String(said.text), 'HTTP 200')
    assertStringIncludes(String(said.text), 'The open release')
    assertStringIncludes(
      String(said.text),
      'Errors: []\nBrowser diagnostics incomplete (not a page error):',
    )
    assertStringIncludes(
      String(said.value?.diagnosticsIncomplete),
      "The browser's own read while reading page timings timed out after 2.5 seconds",
    )
  } finally {
    holdTimings = false
  }
})

test('a cold reader names the lines of the page a visitor would find odd', async () => {
  let said = await agent.answer('app_preview', {
    space,
    app: 'open',
    released: true,
    for: 'my book club',
  })
  let read =
    coldly.map((input) => JSON.stringify(input)).find((input) =>
      input.includes('The page is for: my book club')
    ) ?? ''
  assertStringIncludes(read, 'The open release')
  assertStringIncludes(
    String(said.text),
    'found these lines of this page odd for a visitor. Rewrite or remove each, unless the person asked for it:\n- "Refresh" (nobody asked)\n',
  )
  equal(String(said.text).includes('We never sell'), false)
})

test('a page drawing its own controls is told the kit parts that draw them, at release and at preview', async () => {
  let content =
    `<html><head><title>Released app</title></head><body><main id="panel"><h1>The open release</h1><button id="refresh">Refresh</button><form></form></main></body></html>`
  await agent.tool('app_files', {
    space,
    app: 'open',
    path: 'index.html',
    content,
  })
  let kit =
    "index.html draws buttons and a form of its own, without the kit. Draw them with @yaks/ui's Button, IconButton and Form, and @yaks/ux's Fields and Submit"
  let deployed = await agent.answer('app_deploy', { space, app: 'open' })
  assertStringIncludes(String(deployed.text), kit)
  assertStringIncludes(String((await opened('open')).text), kit)
})

// Which scroll is over budget, and what it files, is @yaks/browser/scroll
// `slowScroll`'s (browser-scroll_test.ts); here, that the check files it.
test('the released page check files an over-budget scroll', async () => {
  let bugs = () =>
    k.reported.filter((row) =>
      (row.exception as Comp)?.type == 'Slow interaction'
    )
  let before = bugs().length
  try {
    blocking = 120
    let slow = await opened('open')
    await k.settled()
    assertStringIncludes(String(slow.text), '120 ms blocking')
    let [bug] = bugs().slice(before)
    equal((bug?.error as Comp)?.level, 'error')
    assertStringIncludes(
      String((bug?.exception as Comp)?.value),
      '120 ms (budget 100 ms)',
    )
  } finally {
    blocking = undefined
  }
})

test('a release preview resolves page paths from the app root', async () => {
  let root = `https://${space}.${k.host}/open/`
  for (
    let [path, page] of [
      ['', ''],
      ['/', ''],
      ['about/', 'about/'],
      ['details.html', 'details.html'],
      ['/guide/details.html?tab=2#top', 'guide/details.html?tab=2#top'],
      ['?tab=2#top', '?tab=2#top'],
    ]
  ) {
    let said = await agent.answer('app_preview', {
      space,
      app: 'open',
      released: true,
      screenshot: false,
      path,
    })
    equal(said.value?.url, root + page)
  }
})

test('a preview refuses addresses outside the app path format', async () => {
  for (
    let path of [
      'https://example.org/',
      '//example.org/details.html',
      `https://${space}.${k.host}/open/`,
      'https://[',
      'guide\\details.html',
      '_preview/ticket/',
    ]
  ) {
    let refusal = await assertRejects(
      () =>
        agent.answer('app_preview', {
          space,
          app: 'open',
          released: true,
          screenshot: false,
          path,
        }),
      Error,
      'path: Use a path from the app root',
    )
    assertStringIncludes(refusal.message, '/guide/details.html?tab=2#top')
  }
})

test('a preview names the invalid wait and its range', async () => {
  for (
    let [args, field, wait] of [
      [{ wait: -1 }, 'wait', -1],
      [{ steps: [{ wait: -1 }] }, 'steps[0].wait', -1],
      [{ steps: [{ wait: 1.5 }] }, 'steps[0].wait', 1.5],
    ] as const
  ) {
    let error = await assertRejects(
      () => agent.answer('app_preview', { space, app: 'shut', ...args }),
      Error,
      `${field} takes 0–3000 ms in whole numbers.`,
    )
    assertStringIncludes(error.message, `You sent ${wait}.`)
    assertStringIncludes(error.message, 'Longer waits are capped at 3000 ms.')
  }
})

test('a preview names an invalid action or step count', async () => {
  let action = await assertRejects(
    () =>
      agent.answer('app_preview', {
        space,
        app: 'shut',
        steps: [{ pause: 800 }],
      }),
    Error,
    'Received {"pause":800} for steps[0].',
  )
  assertStringIncludes(action.message, '{"wait": 500}')
  let { tools } = await agent.call('tools/list')
  let listed = tools.find(({ name }: { name: string }) => name == 'app_preview')
  assertStringIncludes(listed.description, `at most ${PREVIEW_STEPS} actions`)
  await assertRejects(
    () =>
      agent.answer('app_preview', {
        space,
        app: 'shut',
        steps: Array.from({ length: PREVIEW_STEPS + 1 }, () => ({ wait: 0 })),
      }),
    Error,
    `steps takes 0–${PREVIEW_STEPS} actions. You sent ${PREVIEW_STEPS + 1}.`,
  )
})

test('a preview caps long waits before sending the visit to the browser', async () => {
  await agent.answer('app_preview', {
    space,
    app: 'shut',
    released: true,
    wait: 20_000,
    steps: [{ wait: 3001 }, { wait: 500 }],
  })
  let visit = visits.at(-1)!
  equal(visit.view.wait, 3000)
  equal(visit.steps, [{ wait: 3000 }, { wait: 500 }])
})

test('an expired preview step shows what was on the page and stops later steps', async () => {
  let start = did.length
  let refusal = await assertRejects(
    () =>
      agent.answer('app_preview', {
        space,
        app: 'shut',
        released: true,
        screenshot: false,
        wait: 0,
        steps: [{ wait: 0 }, { tap: '#refersh' }, { press: 'Enter' }],
      }),
    Error,
  )
  assertStringIncludes(refusal.message, 'Step 2 waited')
  assertStringIncludes(refusal.message, 'visible element matching "#refersh"')
  assertStringIncludes(refusal.message, 'Page path: /shut/')
  assertStringIncludes(refusal.message, 'Page title: Released app')
  assertStringIncludes(
    refusal.message,
    'Visible landmarks: main — The shut release',
  )
  assertStringIncludes(refusal.message, 'button#refresh — "Refresh"')
  assertStringIncludes(refusal.message, 'No element matched the selector.')
  assertStringIncludes(refusal.message, 'Page IDs: #panel, #refresh')
  assertStringIncludes(refusal.message, 'Closest page ID: #refresh')
  assertStringIncludes(refusal.message, 'steps: [{wait: 0}], screenshot: false')
  assertStringIncludes(refusal.message, 'Step 3 (press) was not run.')
  assertStringIncludes(refusal.message, `${space}/shut v1`)
  assertStringIncludes(refusal.message, 'wait for app_deploy to report success')
  equal(visits.at(-1)?.screenshot, false)
  equal(did.slice(start), [])

  let inspection = await agent.answer('app_preview', {
    space,
    app: 'shut',
    released: true,
    screenshot: false,
    steps: [{ wait: 0 }],
  })
  assertStringIncludes(String(inspection.text), 'button#refresh — "Refresh"')
  equal(did.slice(start), [])
})

test('a released private preview executes steps in its signed-in browser', async () => {
  let start = did.length
  let said = await agent.answer('app_preview', {
    space,
    app: 'shut',
    released: true,
    steps: [{ type: 'Fern', into: '#name' }, { press: 'Enter' }],
  })
  let [cookie] = visits.at(-1)!.cookies!
  equal((await verify(cookie.value, k.secret))?.person, owner.person)
  equal(did.slice(start), [
    'find #name',
    'focus #name',
    'type Fern',
    'press Enter',
  ])
  assertStringIncludes(String(said.text), 'The shut release')
})

let unreleased = { space, app: 'unborn', screenshot: false }
await agent.tool('app_new', { space, slug: unreleased.app, title: 'Unborn' })
let unwritten = { ...unreleased, app: 'unwritten' }
await agent.tool('app_new', {
  space,
  slug: unwritten.app,
  title: 'Unwritten',
  blank: true,
})
let draft = (await agent.answer('app_files', {
  space,
  app: unreleased.app,
  path: 'index.html',
  content: '<h1>First draft</h1>',
})).value!.draft

test('an unreleased app points a live preview call to its private draft', async () => {
  let refusal = await assertRejects(
    () => agent.answer('app_preview', { ...unreleased, released: true }),
    Error,
    'has no release yet',
  )
  assertStringIncludes(refusal.message, 'released: false')
  assertStringIncludes(refusal.message, String(draft))
  assertStringIncludes(refusal.message, 'app_deploy')
  let preview = await agent.answer('app_preview', {
    ...unreleased,
    released: false,
    draft,
  })
  equal(preview.value?.draft, draft)
  equal(preview.value?.isolated, true)
})

test('a draft preview keeps the page path under its private link', async () => {
  let preview = await agent.answer('app_preview', unreleased)
  equal(preview.value?.draft, draft)
  let root = preview.value!.url
  let page = 'guide/details.html?tab=2#top'
  let said = await agent.answer('app_preview', {
    ...unreleased,
    draft,
    path: `/${page}`,
  })
  equal(said.value?.url, `${root}${page}`)
})

test('an app without a draft or release points preview callers to app_files', async () => {
  for (let released of [true, false]) {
    let refusal = await assertRejects(
      () => agent.answer('app_preview', { ...unwritten, released }),
      Error,
      'has no release yet',
    )
    assertStringIncludes(refusal.message, 'app_files')
    assertStringIncludes(refusal.message, 'released: false')
  }
})

test('a cold read starts beside the browser, and the same words are read once', async () => {
  let args = { space, app: 'open', released: true, for: 'my choir' }
  asked = Promise.withResolvers()
  try {
    let count = coldly.length
    await agent.answer('app_preview', args)
    equal([askedFirst.at(-1), coldly.length], [true, count + 1])
    let again = await agent.answer('app_preview', args)
    equal(coldly.length, count + 1)
    assertStringIncludes(String(again.text), '- "Refresh" (nobody asked)')
  } finally {
    asked = undefined
  }
})

test('a slow copy review does not hold the preview and its findings are kept', async () => {
  let args = { space, app: 'open', released: true, for: 'my chess club' }
  let read = delayRead = Promise.withResolvers()
  asked = Promise.withResolvers()
  let count = coldly.length
  try {
    let preview = await agent.answer('app_preview', args)
    equal(askedFirst.at(-1), true)
    equal(preview.value?.coldReadPending, true)
    equal(preview.value?.odd, undefined)
    assertStringIncludes(
      String(preview.text),
      'The copy review is still running.',
    )
    assertStringIncludes(String(preview.text), 'The open release')
  } finally {
    asked = delayRead = undefined
    read.resolve()
    await k.settled()
  }
  let again = await agent.answer('app_preview', args)
  equal(coldly.length, count + 1)
  equal(again.value?.coldReadPending, undefined)
  assertStringIncludes(String(again.text), '- "Refresh" (nobody asked)')
})
