// File inputs are references inside the call. Only the transport that received
// the attachment knows how to put it in the caller's store.
import { CallError } from '@yaks/tools/errors'
import { type ChatFile, downloadChatFile } from './chat.ts'
import { addressed } from './representation.ts'
import { type Streamed, streamOf } from './stream.ts'

type Fields = Record<string, Record<string, unknown>>
type Args = Record<string, unknown>
export type Handed = Omit<ChatFile, 'file_id'> & { file_id?: string }

let object = (v: unknown): v is Args =>
  !!v && typeof v == 'object' && !Array.isArray(v)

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

export let fileFields = (schema: Args): Fields =>
  Object.fromEntries(
    Object.entries(schema.properties as Fields ?? {})
      .filter(([, prop]) => prop?.file === true),
  )

/** MCP's file parameter and ChatGPT's discovery hint. A standalone host
 * also accepts the immutable address a client got back from /blob. */
export let fileParams = <S extends Args>(
  schema: S,
  references = false,
): { inputSchema: S; _meta?: Record<string, string[]> } => {
  let fields = fileFields(schema), names = Object.keys(fields)
  if (!names.length) return { inputSchema: schema }
  let properties = { ...schema.properties as Fields }
  let one = references ? { anyOf: [{ type: 'string' }, FILE] } : FILE
  for (let name of names) {
    let { file: _, type, items: __, base64: ___, ...rest } = fields[name]
    properties[name] = {
      ...rest,
      ...references ? { file: true } : {},
      ...type == 'array' ? { type, items: one } : one,
    }
  }
  return {
    inputSchema: { ...schema, properties },
    _meta: { 'openai/fileParams': names },
  }
}

/** Turn one or many attachments into the references their command reads.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let tool = { input: {
 *   pdf: { type: 'string', file: true },
 *   images: { type: 'array', file: true },
 * } }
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
  tool: { input: Fields },
  args: Args,
  file: (f: Handed) => Promise<string>,
  reference: (v: string) => Promise<string> = (v) => Promise.resolve(v),
): Promise<Args> => {
  let out = { ...args }
  for (let field of Object.keys(fileFields({ properties: tool.input }))) {
    let value = args[field]
    if (value == null) continue
    let one = (v: unknown) => {
      if (typeof v == 'string') return reference(v)
      if (object(v) && typeof v.download_url == 'string') {
        return file(v as Handed)
      }
      throw new CallError(
        'arguments',
        `${field} is a file: give it as {download_url}, or its address as text`,
      )
    }
    out[field] = Array.isArray(value)
      ? await Promise.all(value.map(one))
      : await one(value)
  }
  return out
}

type Send = (request: Request) => Response | Promise<Response>
type Attachment = { body: Streamed; name?: string; mime?: string }

/** Upload through the same routes and filters as a page. */
export let postFile = async (
  send: Send,
  at: URL,
  { body, name, mime }: Attachment,
  headers?: HeadersInit,
): Promise<{ url: string; eid: string }> => {
  let h = new Headers(headers)
  if (name) h.set('x-yak-name', encodeURIComponent(name))
  if (mime) h.set('content-type', mime)
  try {
    let init = {
      method: 'POST',
      headers: h,
      body: body.stream,
      duplex: 'half',
      redirect: 'manual' as const,
    }
    let r = await send(new Request(at, init))
    if (!r.ok) {
      let reason = await r.json().catch(() => null) as
        | { message?: string }
        | null
      if (r.status >= 500) throw new Error(`Upload failed (${r.status})`)
      throw new CallError(
        'file',
        reason?.message ?? `Upload refused (${r.status})`,
      )
    }
    let reply: unknown = await r.json()
    if (
      !object(reply) || typeof reply.url != 'string' ||
      typeof reply.eid != 'string'
    ) {
      throw new Error('Missing blob upload receipt')
    }
    return { url: reply.url, eid: reply.eid }
  } finally {
    if (!body.stream.locked) await body.stream.cancel()
  }
}

export type Receive = (fields: Fields, args: Args) => Promise<Args>

// The old field names its inline bytes. Decode only inside the bounded MCP
// envelope, never in the runner that records a call.
let inline = (value: unknown): Attachment => {
  if (typeof value == 'string') {
    try {
      return { body: streamOf(Uint8Array.fromBase64(value)) }
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e
    }
  }
  throw new CallError('arguments', 'Expected base64 file bytes')
}

/** Resolve a file as the caller, including authorization of a prior upload.
 * Signed attachment URLs never become call arguments. */
export let receive =
  (send: Send, request: Request): Receive => async (input, args) => {
    let at = new URL('./blob', request.url)
    let headers = new Headers(request.headers)
    for (
      let key of [
        'content-type',
        'content-length',
        'content-encoding',
        'x-yak-name',
        'transfer-encoding',
        'range',
        'if-none-match',
      ]
    ) headers.delete(key)
    let post = (f: Attachment) => postFile(send, at, f, headers)
    let reference = async (url: string) => {
      let path = at.pathname + '/'
      let address = url.startsWith(path) && addressed(url.slice(path.length))
      if (address && address.eid) {
        let r = await send(
          new Request(new URL(url, at), { method: 'HEAD', headers }),
        )
        if (r.ok) return address.sha
        if (r.status >= 500) throw new Error(`Blob read failed (${r.status})`)
      }
      throw new CallError(
        'file',
        'Supply the address returned by the blob upload',
      )
    }
    let out = await filed(
      { input },
      args,
      async (file) => (await post(await downloadChatFile(file, 'file'))).eid,
      reference,
    )
    for (let [name, { base64 }] of Object.entries(input)) {
      if (typeof base64 != 'string' || !Object.hasOwn(out, base64)) continue
      if (name in out) {
        throw new CallError(
          'arguments',
          `Supply only one of ${name} and ${base64}`,
        )
      }
      let file = inline(out[base64])
      delete out[base64]
      out[name] = (await post(file)).eid
    }
    return out
  }
