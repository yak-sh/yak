import { equal, test } from '@yaks/testing'
import { routed } from '@yaks/api'
import {
  addressOf,
  artifactDoc,
  memoryBlobs,
  representations,
} from '@yaks/blob'
import { routes } from '@yaks/blob/routes'
import { argsOf, graph, type NamedTool } from '@yaks/graph'
import { kernelDoc, kernelKeywords } from '@yaks/kernel/vocab'
import { mcp } from '@yaks/mcp'
import { ram } from '@yaks/ram'
import { toolsDoc } from '@yaks/tools'
import { valued } from '@yaks/tools/value'
import { loadVocab } from '@yaks/vocab'
import { argsFor } from './args.ts'
import { commands } from './platform.ts'
import { rpc } from './rpc.ts'
import { cli } from './run.ts'
import type { Roster } from './store.ts'

let bytes = new Uint8Array([0, 255, 128, 1])
let path = '/box/upload.bin'
let open = (at: string) =>
  at == path
    ? Promise.resolve(new Blob([bytes]))
    : Promise.reject(new Error(`no file at ${at}`))
let sha = await addressOf(bytes)

let echo: NamedTool = {
  name: 'attach',
  description: 'Attach a file',
  inputSchema: {
    type: 'object',
    properties: {
      doc: { type: 'string', file: true, base64: 'encoded' },
      encoded: { type: 'string' },
    },
    additionalProperties: false,
  },
  outputSchema: { type: 'object' },
  run: (call) => [valued(call, argsOf(call))],
}

let vocab = loadVocab([kernelDoc, toolsDoc, artifactDoc], [kernelKeywords])
let fixture = async () => {
  let g = graph({ vocab, storage: ram(vocab), plugins: [representations()] })
  let blobs = memoryBlobs()
  let paths = routes({ graph: g, blobs })
  let store = (r: Request) => {
    if (r.headers.get('authorization') != 'Bearer permitted') {
      return new Response(null, { status: 403 })
    }
    let path = new URL(r.url).pathname
    return paths.find((p) => routed(p, r.method, path))!.handle(r)
  }
  let door = mcp({ graph: g, tools: [echo], blobs: store })
  let client = (token: string) =>
    rpc({
      token,
      url: 'http://test/mcp',
      open,
      fetch: (r) => r.url.endsWith('/mcp') ? door(r) : store(r),
    })
  let ask = client('permitted')
  let tools = (await ask('tools/list') as Roster).tools.filter((t) =>
    t.name == echo.name
  )
  return {
    ask,
    blobs,
    tools,
    client,
    calls: async () => (await g.read('.call')).map(argsOf),
  }
}
let remote = await fixture(),
  legacy = await fixture(),
  refused = await fixture()

test('the CLI streams binary @paths through the blob door and records only the reference', async () => {
  let { ask, tools, blobs, calls } = remote
  equal(tools[0]._meta?.['openai/fileParams'], ['doc'])
  let output: string[] = []
  let status = await cli(commands({ tools }), {
    argv: ['attach', '--doc', '@' + path, '--json'],
    host: 'test',
    env: () => undefined,
    ask,
    note: (s) => output.push(s),
    out: (s) => output.push(s),
  })
  equal(status, 0, output.join('\n'))
  equal(JSON.parse(output[0]), { doc: sha })
  equal(await blobs.get(sha), bytes)
  equal(await calls(), [{ doc: sha }])
})

test('legacy inline fields become the same stored references before recording', async () => {
  let result = await legacy.ask('tools/call', {
    name: 'attach',
    arguments: { encoded: bytes.toBase64() },
  })
  equal(result.structuredContent, { doc: sha })
  equal(await legacy.calls(), [{ doc: sha }])
})

test('a reference needs read access and a temporary URL never enters call history', async () => {
  let doc = await refused.ask.upload!(path)
  for (
    let value of [
      doc,
      { download_url: 'https://example.org/temporary' },
      '@/local',
    ]
  ) {
    let result = await refused.client('denied')('tools/call', {
      name: 'attach',
      arguments: { doc: value },
    })
    equal(result.isError, true)
  }
  equal(await refused.calls(), [])
})

test('a server-supplied default cannot choose a local file to upload', async () => {
  let properties = { doc: { type: 'string', file: true, default: '@private' } }
  let tool = { inputSchema: { type: 'object', properties } }
  equal(await argsFor(tool, []), {})
})
