// Shared test fixtures (not part of the published package — see deno.json): a
// bookshop vocabulary over an in-memory graph, and an MCP client wired to a
// server of it in the same process. The domain is a shop — books with a price
// and a status, reviews about them, members who joined — so nothing here needs
// knowledge from outside this file.

import { Client } from '@modelcontextprotocol/sdk/client'
// @ts-types="@modelcontextprotocol/sdk/inMemory"
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv'
import type {
  JsonSchemaType,
  JsonSchemaValidator,
  jsonSchemaValidator,
} from '@modelcontextprotocol/sdk/validation/types'
import { loadVocab, type Vocab, type VocabDoc } from '@yaks/vocab'
import { type Bundle, type Graph, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { toolsDoc } from '@yaks/tools'
import { instructed, type Options, server } from './server.ts'
import type { Request as Rpc } from './protocol.ts'

let doc: VocabDoc = {
  $defs: {
    entity: {
      component: true,
      type: 'object',
      wire: false,
      properties: { num: { type: 'number', stamped: true } },
    },
    // A named thing: everything in the shop has one.
    doc: {
      component: true,
      type: 'object',
      kind: true,
      properties: {
        title: { type: 'string' },
        body: { type: 'string' },
      },
    },
    // A book on sale, and the author who wrote it.
    book: {
      component: true,
      type: 'object',
      kind: true,
      before: ['doc'],
      description: 'a book on sale here',
      properties: {
        price: { type: 'number', description: 'what it costs, in pounds' },
        status: { type: 'string', enum: ['draft', 'shelved', 'sold'] },
        author: { type: 'string', ref: 'entity', death: 'detach' },
      },
    },
    // A review exists about a book — deleting the book takes its reviews too.
    review: {
      component: true,
      type: 'object',
      kind: true,
      properties: {
        stars: { type: 'number' },
        book: { type: 'string', ref: 'book', death: 'cascade' },
      },
    },
    // Provenance: server-owned, so the graph's stamp phase is their only
    // writer — which is what makes the authenticated actor visible in a read.
    created: {
      component: true,
      type: 'object',
      properties: {
        at: { type: 'string', format: 'date-time', stamped: true },
        by: { type: 'string', ref: 'entity', death: 'keep', stamped: true },
      },
    },
    updated: {
      component: true,
      type: 'object',
      properties: {
        at: { type: 'string', format: 'date-time', stamped: true },
        by: { type: 'string', ref: 'entity', death: 'keep', stamped: true },
      },
    },
  },
}

// The shop's own components, plus the components a call is written with: this
// server writes `call{to, args}` into the graph and waits for the result, so
// the graph's vocabulary has to declare those too (@yaks/tools `toolsDoc`).
/** The bookshop vocabulary the package's tests read and write against. */
export let shop: Vocab = loadVocab([doc, toolsDoc])

// The series each kind is numbered in.
let SERIES = { doc: 'D', book: 'B', review: 'R' }

/** A graph over a fresh in-memory store, numbering each kind in its series. */
export let shopGraph = (): Graph =>
  graph({ storage: ram(shop, { number: SERIES }), vocab: shop })

// The SDK's own validator, which checks an answer against its tool's output
// schema as any client of the SDK does, compiling each schema once for every
// client these tests connect rather than once per listing.
let ajv = new AjvJsonSchemaValidator()
let compiled = new Map<string, JsonSchemaValidator<unknown>>()
let validator: jsonSchemaValidator = {
  getValidator<T>(schema: JsonSchemaType) {
    let key = JSON.stringify(schema)
    let check = compiled.get(key) ?? ajv.getValidator(schema)
    compiled.set(key, check)
    return check as JsonSchemaValidator<T>
  },
}

/** How each modern client these tests connect is made: pinned to the
 * revision under test, and checking answers with the validator above. */
export let pinned = {
  versionNegotiation: { mode: { pin: '2026-07-28' } },
  jsonSchemaValidator: validator,
}

/** An MCP client talking to a server over this graph, in one process. */
export let connect = async (
  opts: Omit<Options, 'graph'> & { graph?: Graph } = {},
): Promise<Client> => {
  let mcp = server({
    ...opts,
    graph: opts.graph ?? shopGraph(),
    instructions: await instructed(opts),
  })
  await opts.extend?.(mcp)
  // The server's side of the pair answers each request as it arrives, in the
  // era an `initialize` opens; a notification expects nothing back.
  let [here, there] = InMemoryTransport.createLinkedPair()
  there.onmessage = async (message: object) => {
    if (!('method' in message) || !('id' in message)) return
    let { reply } = await mcp.answer(message as Rpc, 'legacy')
    await there.send(reply as Parameters<typeof there.send>[0])
  }
  await there.start()
  let client = new Client({ name: 'shop-test', version: '0.0.0' }, {
    jsonSchemaValidator: validator,
  })
  await client.connect(here)
  return client
}

/** One component off a bundle, for a test that wants a property out of it. */
export let comp = (b: Bundle, name: string): Record<string, unknown> => {
  let c = b[name]
  return c && typeof c == 'object' ? { ...c } : {}
}

/** The bundles a tool returned — what is nested under `result` in the reply's
 * `structuredContent`. */
export let result = (out: object): unknown => {
  let said = 'structuredContent' in out ? out.structuredContent : undefined
  return said && typeof said == 'object' && 'result' in said
    ? said.result
    : undefined
}

/** The text of a reply: its first text content block. */
export let text = (out: object): string => {
  let blocks = 'content' in out ? out.content : undefined
  return Array.isArray(blocks) ? String(blocks[0]?.text ?? '') : ''
}

// The eid a batch minted under an alias, read off the batch as applied
// (T-33812): graph_apply answers every entity the write touched, each carrying
// the `$alias` the batch called it by.
export let minted = (applied: string, alias: string) =>
  (JSON.parse(applied) as { entity: { eid: string }; $alias?: string }[])
    .find((b) => b.$alias == alias)!.entity.eid

// What a client says when it opens the connection. The protocol machine is the
// SDK's now (T-33812) and it holds a client to the spec's own shape, which
// every client sends and only a test would leave out.
export let HELLO = {
  protocolVersion: '2025-03-26',
  capabilities: {},
  clientInfo: { name: 'probe', version: '0' },
}

// An SSE stream held open, as the text heard so far: a test asserts on what
// has arrived, forgets it, and cancels when it is done.
export let hearing = (res: Response) => {
  let heard = ''
  let bytes = new TextDecoder()
  let reader = res.body!.getReader()
  let reading = (async () => {
    try {
      for (;;) {
        let { done, value } = await reader.read()
        if (done) return
        heard += bytes.decode(value, { stream: true })
      }
    } catch { /* cancelled with the test */ }
  })()
  return {
    said: () => heard,
    forget: () => heard = '',
    stop: async () => {
      await reader.cancel().catch(() => {})
      await reading
    },
  }
}
