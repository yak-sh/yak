// `code_mode`'s own answer is heard when a call its script made answered words
// nobody here wrote.
import { clock, equal, match, test } from '@yaks/testing'
import { type Bundle, graph, mint } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { registry, runner, toolEid, toolsDoc } from '@yaks/tools'
import { spineDoc } from '@yaks/kernel/vocab'
import { provenanceDoc } from '@yaks/provenance/vocab'
import { execute, LIMITS, tool } from './mod.ts'
import { evaluate, evaluating, repl } from './testing.ts'

let answering = (name: string, more: Record<string, unknown>) => ({
  name,
  description: name,
  readOnly: true,
  inputSchema: { type: 'object', properties: {} },
  run: (): Bundle[] => [
    { entity: { eid: mint() }, content: { body: name }, ...more },
  ],
})
let vocab = loadVocab([spineDoc, provenanceDoc, toolsDoc])
let g = graph({ vocab, storage: ram(vocab) })
let tools = registry([{
  name: 'yaks',
  tools: [
    answering('page', { heard: {} }),
    answering('failed', { heard: {}, refusal: { code: 'mcp_tool' } }),
    answering('own', {}),
  ],
}])
let code = tool(tools, runner(g, { tools }), evaluate, (_, source) => source)
let heard = async (name: string) => {
  let [out] = await code.run!(
    {
      entity: { eid: mint() },
      call: {
        to: toolEid('code_mode'),
        args: { script: `return await tools.yaks.${name}({})` },
      },
    },
    g as never,
  ) as Bundle[]
  return out.heard
}

test('a nested answer marked heard marks the script’s own, an error too', async () => {
  equal(
    [await heard('page'), await heard('failed'), await heard('own')],
    [{}, {}, undefined],
  )
})

test('a call over the argument limit says the size it was', async () => {
  let [out] = await code.run!(
    {
      entity: { eid: mint() },
      call: {
        to: toolEid('code_mode'),
        args: {
          script: `return await tools.yaks.page({a: 'é'.repeat(40_000)})
            .catch((e) => e.message)`,
        },
      },
    },
    g as never,
  ) as Bundle[]
  match(JSON.stringify(out.output), /are 80008 bytes, over the 64 KiB/)
})

test('a script reads what a tool said by name, never by the id its words were kept under', async () => {
  let wrote = { entities: ['n1'], aliases: { $note: 'n1' } }
  let said = {
    entity: { eid: '$said' },
    content: { body: 'wrote 1 entity' },
    output: { value: wrote },
  }
  let writer = registry([{
    name: 'yaks',
    tools: [{
      name: 'command',
      description: 'Run a command',
      inputSchema: { type: 'object', properties: {} },
      run: (): Bundle[] => [said],
    }],
  }])
  let [out] = await tool(
    writer,
    runner(g, { tools: writer }),
    evaluate,
    (_, source) => source,
  ).run!(
    {
      entity: { eid: mint() },
      call: {
        to: toolEid('code_mode'),
        args: {
          script:
            'return (await tools.yaks.command({})).structuredContent.result',
        },
      },
    },
    g as never,
  ) as Bundle[]
  let { value } = (out.output as { value: { value: Bundle[] } }).value
  equal(value.map((b) => [b.entity.eid, b.output]), [[
    '$said',
    { value: wrote },
  ]])
})

test('a restored REPL function can launch the browser without naming it in the new cell', async () => {
  let reads = 0
  let browser = () => {
    reads++
    return Promise.resolve(`export default { launch: async (binding) => ({
      label: binding.label,
      target: () => ({ createCDPSession: async () => ({}) }),
      close: async () => {},
    }) }`)
  }
  let run = repl({ BROWSER: { label: 'launched' } }, browser)
  let cell = (code: string) =>
    execute(
      code,
      tools,
      runner(g, { tools }),
      { entity: { eid: mint() } },
      run,
      (_, source) => source,
      { browser, repl: 'test' },
    )
  equal((await cell('return 1')).value, 1)
  equal(reads, 0)
  equal(
    (await cell(`
    async function pair() { return (await browser.launch()).label }
    return await pair()
  `)).value,
    'launched',
  )
  let next = await cell('return await pair()')
  equal(next.error, undefined)
  equal(next.value, 'launched')
  equal(reads, 2)
  equal((await cell('function pair() { return 2 }; return pair()')).value, 2)
  equal(reads, 2)
})

let walkthrough = `export default { launch: async (endpoint) => {
  let handlers = {};
  let page = {
    on: (event, fn) => handlers[event] = fn,
    url: () => 'https://checks.yaks.app/demo/~secret/next?key=k1#part',
    async waitForSelector() {
      handlers.request({ url: () => 'https://checks.yaks.app/data?k=k1', method: () => 'GET', response: () => null });
      endpoint.ready();
      return await new Promise(() => {});
    },
    async evaluate() { throw new Error('Protocol error (Runtime.callFunctionOn): Argument should belong to the same JavaScript world as target object'); },
  };
  return {
    newPage() { return this._createPageInContext(); },
    target: () => ({createCDPSession: async () => ({send: async () => ({targetId: 't'})})}),
    waitForTarget: async () => ({page: async () => page}),
    close: () => endpoint.close(),
  };
}}`

let lab = (script: string, BROWSER: object, time = clock()) =>
  execute(
    script,
    tools,
    runner(g, { tools }),
    { entity: { eid: mint() } },
    evaluating({ BROWSER }),
    (_, text) => text,
    {
      browser: () => Promise.resolve(walkthrough),
      clock: time,
      limits: { ...LIMITS, wallMs: 1000 },
    },
  )

test('the host deadline returns a walkthrough’s checkpoint, page, wait and open request', async () => {
  let { promise, resolve } = Promise.withResolvers<void>()
  let time = clock(), closed = 0
  let run = lab(
    `
    let page = await (await browser.launch()).newPage();
    browser.checkpoint('select hero', {id: 7});
    console.info('picker shown');
    browser.log('found hero', 7);
    await page.waitForSelector('#hero');
  `,
    { ready: resolve, close: () => closed++ },
    time,
  )
  await promise
  await time.advance(1000)
  let answer = await run
  equal(answer.error, 'execution exceeded 1 seconds')
  equal(answer.diagnostics, {
    step: 'select hero',
    checkpoint: { id: 7 },
    logs: ['picker shown', 'found hero 7'],
    pages: [{
      url: 'https://checks.yaks.app/demo/~token/next',
      waiting: ['waitForSelector #hero'],
      requests: ['GET https://checks.yaks.app/data (0 s, no response)'],
    }],
  })
  equal(closed, 1)
})

test('navigation context loss says which page changed without replaying the action', async () => {
  let answer = await lab(
    `return await (await (await browser.launch()).newPage()).evaluate('read()')`,
    { close: () => {} },
  )
  match(
    answer.error!,
    /The page changed during evaluate: https:\/\/checks.yaks.app\/demo\/~token\/next/,
  )
})

test('the deadline preserves a value the script returned before browser cleanup stalled', async () => {
  let { promise, resolve } = Promise.withResolvers<void>()
  let time = clock()
  let run = lab(`await browser.launch(); return {reached: true}`, {
    close: () => {
      resolve()
      return new Promise(() => {})
    },
  }, time)
  await promise
  await time.advance(1000)
  let answer = await run
  equal(answer.value, { reached: true })
  equal(answer.error, 'execution exceeded 1 seconds')
})
