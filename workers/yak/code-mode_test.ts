import { receive } from '@yaks/operator/operator-receive'
import { clock, equal, match, ok, test, throws } from '@yaks/testing'
import { connector, endpoint, fresh, meta, seed, suggested } from './probe.ts'
import { evaluate, evaluating, repl } from '../../packages/code-mode/testing.ts'
import {
  catalog,
  declarations,
  ENDED,
  execute,
  type Kept,
  LIMITS,
  TOO,
  tool as codeMode,
} from '@yaks/code-mode'
import { source, STOPPED } from '@yaks/code-mode/source'
import { strip } from '@yaks/esbuild/strip'
import { compiler } from '../../packages/esbuild/testing.ts'
import { COOKIE } from '@yaks/platform/cookie'
import { sign } from '@yaks/identity/token'
import { type as typeOf } from '../../packages/code-mode/types.ts'
import {
  argsOf,
  type Bundle,
  type Comp,
  graph,
  mint,
  type Tool,
  who,
} from '@yaks/graph'
import { type Refused, registry, runner, toolEid, toolsDoc } from '@yaks/tools'
import { spineDoc } from '@yaks/kernel/vocab'
import { provenanceDoc } from '@yaks/provenance/vocab'
import { loadVocab } from '@yaks/vocab'
import { ram } from '@yaks/ram'
import type { Env } from './env.ts'
import { directoryOf } from './directory.ts'
import { chatted } from '@yaks/operator/testing-conversations'
import { hostedOperatorMemory } from './testing.ts'
import { operatorModel } from '@yaks/operator/operator-in-memory'
import { hostedOperatorService } from './testing.ts'
import { operating } from './operator-lent.ts'
import { sandboxes } from '../../packages/sandbox/testing.ts'
import { attachmentBytes } from './build-door.ts'
import { attachmentKey } from '@yaks/serving/space-file'
import { attachmentRows } from '@yaks/blob/attachment'
import { digest } from '@yaks/graph/sha256'
import { scriptOutbound } from './outbound.ts'
import { scriptClasses } from './facets/script-worker.ts'
import { again, began } from '@yaks/code-mode/script-runs'
import { storeIn } from '@yaks/code-mode/repl-rows'

let operatorService = await hostedOperatorService()

let operatorMemory = await hostedOperatorMemory()

let fixture = (tools: Tool[]) => {
  let vocab = loadVocab([spineDoc, provenanceDoc, toolsDoc])
  let g = graph({ vocab, storage: ram(vocab) })
  let catalog = registry([{ name: 'yaks', tools }])
  let run = runner(g, { tools: catalog })
  let actor = { by: mint(), via: mint() }
  let asked: Bundle = {
    entity: { eid: mint() },
    call: { to: toolEid('code_mode') },
    $actor: actor,
  }
  return { g, catalog, run, asked, actor }
}
let echoed: Bundle[] = []
let echo: Tool = {
  name: 'echo',
  description: 'Echo typed input',
  readOnly: true,
  inputSchema: {
    type: 'object',
    properties: { text: { type: 'string' } },
    required: ['text'],
    additionalProperties: false,
  },
  run: (call) => {
    echoed.push(call)
    return [{
      entity: { eid: mint() },
      content: { body: String(argsOf(call).text) },
    }]
  },
}
// Answers `kib` KiB of text, as a read of many rows would.
let big: Tool = {
  name: 'big',
  description: 'Answer kib KiB',
  readOnly: true,
  inputSchema: {
    type: 'object',
    properties: { kib: { type: 'integer' } },
    required: ['kib'],
    additionalProperties: false,
  },
  run: (call) => [{
    entity: { eid: mint() },
    content: { body: 'x'.repeat(Number(argsOf(call).kib) * 1024) },
  }],
}
let one = fixture([echo])
test('code mode compiles TS, preserves identity, records calls and validates each input', async () => {
  let out = await execute(
    'let text: string = "typed"; return await tools.yaks.echo({text})',
    one.catalog,
    one.run,
    one.asked,
    evaluate,
    strip,
  )
  equal(out.error, undefined)
  match(out.value, {
    structuredContent: { result: [{ content: { body: 'typed' } }] },
  })
  equal(who(echoed[0]), one.actor)
  equal((echoed[0].call as Comp).source, one.asked.entity.eid)
  equal((await one.g.read('.call')).length, 1)
  let bad = await execute(
    'return await tools.yaks.echo({text: 1})',
    one.catalog,
    one.run,
    one.asked,
    evaluate,
    strip,
  )
  match(bad.value, { isError: true })
  equal(bad.calls.map((c) => [c.isError, typeof c.error]), [[true, 'string']])
  equal(echoed.length, 1)
})

test('an execution says where its time went: its stages, and each nested call', async () => {
  let stages: string[] = []
  let called: string[] = []
  let out = await execute(
    'return await Promise.all(["a", "b"].map((text) => tools.yaks.echo({text})))',
    one.catalog,
    one.run,
    one.asked,
    evaluate,
    strip,
    {
      timed: {
        stage: (name, ms) => ms >= 0 && stages.push(name),
        call: ({ id, name, ms }) => ms >= 0 && called.push(`${name} ${id}`),
      },
    },
  )
  equal(stages, [
    'compile',
    'reach',
    'ready',
    'calls',
    'script_prepare',
    'settle',
    'read',
    'command',
  ])
  equal(called.sort(), out.calls.map((c) => `echo ${c.id}`).sort())
})

test("a nested answer is heard with the call's arguments, in a stage of its own", async () => {
  let at = 0
  let stages: Record<string, number> = {}
  let given: unknown[] = []
  let out = await execute(
    'return await tools.yaks.echo({text: "a"})',
    one.catalog,
    one.run,
    one.asked,
    evaluate,
    strip,
    {
      clock: { now: () => at, after: () => () => {} },
      hears: (
        _,
        __,
        args,
      ) => (given.push(args), at += 700, Promise.resolve(true)),
      timed: { stage: (name, ms) => stages[name] = ms, call() {} },
    },
  )
  equal(given, [{ text: 'a' }])
  equal(out.calls.map((c) => c.heard), [true])
  equal(stages.hear, 700)
  equal(stages.command, 0)
})

test('nested calls find their runner once, and again after a call that may write', async () => {
  let poke: Tool = { ...echo, name: 'poke', readOnly: false }
  let two = fixture([echo, poke])
  let found = 0
  let out = await execute(
    `for (let tool of ['echo', 'echo', 'poke', 'echo', 'echo'])
      await tools.yaks[tool]({text: tool})`,
    two.catalog,
    two.run,
    two.asked,
    evaluate,
    strip,
    { current: () => (found++, Promise.resolve(two.run)) },
  )
  equal(out.error, undefined)
  equal(found, 2)
})

test("nested calls keep their runner across writes while the caller's reach stands", async () => {
  let poke: Tool = { ...echo, name: 'poke', readOnly: false }
  let two = fixture([echo, poke])
  let found = 0, moved = 0
  let out = await execute(
    `for (let tool of ['echo', 'poke', 'echo', 'poke', 'echo'])
      await tools.yaks[tool]({text: tool})`,
    two.catalog,
    two.run,
    two.asked,
    evaluate,
    strip,
    {
      current: () => (found++, Promise.resolve(two.run)),
      standing: () => moved,
    },
  )
  equal(out.error, undefined)
  equal(found, 1)
})

test("a script's own time beside its nested calls is its command stage", async () => {
  let at = 0
  let stages: Record<string, number> = {}
  await execute(
    'await tools.yaks.echo({text: "a"}); return 1',
    one.catalog,
    one.run,
    one.asked,
    async (modules, bridge, signal) => {
      at += 1000
      await bridge.call('yaks', 'echo', JSON.stringify({ text: 'a' }))
      at += 3000
      return await evaluate(modules, {
        ...bridge,
        call: () => Promise.resolve({ content: [] }),
      }, signal)
    },
    strip,
    {
      clock: { now: () => at, after: () => () => {} },
      timed: { stage: (name, ms) => stages[name] = ms, call() {} },
    },
  )
  equal(stages.command, 4000)
})

test('a script that names browser launches on the lent binding, and its browsers close when the run ends', async () => {
  let closed = 0
  let state = globalThis as { closedBrowsers?: () => void }
  state.closedBrowsers = () => closed++
  // A puppeteer whose launch hands back the endpoint and options it was given.
  let puppeteer = `export default { launch: async (endpoint, options) => ({
    title: async () => (await endpoint.fetch('https://chrome.invalid/')).text(),
    options,
    target: () => ({ createCDPSession: async () => ({}) }),
    close: async () => globalThis.closedBrowsers(),
  }) }`
  let read = 0
  let browser = () => (read++, Promise.resolve(puppeteer))
  let chrome = { fetch: () => Promise.resolve(new Response('a page')) }
  let stages: string[] = []
  let run = (script: string) => (
    stages = [],
      execute(
        script,
        one.catalog,
        one.run,
        one.asked,
        evaluating({ BROWSER: chrome }),
        strip,
        { browser, timed: { stage: (name) => stages.push(name), call() {} } },
      )
  )
  let out = await run(
    'let b = await browser.launch({keep_alive: 1}); return [await b.title(), b.options]',
  )
  // A browser stays alive as long as the run may, however quiet the page.
  equal(out.value, ['a page', { keep_alive: 30_000, protocolTimeout: 15_000 }])
  equal(closed, 1)
  ok(stages.includes('browser'))
  equal((await run('return 1')).value, 1)
  ok(!stages.includes('browser'))
  equal(read, 1)
  let kept = (launch: string) =>
    run(`return (await browser.launch(${launch})).options.keep_alive`)
  equal((await kept('')).value, 30_000)
  equal((await kept('{keep_alive: 600000}')).value, 600_000)
  // A DevTools command that never answers fails at half the run, or sooner
  // where the script asks for less.
  let waits = (launch: string) =>
    run(`return (await browser.launch(${launch})).options.protocolTimeout`)
  equal((await waits('')).value, 15_000)
  equal((await waits('{protocolTimeout: 600000}')).value, 15_000)
  equal((await waits('{protocolTimeout: 5000}')).value, 5_000)
  // A page that draws WebGL needs Cloudflare's lab browser.
  equal(
    (await run('return (await browser.launch({lab: true})).options.lab')).value,
    true,
  )
  equal(closed, 7)
  ok(codeMode(one.catalog, one.run, evaluate, strip, { files: {}, browser })
    .description!.includes('browser.launch()'))
  delete state.closedBrowsers
})

test("a script's pages each open in a window of their own, so none is a background tab", async () => {
  // A puppeteer whose browser makes its pages the way @cloudflare/puppeteer
  // does, through _createPageInContext, and answers with what DevTools sent.
  let puppeteer = `export default { launch: async () => {
    let sent = []
    let b = {
      newPage() { return this._createPageInContext() },
      async createBrowserContext() { return { newPage: () => b._createPageInContext('c1') } },
      target: () => ({ createCDPSession: async () => ({
        send: async (method, params) => (sent.push([method, params]), { targetId: 't' + sent.length }),
      }) }),
      waitForTarget: async (match) => ({ page: async () => match({ _targetId: 't' + sent.length }) && Object.assign(sent, { on() {} }) }),
      close: async () => {},
    }
    return b
  } }`
  let out = await execute(
    'let b = await browser.launch(); await b.newPage(); return await (await b.createBrowserContext()).newPage()',
    one.catalog,
    one.run,
    one.asked,
    evaluating({ BROWSER: {} }),
    strip,
    { browser: () => Promise.resolve(puppeteer) },
  )
  equal(out.value, [
    ['Target.createTarget', { url: 'about:blank', newWindow: true }],
    ['Target.createTarget', {
      url: 'about:blank',
      newWindow: true,
      browserContextId: 'c1',
    }],
  ])
})

test('a run that ends on an unanswered browser command says whether the page answers and what it had open', async () => {
  // A page with one request done and one hung, whose evaluate of anything but
  // a constant goes unanswered, as puppeteer reports it.
  let puppeteer = (answers: boolean) =>
    `export default { launch: async () => {
    let heard = {}
    let request = (url) => ({ method: () => 'GET', url: () => url, response: () => null })
    let page = {
      on: (type, fn) => heard[type] = fn,
      url: () => 'https://archive.example/viewer?key=k1',
      isClosed: () => false,
      evaluate: async (code) => {
        if (code == '1' && ${answers}) return 1
        let done = request('https://archive.example/style.css')
        heard.request(done)
        heard.requestfinished(done)
        heard.request(request('https://archive.example/page/7?key=k1'))
        throw new Error("Runtime.callFunctionOn timed out. Increase the 'protocolTimeout' setting")
      },
    }
    return {
      newPage() { return this._createPageInContext() },
      target: () => ({ createCDPSession: async () => ({ send: async () => ({ targetId: 't' }) }) }),
      waitForTarget: async () => ({ page: async () => page }),
      close: async () => {},
    }
  } }`
  let ended = async (answers: boolean) =>
    (await execute(
      'let b = await browser.launch(); let p = await b.newPage(); return await p.evaluate("read()")',
      one.catalog,
      one.run,
      one.asked,
      evaluating({ BROWSER: {} }),
      strip,
      { browser: () => Promise.resolve(puppeteer(answers)) },
    )).error
  equal(
    await ended(true),
    'Runtime.callFunctionOn timed out: the browser did not answer it within the limit for one command. ' +
      'The page https://archive.example/viewer still answers other commands. ' +
      'Its open requests: GET https://archive.example/page/7 (0 s, no response).',
  )
  match(await ended(false), /viewer answers no other command/)
})

test('a REPL carries top-level values, declarations and its storage from cell to cell', async () => {
  let cells = repl()
  let cell = (script: string) =>
    execute(script, one.catalog, one.run, one.asked, cells, strip, {
      repl: 'a repl',
    })
  let first = await cell(`
    const shared = { n: 1 }
    let alias = shared, count: number = 2
    function twice(x: number) { return x * 2 }
    class Box { constructor(public v: number) {} }
    let fn = () => 1
    storage.kv.put('note', 'kept')
    return count`)
  equal(first.value, 2)
  equal(first.repl, 'a repl')
  equal(first.dropped, ['fn'])
  let second = await cell(`
    shared.n++
    count = twice(count)
    let made = new Box(alias.n)
    return [alias.n, count, made.v, storage.kv.get('note'), typeof fn]`)
  equal(second.value, [2, 4, 2, 'kept', 'undefined'])
  equal(second.dropped, undefined)
  let third = await cell(`
    let twice = 'now a value'
    throw new Error(twice + ' ' + count)`)
  equal(third.error, 'now a value 4')
  let fourth = await cell('return [twice, made.v]')
  equal(fourth.error, undefined)
  equal(fourth.value, ['now a value', 2])
})

test('code mode names its tool sets, and a guessed set or name says which exist', async () => {
  let { catalog, run } = one
  ok(codeMode(catalog, run, evaluate, strip).description!.includes(
    'tools.yaks.<name>(args)',
  ))
  let wrong = (script: string) =>
    execute(script, one.catalog, one.run, one.asked, evaluate, strip)
  equal(
    (await wrong('return await tools.functions.echo({text: "x"})')).error,
    'tools.functions is not a tool set; the sets are tools.yaks',
  )
  equal(
    (await wrong('return await tools.yaks.ech({text: "x"})')).error,
    'tools.yaks.ech is not a tool; this set has echo',
  )
  equal((await wrong('return typeof tools.yaks.echo')).value, 'function')
})

let two = fixture([echo])
test('code mode caps calls, arguments and script', async () => {
  let many = await execute(
    'for(let i=0;i<17;i++) await tools.yaks.echo({text:"x"})',
    two.catalog,
    two.run,
    two.asked,
    evaluate,
    strip,
  )
  equal(many.calls.length, 16)
  ok(many.error?.includes('16 tool calls'))
  let huge = await execute(
    'return tools.yaks.echo({text:"x".repeat(70000)})',
    two.catalog,
    two.run,
    two.asked,
    evaluate,
    strip,
  )
  equal(huge.calls.length, 0)
  ok(huge.error?.includes('64 KiB'))
  await throws(
    () =>
      execute(
        ' '.repeat(70000),
        two.catalog,
        two.run,
        two.asked,
        evaluate,
        strip,
      ),
    '64 KiB',
  )
})

let reads = fixture([big])
let stored = new Map<string, { value: unknown; source: Bundle }>()
let kept: Kept = {
  keep: (value, source) => {
    let id = mint()
    stored.set(id, { value, source })
    return Promise.resolve({ kept: id })
  },
  read: (id) => {
    let row = stored.get(id)
    if (!row) throw new Error('kept result not found')
    return Promise.resolve(row.value)
  },
}
let run = (script: string) =>
  execute(
    script,
    reads.catalog,
    reads.run,
    reads.asked,
    evaluate,
    strip,
    { kept },
  )
test('the answer is the return value; inner results stay in the sandbox', async () => {
  let out = await run(`let n = 0
    for (let i = 0; i < 4; i++) {
      n += (await tools.yaks.big({kib: 200})).structuredContent.result[0].content.body.length
    }
    return n`)
  equal(out.error, undefined)
  equal(out.value, 4 * 200 * 1024)
  equal(out.calls.length, 4)
  ok(JSON.stringify(out).length < 1024)
})
test('nested calls beyond four MiB still return full results to the script', async () => {
  let kib = 1400
  let out = await run(`let result
    for (let i = 0; i < 3; i++) result = await tools.yaks.big({kib: ${kib}})
    return {length: result.structuredContent.result[0].content.body.length,
      wholeText: result.content.some(c => c.text.includes(result.structuredContent.result[0].content.body))}`)
  equal(out.error, undefined)
  equal(out.value, { length: kib * 1024, wholeText: true })
  equal(out.calls.map((c) => c.error), [undefined, undefined, undefined])
})

test('large return values stay whole for programs, and saved results remain readable', async () => {
  let out = await run('return "x".repeat(300000)')
  equal(out.error, undefined)
  equal(out.value, 'x'.repeat(300000))
  let saved = await kept.keep(out.value, reads.asked) as { kept: string }
  let narrowed = await run(
    `return (await results.read(${JSON.stringify(saved.kept)})).slice(-3)`,
  )
  equal(narrowed.value, 'xxx')
  equal(narrowed.calls, [])
})

test('only accidental output beyond the system safety bound is refused', async () => {
  let out = await execute(
    '',
    reads.catalog,
    reads.run,
    reads.asked,
    () => Promise.resolve('x'.repeat(LIMITS.systemBytes + 1)),
    strip,
    { kept },
  )
  equal(out.error, TOO.system)
})

let three = fixture([echo])
test('deadline revokes bridge; completed scripts cannot leave new calls behind', async () => {
  let time = clock()
  let bridge: Parameters<typeof evaluate>[1] | undefined
  let started = Promise.withResolvers<void>()
  let out = execute(
    '',
    three.catalog,
    three.run,
    three.asked,
    async (_, b) => {
      bridge = b
      started.resolve()
      return await new Promise(() => {})
    },
    strip,
    { clock: time },
  )
  await started.promise
  await time.advance(LIMITS.wallMs)
  ok((await out).error?.includes('30 seconds'))
  await throws(
    () => bridge!.call('yaks', 'echo', JSON.stringify({ text: 'late' })),
    ENDED,
  )
  await throws(() => bridge!.read('result'), ENDED)
  equal((await three.g.read('.call')).length, 0)
})

test('a withdrawn execution starts no more calls, and keeps the receipts of those it made', async () => {
  let made = fixture([echo])
  let stop = new AbortController()
  let late: Promise<unknown> | undefined
  let said = (b: Parameters<typeof evaluate>[1], text: string) =>
    b.call('yaks', 'echo', JSON.stringify({ text }))
  let out = await execute(
    '',
    made.catalog,
    made.run,
    made.asked,
    async (_, b) => {
      await said(b, 'first')
      stop.abort()
      late = said(b, 'second')
      late.catch(() => {})
      return await new Promise(() => {})
    },
    strip,
    { signal: stop.signal },
  )
  equal(out.error, STOPPED)
  equal(out.calls.length, 1)
  await throws(() => late!, ENDED)
  equal((await made.g.read('.call')).length, 1)
})

test('a call still on its way when its script throws says why it never ran', async () => {
  let reach = Promise.withResolvers<typeof three.run>()
  let late: Promise<unknown> | undefined
  let out = await execute(
    '',
    three.catalog,
    three.run,
    three.asked,
    (_, b) => {
      late = b.call('yaks', 'echo', JSON.stringify({ text: 'late' }))
      late.catch(() => {})
      throw new Error('tools.yaks.bug_list is not a tool')
    },
    strip,
    { current: () => reach.promise },
  )
  equal(out.error, 'tools.yaks.bug_list is not a tool')
  reach.resolve(three.run)
  await throws(() => late!, ENDED)
  equal((await three.g.read('.call')).length, 0)
})

// What the bridge says to a call of `set.name`, with `live` as the registry
// a nested call reaches.
let refusal = async (set: string, name: string, live = one.run) =>
  (await execute(
    '',
    one.catalog,
    one.run,
    one.asked,
    async (_, b) => JSON.stringify({ value: await b.call(set, name, '{}') }),
    strip,
    { current: () => Promise.resolve(live) },
  )).error
let gone = runner(one.g, { tools: registry([{ name: 'yaks', tools: [] }]) })
test('a refused nested call names the tool the script asked for', async () => {
  equal(
    await refusal('yaks', 'nope'),
    'tool yaks.nope is outside this execution scope',
  )
  equal(
    await refusal('mcp', 'echo'),
    'tool mcp.echo is outside this execution scope',
  )
  equal(
    await refusal('yaks', 'echo', gone),
    'tool yaks.echo is no longer available',
  )
})

// What one hearer hears of an execution whose bridge and runner both report
// to it, as the connector wires them, from the bridge calls `ask` makes.
let four = fixture([echo])
let hearing = async (ask: (b: Parameters<typeof evaluate>[1]) => unknown) => {
  let heard: { eid: string; source: unknown; said: string[] }[] = []
  let refused: Refused = ({ code, said }, call, tool) => {
    let { source } = call.call as Comp
    heard.push({ eid: call.entity.eid, source, said: [code, said, tool!] })
  }
  let run = runner(four.g, { tools: four.catalog, refused })
  let out = await execute(
    '',
    four.catalog,
    run,
    four.asked,
    async (_, b) => {
      await ask(b)
      return '{}'
    },
    strip,
    { refused },
  )
  return { out, heard }
}
test('the bridge’s refusals are heard once each, with the call each refused', async () => {
  let { out, heard } = await hearing(async (b) => {
    let refused = (p: Promise<unknown>) => p.catch(() => {})
    await refused(b.call('yaks', 'nope', '{}'))
    await refused(b.call('yaks', 'echo', '[]'))
    await refused(b.read(''))
    await b.call('yaks', 'echo', '{"text":1}')
  })
  equal(heard.map((h) => h.said), [
    ['tool', 'tool yaks.nope is outside this execution scope', 'nope'],
    ['args', 'tool arguments must be an object', 'echo'],
    ['args', 'results.read takes a result id', 'results.read'],
    [
      'arguments',
      'Invalid tool arguments: text: wants a string, not a number',
      'echo',
    ],
  ])
  equal(new Set(heard.map((h) => h.eid)).size, 4)
  equal(heard.map((h) => h.source), Array(4).fill(four.asked.entity.eid))
  // The runner heard the call it refused under the id its receipt keeps.
  equal(heard[3].eid, out.calls[0].id)
})

test('declarations preserve exact paths and resolve nested unions without recursive expansion', async () => {
  let names = catalog(one.catalog)
  ok(declarations(names).includes('"echo": (args: { "text": string }'))
  ok(
    (await source('return tools.yaks.echo({text:"x"})', names, 1000, strip))[
      'script.js'
    ].includes('Object.create(null)'),
  )
  equal(
    typeOf({
      $defs: { node: { anyOf: [{ type: 'null' }, { $ref: '#/$defs/node' }] } },
      $ref: '#/$defs/node',
    }),
    '(null | unknown)',
  )
})

let box = sandboxes()
let env: Env
let k = await fresh(
  {
    CODE_MODE: evaluate,
    ESBUILD: compiler(),
    WORKBENCH: box.WORKBENCH,
  } as Partial<Env>,
  (e) => env = e,
)
let agent = connector(k, k.owner.cookie)
let graphPerson = await seed(k, [{ slug: 'code-mode-person', apps: [] }])
let graphAgent = connector(k, graphPerson.cookie)
let message = '\ufeff  name,group\n' + 'Zoë 雪,Group A\n'.repeat(900) + '  \n'
let sourceSpace = (await directoryOf(env!.STORE).space(k.owner.name))!

test('script files are temporary or belong to the selected app draft', async () => {
  let space = sourceSpace.slug, app = 'script-files'
  await agent.tool('app_new', {
    space,
    slug: app,
    title: 'Script files',
    blank: true,
  })
  let file = (args: Record<string, unknown>) =>
    agent.answer('app_files', { space, app, ...args })
  let first =
    (await file({ path: 'source.txt', content: 'first' })).value!.draft
  let second =
    (await file({ draft: 'new', path: 'source.txt', content: 'second' })).value!
      .draft
  let run = async (script: string) =>
    (await agent.call('tools/call', {
      name: 'code_mode',
      arguments: { space, app, draft: first, script },
    })).structuredContent
  let out = await run(`
    let file = '/apps/script-files/';
    await fs.mkdir('/tmp/work');
    await fs.writeFile('/tmp/work/source.txt', await fs.readFile(file + 'source.txt', 'utf8'));
    await fs.writeFile(file + 'data/bytes.bin', new Uint8Array([0, 255, 7]));
    let bytes = [...await fs.readFile(file + 'data/bytes.bin')];
    let paths = await fs.readdir(file);
    await fs.unlink(file + 'data/bytes.bin');
    return {text: await fs.readFile('/tmp/work/source.txt', 'utf8'), bytes, paths};
  `)
  equal(out.error, undefined)
  equal(out.value, {
    text: 'first',
    bytes: [0, 255, 7],
    paths: ['data', 'source.txt'],
  })
  equal(
    out.calls.map((c: { path: string[] }) => c.path[1]),
    Array(5).fill('app_files'),
  )
  equal(
    (await file({ draft: second, op: 'read', path: 'source.txt' })).value
      ?.content,
    'second',
  )
  match((await file({ draft: first, op: 'list' })).value, {
    files: [{ path: 'source.txt' }],
  })
  ok(
    (await run("return fs.readFile('/tmp/work/source.txt', 'utf8')")).error
      ?.includes('ENOENT'),
  )
  let freshDraft = (await agent.call('tools/call', {
    name: 'code_mode',
    arguments: {
      app: `${space}/${app}`,
      draft: 'new',
      script: `
      let root = '/apps/script-files/';
      let before = await fs.readdir(root);
      await fs.writeFile(root + 'a.txt', 'a');
      await fs.writeFile(root + 'b.txt', 'b');
      return {before, after: await fs.readdir(root)};
    `,
    },
  })).structuredContent
  equal(freshDraft.error, undefined)
  equal(freshDraft.value, { before: [], after: ['a.txt', 'b.txt'] })
})

test('a script path names an app with its space, and a folder of an app stays a folder', async () => {
  let space = sourceSpace.slug, app = 'script-paths'
  let make = (slug: string) =>
    agent.tool('app_new', { space, slug, title: slug, blank: true })
  await make(app)
  let file = (args: Record<string, unknown>) =>
    agent.answer('app_files', { space, app, ...args })
  let first = (await file({ path: 'a.txt', content: 'first' })).value!.draft
  await file({ draft: 'new', path: 'a.txt', content: 'second' })
  let run = async (script: string, args: Record<string, unknown> = {}) =>
    (await agent.call('tools/call', {
      name: 'code_mode',
      arguments: { ...args, script },
    })).structuredContent
  let script = `
    let root = '/apps/${space}/${app}';
    await fs.writeFile(root + '/data/b.txt', 'b');
    let read = [await fs.readFile(root + '/a.txt', 'utf8'),
      await fs.readFile(root + '/data/b.txt', 'utf8')];
    let paths = [await fs.readdir(root), await fs.readdir(root + '/data')];
    await fs.unlink(root + '/data/b.txt');
    return {read, paths};
  `
  // The path reaches the draft the script selected, however it was named.
  for (
    let named of [{ space, app }, { app: `${space}/${app}` }]
  ) {
    let out = await run(script, { ...named, draft: first })
    equal(out.error, undefined)
    equal(out.value, {
      read: ['first', 'b'],
      paths: [['a.txt', 'data'], ['b.txt']],
    })
  }
  // With nothing selected, an app the same script made is found too.
  let made = await run(`
    await tools.yaks.app_new({space: '${space}', slug: 'script-made', title: 'Made', blank: true});
    await fs.writeFile('/apps/${space}/script-made/c.txt', 'c');
    return fs.readFile('/apps/script-made/c.txt', 'utf8');
  `)
  equal(made.error, undefined)
  equal(made.value, 'c')
  // An app of the first name keeps its folders.
  await make(space)
  let folder = await run(`
    await fs.writeFile('/apps/${space}/${app}/d.txt', 'd');
    return fs.readdir('/apps/${space}');
  `)
  equal(folder.error, undefined)
  equal(folder.value, [app])
  // Its full path is still its root when it shares its space's name, and the
  // app a script selected is reached by its own full path.
  let twin = (await agent.answer('app_files', {
    space,
    app: space,
    path: 'README.md',
    content: 'twin',
  })).value!.draft
  for (
    let named of [
      { app: `${space}/${space}` },
      { space, app: space },
    ]
  ) {
    let out = await run(
      `return fs.readFile('/apps/${space}/${space}/README.md', 'utf8')`,
      { ...named, draft: twin },
    )
    equal(out.error, undefined)
    equal(out.value, 'twin')
  }
  let unselected = await run(`
    await fs.writeFile('/apps/${space}/${space}/e.txt', 'e');
    return fs.readFile('/apps/${space}/e.txt', 'utf8');
  `)
  equal(unselected.error, undefined)
  equal(unselected.value, 'e')
  let sibling = await run(
    `return fs.readFile('/apps/${space}/${app}/a.txt', 'utf8')`,
    { app: `${space}/${app}`, draft: first },
  )
  equal(sibling.error, undefined)
  equal(sibling.value, 'first')
})

test('a script reads every file of a 96-file app at once', async () => {
  let at = { space: sourceSpace.slug, app: 'script-files' }
  let made = Array.from({ length: 96 }, (_, i) => ({
    path: `many/${i}.ts`,
    content: `export let n = ${i}\n`,
  }))
  let { draft } =
    (await agent.answer('app_files', { ...at, draft: 'new', files: made }))
      .value!
  let out = (await agent.call('tools/call', {
    name: 'code_mode',
    arguments: {
      ...at,
      draft,
      script: `
        let root = '/apps/script-files/many/';
        let names = await fs.readdir(root);
        return Object.fromEntries(await Promise.all(names.map(async (n) =>
          ['many/' + n, await fs.readFile(root + n, 'utf8')])))`,
    },
  })).structuredContent
  equal(out.error, undefined)
  equal(out.value, Object.fromEntries(made.map((f) => [f.path, f.content])))
  equal(out.calls.length, 2)
})

test('script file writes stay within the caller’s app permissions', async () => {
  let denied = (await graphAgent.call('tools/call', {
    name: 'code_mode',
    arguments: {
      space: sourceSpace.slug,
      script: "await fs.writeFile('/apps/script-files/denied.txt', 'denied')",
    },
  })).structuredContent
  ok(denied.error)
  equal(denied.calls[0]?.isError, true)
  let qualified = (await graphAgent.call('tools/call', {
    name: 'code_mode',
    arguments: {
      script:
        `await fs.writeFile('/apps/${sourceSpace.slug}/script-files/denied.txt', 'denied')`,
    },
  })).structuredContent
  ok(qualified.error)
})

test('script egress sends public requests and refuses unscoped connection sentinels', async () => {
  let calls = 0
  let remote = endpoint(async (req) => {
    calls++
    return new Response(`${req.method} ${await req.text()}`)
  })
  try {
    let sent = await scriptOutbound(
      new Request(remote.url, {
        method: 'POST',
        body: 'script data',
      }),
      env!,
    )
    equal(await sent.text(), 'POST script data')
    let denied = await scriptOutbound(
      new Request(remote.url, {
        headers: { Authorization: 'Bearer yak_sentinel_' + 'a'.repeat(43) },
      }),
      env!,
    )
    equal(denied.status, 403)
    equal(calls, 1)
  } finally {
    await remote.stop()
  }
})
let sourceAsks: string[] = []
let service = operatorService(
  env!,
  {
    person: k.owner.person,
    space: sourceSpace.eid,
    role: 'owner',
  },
  operatorModel((req) => {
    sourceAsks.push(JSON.stringify(req.items))
    return Promise.resolve({
      id: mint(),
      model: req.model,
      items: [{ kind: 'assistant', text: 'Imported.' }],
    })
  }),
)
let originalBuilder = env!.BUILDER
env!.BUILDER = {
  ...originalBuilder,
  get: (id) =>
    String(id) == String(originalBuilder.idFromName(sourceSpace.eid))
      ? service.binding.get(sourceSpace.eid)
      : originalBuilder.get(id),
} as Env['BUILDER']
let sourceRequest = await receive(service.store, {
  person: k.owner.person,
  space: sourceSpace.eid,
  channel: 'chat',
}, message)
await service.drain()

// What an Operator's script fetches, through the entrypoint its Worker is lent,
// and what the call's record said as each request arrived.
let egress = await (async () => {
  let runs = { store: storeIn(service.store.g), by: sourceSpace.eid }
  let call = mint(), taken = mint()
  let changed = async (eid: string) =>
    !!((await service.store.g.get([eid]))[0]?.script_run as Comp)?.changed
  let arrived: [string, boolean][] = []
  let remote = endpoint(async (req) => {
    arrived.push([await req.text() || req.method, await changed(call)])
    return new Response('ok')
  })
  let make = await scriptClasses().ScriptOutbound.load()
  let send = async (object: string, id: string, init?: RequestInit) => {
    let props = { attempt: { object, id, space: sourceSpace.eid } }
    let door = await make({ props } as never, env! as never) as {
      fetch(req: Request): Promise<Response>
    }
    let answer = await door.fetch(new Request(remote.url, init))
    return await answer.text()
  }
  try {
    let first = await began(runs, call)
    await send(call, first)
    await send(call, first, { method: 'POST', body: 'order' })
    let old = await began(runs, taken)
    let next = await again(runs, taken)
    let refused = await send(taken, old, { method: 'POST', body: 'stale' })
      .then(() => false, () => true)
    // A browser is recorded as it is launched, before its provider hears.
    let shown = mint(), launched: boolean[] = []
    let begun = await began(runs, shown)
    let browser = await (await scriptClasses().ScriptBrowser.load())(
      {
        props: {
          scope: 'one',
          attempt: { object: shown, id: begun, space: sourceSpace.eid },
        },
      } as never,
      {
        ...env!,
        SESSION_SECRET: 'a secret',
        BROWSER_SESSION: {
          fetch: async () => {
            launched.push(await changed(shown))
            return Response.json({ sessionId: 'provider-id' })
          },
        },
      } as never,
    ) as { fetch(req: Request): Promise<Response> }
    let idle = await changed(shown)
    await browser.fetch(
      new Request('https://fake.host/v1/devtools/browser', { method: 'POST' }),
    )
    return {
      arrived,
      refused,
      next,
      rerun: await again(runs, call),
      idle,
      launched,
    }
  } finally {
    await remote.stop()
  }
})()

test('a script’s own POST is recorded before it is sent, and one from an attempt taken over is not sent', () => {
  equal(egress.arrived, [['GET', false], ['order', true]])
  equal(egress.rerun, undefined)
  ok(egress.next)
  ok(egress.refused)
})

test('a script’s browser is recorded once it is launched, before its provider hears', () => {
  equal(egress.idle, false)
  equal(egress.launched, [true])
})

// The same text attached as a file, which a person meant to attach.
let csv = new TextEncoder().encode(message)
let reference = await digest(csv)
await env!.BLOBS.put(attachmentKey(sourceSpace, reference), csv)
await service.store.g.apply(
  attachmentRows(sourceRequest, [{
    address: reference,
    name: 'input.csv',
    media_type: 'text/csv',
  }]),
  { trusted: true },
)
let directAsks: string[] = []
let directStore = operatorMemory()
let direct = operating(
  directStore,
  env!,
  operatorModel((req) => {
    directAsks.push(JSON.stringify(req.items))
    return Promise.resolve({
      id: mint(),
      model: req.model,
      items: [{ kind: 'assistant', text: 'Imported.' }],
    })
  }),
)
let directRun = await chatted(direct, { person: k.owner.person }, sourceSpace, {
  say: message,
})

test('words given the Operator reach its model as themselves, never kept again as an attachment', async () => {
  equal(directRun.status, 'settled')
  match((await directStore.g.get([directRun.task]))[0], {
    doc: { body: message },
  })
  for (let asks of [sourceAsks, directAsks]) {
    ok(asks.join('\n').includes('Zo\u00eb'))
    ok(!asks.join('\n').includes('message.txt'))
  }
  equal(await directStore.g.read('.attachment&*'), [])
})

test('an attached file reaches code mode and the sandbox by its id', async () => {
  let out = (await agent.call('tools/call', {
    name: 'code_mode',
    arguments: {
      script: `
      let source = await tools.yaks.attachment_read({attachment: '${reference}'});
      let text = source.structuredContent.result[0].output.value.text;
      await tools.yaks.sandbox_write({path: 'input.csv', attachment: '${reference}'});
      return {rows: text.trim().split('\\n').length - 1, characters: text.length};
    `,
    },
  })).structuredContent
  equal(out.error, undefined)
  equal(out.calls.filter((c: { isError?: boolean }) => c.isError), [])
  equal(out.value, { rows: 900, characters: message.length })
  equal(box.files.get('/workspace/input.csv'), message)
  equal((await service.store.g.get([sourceRequest]))[0].doc, {
    title: message.split('\n')[0].slice(0, 160),
    body: message,
  })
  ok(JSON.stringify(out).length < 2000)
})

test('source text reads refuse absent, foreign, malformed and non-text attachments', async () => {
  let invalid = new Uint8Array([255, 254])
  let binary = await digest(invalid)
  await env!.BLOBS.put(attachmentKey(sourceSpace, binary), invalid)
  await service.store.g.apply(
    attachmentRows(sourceRequest, [
      { address: reference, name: 'input.csv', media_type: 'text/csv' },
      { address: binary, name: 'invalid.txt', media_type: 'text/plain' },
    ]),
    { trusted: true },
  )
  for (
    let [client, args, reason] of [
      [agent, { attachment: 'f'.repeat(64) }, 'keeps no attachment'],
      [
        graphAgent,
        { space: 'code-mode-person', attachment: reference },
        'keeps no attachment',
      ],
      [agent, { attachment: 'not-an-id' }, 'is not an attachment id'],
      [agent, { attachment: binary }, 'not valid UTF-8'],
    ] as const
  ) {
    let out = await client.call('tools/call', {
      name: 'attachment_read',
      arguments: args,
    })
    equal(out.isError, true)
    ok(JSON.stringify(out).includes(reason), JSON.stringify(out))
    if (reason != 'keeps no attachment') continue
    let listing = suggested(out.content[0].text, 'graph_query')
    equal(
      listing.space,
      client == agent ? sourceSpace.slug : 'code-mode-person',
    )
    let found = await client.call('tools/call', {
      name: 'graph_query',
      arguments: listing,
    })
    ok(!found.isError, JSON.stringify(found))
    equal(
      found.structuredContent.result.some((row: Bundle) =>
        (row.attachment as Comp | undefined)?.artifact == reference
      ),
      client == agent,
      JSON.stringify(found),
    )
  }
})
test('nested calls discover new app vocabulary and data without naming a store', async () => {
  let script = `
    await tools.yaks.app_new({ blank: true, space:'code-mode-person',slug: 'code-graph', title: 'Code graph'});
    await tools.yaks.app_files({space:'code-mode-person',app: 'code-graph', files: [{path: 'vocab.json', content: JSON.stringify({$defs:{code_note:{component:true,type:'object',properties:{body:{type:'string'}}}}})}]});
    await tools.yaks.app_deploy({space:'code-mode-person',app: 'code-graph', message:'Release the graph app.'});
    await tools.yaks.graph_apply({bundles:[{entity:{eid:'$note'},code_note:{body:'new graph'}}]});
    let rows = await tools.yaks.graph_query({q:'.code_note'});
    return {rows, schema:await tools.yaks.graph_schema({space:'code-mode-person',component:'code_note'})};
  `
  let out = (await graphAgent.call('tools/call', {
    name: 'code_mode',
    arguments: { script },
  })).structuredContent
  equal(out.error, undefined)
  equal(
    out.calls.filter((c: { isError?: boolean }) => c.isError)
      .map((c: { error: string }) => c.error),
    [],
  )
  match(out.value.rows, {
    structuredContent: { result: [{ code_note: { body: 'new graph' } }] },
  })
  ok(JSON.stringify(out.value.schema).includes('code_note'))
})
test('code mode requires sign-in and nested calls retain the credential scope', async () => {
  let anon = connector(k, undefined, undefined, '/mcp?auth=mixed')
  await throws(
    () =>
      anon.call('tools/call', {
        name: 'code_mode',
        arguments: { script: 'return 1' },
      }),
    '401',
  )
  let cookie = `${COOKIE}=${await sign({
    person: k.owner.person,
    space: (await meta(k).query('.space'))[0].entity.eid,
    exp: Math.floor(Date.now() / 1000) + 60,
  }, k.secret)}`
  let narrowed = connector(k, cookie)
  let out = await narrowed.call('tools/call', {
    name: 'code_mode',
    arguments: {
      script:
        'return await tools.yaks.app_new({space:"foreign-space",slug:"escape",title:"Escape"})',
    },
  })
  equal(out.structuredContent.calls.length, 1)
  equal(out.structuredContent.value.isError, true)
})
test('a connector script’s bridge refusal reaches the platform’s refusal record', async () => {
  await agent.call('tools/call', {
    name: 'code_mode',
    arguments: { script: 'return await results.read("")' },
  })
  await k.settled()
  let rows = (await meta(k).query('.tool_refusal *')).filter((r) =>
    (r.tool_refusal as Comp).tool == 'results.read'
  )
  equal(rows.map((r) => [r.refusal, r.content]), [[
    { code: 'args' },
    { body: 'results.read takes a result id' },
  ]])
})
test('one connector call creates, writes and deploys a mockup through the shared tools', async () => {
  let discovered = await agent.call('tools/call', {
    name: 'code_mode',
    arguments: { search: 'app_new' },
  })
  let found = discovered.structuredContent
  if (found.id) {
    let narrowed = await agent.call('tools/call', {
      name: 'result_query',
      arguments: {
        space: found.space,
        id: found.id,
        query: '.structuredContent.declarations | contains("app_new")',
      },
    })
    equal(narrowed.structuredContent.values, [true])
  } else ok(found.declarations.includes('"app_new"'))
  let result = await agent.call('tools/call', {
    name: 'code_mode',
    arguments: {
      script: `
    await tools.yaks.app_new({slug: 'code-proof', title: 'Code proof', access: 'public'});
    await tools.yaks.app_files({app: 'code-proof', files: [{path: 'index.html', content: '<!doctype html><h1>Published in one call</h1>'}]});
    return await tools.yaks.app_deploy({app: 'code-proof', message:'Release the app for this check.'});
  `,
    },
  })
  let out = result.structuredContent
  equal(out.error, undefined)
  equal(out.calls.length, 3)
  equal(
    out.calls.map((c: { isError?: boolean }) => c.isError),
    [undefined, undefined, undefined],
  )
  let page = await k.at(k.owner.name + '.' + k.host, '/code-proof/')
  equal(page.status, 200)
  ok((await page.text()).includes('Published in one call'))
  await k.stop()
})

test('a known digest cannot read another member’s conversation attachment', async () => {
  let foreign = operatorService(
    env!,
    {
      person: graphPerson.person,
      space: sourceSpace.eid,
      role: 'editor',
    },
    operatorModel((req) =>
      Promise.resolve({ id: mint(), model: req.model, items: [] })
    ),
    service.store,
  )
  await throws(() =>
    attachmentBytes(
      { ...env!, BUILDER: foreign.binding },
      sourceSpace,
      reference!,
      { person: graphPerson.person, role: 'editor' },
    ), 'keeps no attachment')
})

test("a nested call's standing up and recorded effects are its ready stage, not the script's command", async () => {
  let at = 0
  let stages: Record<string, number> = {}
  let out = await execute(
    'return await tools.yaks.echo({text: "a"})',
    one.catalog,
    one.run,
    one.asked,
    evaluate,
    strip,
    {
      clock: { now: () => at, after: () => () => {} },
      current: () =>
        Promise.resolve({
          admit: (asked) => {
            let admitted = one.run.admit(asked)
            return admitted &&
              { ...admitted, ensure: () => (at += 300, Promise.resolve([])) }
          },
        }),
      beforeCall: () => (at += 200, Promise.resolve()),
      timed: { stage: (name, ms) => stages[name] = ms, call() {} },
    },
  )
  equal(out.calls.length, 1)
  equal(stages.ready, 500)
  equal(stages.command, 0)
})

test("the host's work before its script runs is its script_prepare stage, not the script's command", async () => {
  let at = 0
  let stages: Record<string, number> = {}
  let out = await execute(
    'return 1',
    one.catalog,
    one.run,
    one.asked,
    async (modules, bridge, signal) => {
      await bridge.prepare(() => Promise.resolve(at += 400))
      return await evaluate(modules, bridge, signal)
    },
    strip,
    {
      clock: { now: () => at, after: () => () => {} },
      timed: { stage: (name, ms) => stages[name] = ms, call() {} },
    },
  )
  equal(out.error, undefined)
  equal(stages.script_prepare, 400)
  equal(stages.command, 0)
})

test("a code_mode execution's stages add up to its own time: a prepare, the script's command and a nested call's ready", async () => {
  let at = 0
  let stages: Record<string, number> = {}
  let out = await execute(
    'return await tools.yaks.echo({text: "a"})',
    one.catalog,
    one.run,
    one.asked,
    async (_modules, bridge) => {
      await bridge.prepare(() => Promise.resolve(at += 400))
      at += 1000
      await bridge.call('yaks', 'echo', JSON.stringify({ text: 'a' }))
      return JSON.stringify({ value: 1 })
    },
    strip,
    {
      clock: { now: () => at, after: () => () => {} },
      current: () =>
        Promise.resolve({
          admit: (asked) => {
            let admitted = one.run.admit(asked)
            return admitted &&
              { ...admitted, ensure: () => (at += 300, Promise.resolve([])) }
          },
        }),
      beforeCall: () => (at += 200, Promise.resolve()),
      timed: { stage: (name, ms) => stages[name] = ms, call() {} },
    },
  )
  equal(out.error, undefined)
  // One nested call, so reach and ready are the span its bridge held and
  // calls is the time its run took; the sequential stages sum to the clock.
  equal(
    stages.compile + stages.reach + stages.ready + stages.script_prepare +
      stages.command + stages.settle,
    at,
  )
})

test("a kept result a script reads back is its read stage, not the script's command", async () => {
  let at = 0
  let stages: Record<string, number> = {}
  let out = await execute(
    'return 1',
    one.catalog,
    one.run,
    one.asked,
    async (_modules, bridge) => {
      let value = await bridge.read('r1')
      return JSON.stringify({ value })
    },
    strip,
    {
      clock: { now: () => at, after: () => () => {} },
      kept: {
        keep: () => Promise.resolve(null),
        read: () => (at += 500, Promise.resolve({ n: 1 })),
      },
      timed: { stage: (name, ms) => stages[name] = ms, call() {} },
    },
  )
  equal(out.error, undefined)
  equal(stages.read, 500)
  equal(stages.command, 0)
})
