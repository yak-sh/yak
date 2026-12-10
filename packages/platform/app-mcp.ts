// An app's own MCP server: the door a business hands its customers'
// assistants (ChatGPT, Claude) at its own address. Its tools are the app's
// commands the caller may run (./app-command.ts `admits`), under the names
// the app gave them, and a call runs the command exactly as the app's page
// runs it. The protocol is @yaks/mcp's; who is asking and how a command runs
// are the host's.
//
// Unlike the platform's connector, whose tool list is fixed for every caller
// because a directory snapshots it, this list is one app's, and moves only
// when the app's commands do.
import {
  type Implementation,
  protocol,
  ProtocolError,
  type Server,
} from '@yaks/mcp'
import { schemaOf, type ToolDef, type Tools } from '@yaks/tools/declared'
import { CallError } from '@yaks/tools/errors'
import { display } from '@yaks/tools/display'
import { admits, type Caller, type Reply } from './app-command.ts'

let object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v == 'object' && !Array.isArray(v)

/** A file the assistant hands over: one attached to or made in a ChatGPT
 * conversation (its temporary `download_url` and `file_id`), or any https
 * address for one, given as `download_url`. */
export type Handed = {
  download_url: string
  file_id?: string
  mime_type?: string
  file_name?: string
}

/** What an app's door is built from: how it presents itself, the app's
 * commands, who is calling, how one command runs for them, and how a file
 * handed to a command becomes the text the command reads. */
export type Door = {
  info: Implementation
  instructions?: string
  tools: Tools
  who: Caller
  run: (
    name: string,
    tool: ToolDef,
    args: Record<string, unknown>,
  ) => Promise<Reply>
  file: (file: Handed) => Promise<string>
  report?: (err: unknown) => unknown
}

// An input the app declared `"file": true` takes files: one, or a list when
// it is an array. The command reads each as text, the address the door
// answered for it, so the same command serves a page that sends addresses.
let filesOf = (tool: ToolDef) =>
  Object.entries(tool.input)
    .filter(([, arg]) => arg.file === true)
    .map(([name]) => name)

let FILE = {
  type: 'object',
  properties: {
    download_url: { type: 'string' },
    file_id: { type: 'string' },
    mime_type: { type: 'string' },
    file_name: { type: 'string' },
  },
  required: ['download_url'],
}

let fileSchema = (arg: Record<string, unknown>) => {
  let { file: _, type, items: __, ...rest } = arg
  return type == 'array'
    ? { ...rest, type: 'array', items: FILE }
    : { ...rest, ...FILE }
}

/** The commands `who` may run here, as MCP lists a tool. A file input is
 * listed as ChatGPT's file parameter (`openai/fileParams`), so ChatGPT hands
 * over a picture or document from the conversation itself.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let [tool] = offered({
 *   prepare: {
 *     description: 'Make a book',
 *     floor: 'person',
 *     worker: '/prepare',
 *     input: {
 *       title: { type: 'string' },
 *       images: { type: 'array', items: { type: 'string' }, file: true },
 *     },
 *   },
 * }, { person: 'p', role: null })
 * equal(tool._meta, { 'openai/fileParams': ['images'] })
 * let images = tool.inputSchema.properties.images as { items: { required: string[] } }
 * equal(images.items.required, ['download_url'])
 * equal(tool.inputSchema.properties.title, { type: 'string' })
 * ``` */
export let offered = (tools: Tools, who: Caller) =>
  Object.entries(tools)
    .filter(([, tool]) => tool.discoverable !== false && admits(tool, who))
    .map(([name, tool]) => {
      let files = filesOf(tool), schema = schemaOf(tool)
      for (let field of files) {
        schema.properties[field] = fileSchema(schema.properties[field])
      }
      return {
        name,
        description: tool.description ?? name,
        inputSchema: schema,
        annotations: {
          readOnlyHint: tool.query != null || tool.readOnly === true,
          // An app's worker may reach anywhere: a print order, a payment.
          openWorldHint: tool.worker != null,
        },
        ...files.length ? { _meta: { 'openai/fileParams': files } } : {},
      }
    })

let handed =
  (file: (f: Handed) => Promise<string>, field: string) => (v: unknown) => {
    if (typeof v == 'string') return Promise.resolve(v)
    if (object(v) && typeof v.download_url == 'string') {
      return file(v as Handed)
    }
    throw new CallError(
      'arguments',
      `${field} is a file: give it as {download_url}, or its address as text`,
    )
  }

/** The call's arguments with each handed file made the text its command
 * reads: an address given as text stays as it is.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let tool = {
 *   description: 'Make a book',
 *   input: {
 *     pdf: { type: 'string', file: true },
 *     images: { type: 'array', file: true },
 *   },
 * }
 * let kept = (f: { download_url: string }) => Promise.resolve('kept:' + f.download_url)
 * equal(
 *   await filed(tool, {
 *     pdf: 'https://example.com/book.pdf',
 *     images: [{ download_url: 'a' }, { download_url: 'b', file_id: 'f' }],
 *   }, kept),
 *   { pdf: 'https://example.com/book.pdf', images: ['kept:a', 'kept:b'] },
 * )
 * ``` */
export let filed = async (
  tool: ToolDef,
  args: Record<string, unknown>,
  file: (f: Handed) => Promise<string>,
) => {
  let out = { ...args }
  for (let field of filesOf(tool)) {
    let v = out[field]
    if (v == null) continue
    let one = handed(file, field)
    out[field] = Array.isArray(v) ? await Promise.all(v.map(one)) : await one(v)
  }
  return out
}

type Result = {
  content: (
    | { type: 'text'; text: string }
    | { type: 'image'; data: string; mimeType: string }
  )[]
  structuredContent?: Record<string, unknown>
  isError?: true
}

// A picture a command answered as data, `{mime, base64}` (a page preview), is
// shown as one: the assistant sees it and shows it to the person, where its
// base64 as text would only fill the conversation.
let picture = (v: unknown) =>
  object(v) && typeof v.base64 == 'string' && typeof v.mime == 'string' &&
    v.mime.startsWith('image/')
    ? { data: v.base64, mime: v.mime }
    : null

// The door is the app's own, so a command's words are its answer alone: the
// command and the app it ran in, which yaks.app's connector names among many
// apps, are what the assistant just called.
let words = (reply: Reply, value: unknown) =>
  reply.json !== undefined
    ? display(value)
    : object(value) && Array.isArray(value.rows)
    ? display(value.rows)
    : reply.text

/** A command's answer as a tool result: its words for a client that reads
 * text, and its value for one that reads structure.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { display } from '@yaks/tools/display'
 * equal(
 *   resultOf({ text: 'quote: answered in shop/shop', value: {}, json: { n: 1 } }),
 *   {
 *     content: [{ type: 'text', text: display({ n: 1 }) }],
 *     structuredContent: { n: 1 },
 *   },
 * )
 * equal(resultOf({ text: 'ok', value: { done: true } }).content, [
 *   { type: 'text', text: 'ok' },
 * ])
 * equal(
 *   resultOf({
 *     text: 'page',
 *     value: {},
 *     json: { mime: 'image/png', base64: 'iVBOR' },
 *   }),
 *   {
 *     content: [{ type: 'image', data: 'iVBOR', mimeType: 'image/png' }],
 *     structuredContent: { mime: 'image/png' },
 *   },
 * )
 * ``` */
export let resultOf = (reply: Reply): Result => {
  let value = reply.json !== undefined ? reply.json : reply.value
  let image = picture(value)
  if (image) {
    return {
      content: [{ type: 'image', data: image.data, mimeType: image.mime }],
      structuredContent: { mime: image.mime },
    }
  }
  return {
    content: [{ type: 'text', text: words(reply, value) }],
    structuredContent: object(value) ? value : { value },
  }
}

/** A refusal as a tool result the assistant reads and can act on: what the
 * command said, since the door is the app's own (see `words`).
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { CallError } from '@yaks/tools/errors'
 * let said = new CallError('arguments', 'quote in shop/shop: Choose Standard.')
 * said.cause = new CallError('arguments', 'Choose Standard.')
 * equal(refusalOf(said).content, [{ type: 'text', text: 'Choose Standard.' }])
 * ```
 */
export let refusalOf = (err: CallError): Result => {
  let said = err.cause instanceof CallError ? err.cause : err
  return {
    content: [{
      type: 'text',
      text: [said.summary, said.detail].filter(Boolean).join(' '),
    }],
    isError: true,
  }
}

/** The protocol server for one caller at one app. */
export let appServer = (door: Door): Server => {
  let server = protocol({
    info: door.info,
    capabilities: { tools: {} },
    ...door.instructions ? { instructions: door.instructions } : {},
    report: door.report,
  })
  let tools = () => offered(door.tools, door.who)
  server.handle('tools/list', () => ({ tools: tools() }))
  server.handle('tools/call', async (params) => {
    let name = String(params.name ?? '')
    let tool = door.tools[name]
    if (!tool || !tools().some((t) => t.name == name)) {
      throw new ProtocolError(-32602, `Tool ${name} not found`)
    }
    let args = object(params.arguments) ? params.arguments : {}
    try {
      return resultOf(
        await door.run(name, tool, await filed(tool, args, door.file)),
      )
    } catch (err) {
      if (err instanceof CallError) return refusalOf(err)
      throw err
    }
  })
  return server
}

let rpc = (id: unknown, error: { code: number; message: string }) =>
  Response.json({ jsonrpc: '2.0', id: id ?? null, error })

/** One HTTP exchange with a server: a JSON-RPC request POSTed, its reply
 * answered as JSON. Nothing is held between requests, so there is no stream
 * to open: a GET is refused as the transport allows. */
export let exchange = async (
  server: Server,
  req: Request,
): Promise<Response> => {
  if (req.method != 'POST') {
    return new Response(null, { status: 405, headers: { allow: 'POST' } })
  }
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return rpc(null, { code: -32700, message: 'parse error' })
  }
  if (!object(body)) {
    return rpc(null, { code: -32600, message: 'one request at a time' })
  }
  if (body.id == null) return new Response(null, { status: 202 })
  if (typeof body.method != 'string') {
    return rpc(body.id, { code: -32600, message: 'not a JSON-RPC request' })
  }
  let { reply } = await server.answer(
    body as Parameters<Server['answer']>[0],
    'legacy',
    req.signal,
  )
  return Response.json(reply)
}
