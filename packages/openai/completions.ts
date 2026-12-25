// One Chat Completions request to an OpenAI-compatible server that asks no key
// (Ollama, llama.cpp, vLLM), answered with the server's own JSON. A host that
// has such a server and no conversation to keep asks it here.

import { asking, type Observe, reached, refusedBy } from '@yaks/model/asking'

/** A server by its base (`http://127.0.0.1:11434/v1`), and the model asked. */
export type Server = { url: string; name: string }

type Input = {
  response_format?: { type?: string; json_schema?: Record<string, unknown> }
}

// A bare schema, as Workers AI takes one, named as this API takes it: Ollama
// ignores one that isn't.
let named = (input: Input): Input => {
  let format = input.response_format
  if (!format?.json_schema || format.json_schema.schema) return input
  return {
    ...input,
    response_format: {
      ...format,
      json_schema: { name: 'answer', schema: format.json_schema },
    },
  }
}

/** Ask `name` at `url`; `input` is the request without its model. */
export let completions = (
  { url, name }: Server,
  send: typeof fetch = fetch,
  observe?: Observe,
): (input: unknown) => Promise<unknown> =>
(input) =>
  asking(
    {
      service: 'model server',
      name: 'chat completions',
      scope: URL.parse(url)?.host ?? 'custom',
    },
    async (signal) => {
      let res = await reached(
        send,
        url.replace(/\/+$/, '') + '/chat/completions',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ model: name, ...named(input as Input) }),
          signal,
        },
        `${name} was not reached`,
      )
      if (res.ok) return await res.json() as unknown
      throw refusedBy(
        res.status,
        `${name} answered ${res.status}: ${await res.text()}`,
      )
    },
    { observe },
  )
