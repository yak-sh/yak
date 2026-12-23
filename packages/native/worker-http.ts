// HTTP data carried between the host and a Deno Worker. Request and Response
// aren't cloneable; transferring their streams keeps their bodies streaming.
export type Asked = {
  url: string
  method: string
  headers: [string, string][]
  redirect: RequestRedirect
  body: ReadableStream<Uint8Array> | null
}

export type Said = {
  status: number
  statusText: string
  headers: [string, string][]
  body: ReadableStream<Uint8Array> | null
}

export let asked = (request: Request): Asked => ({
  url: request.url,
  method: request.method,
  headers: [...request.headers],
  redirect: request.redirect,
  body: request.body,
})

export let said = (response: Response): Said => ({
  status: response.status,
  statusText: response.statusText,
  headers: [...response.headers],
  body: response.body,
})

export let requestOf = (
  { url, ...init }: Asked,
  signal?: AbortSignal,
): Request => new Request(url, { ...init, signal })

export let responseOf = ({ body, ...init }: Said): Response =>
  new Response(body, init)

export type Inbox =
  | {
    kind: 'run'
    source: string
    bindings: Record<string, unknown>
    request: Asked
    port: MessagePort
  }
  | { kind: 'sent'; id: number; response: Said }
  | { kind: 'refused'; id: number; message: string }

export type Outbox =
  | { kind: 'answer'; response: Said }
  | { kind: 'failed'; message: string }
  | { kind: 'send'; id: number; request: Asked }
  | { kind: 'cancel'; id: number }

export let transfers = ({ body }: Asked | Said): Transferable[] =>
  body ? [body] : []
