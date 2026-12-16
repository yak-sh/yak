// The frames between the Operator and the browser that lends it a tab, said
// once for both ends: a call goes to the browser, an answer comes back with
// the call's id. They ride the socket the Operator's chat already holds to the
// Operator's store, once the chat said it lends the browser (`LENDS`).

/** A tool call the Operator sends the browser. */
export type Call = { call: { id: string; tool: string; args: Args } }

/** The arguments a call carries, as the model gave them. */
export type Args = Record<string, unknown>

/** An image an answer carries, base64 so it fits a text frame. */
export type Shot = { mime: string; base64: string }

/** What the browser answers a call: words for the model, an image beside
 * them, or why it could not. */
export type Answer = {
  answer: { id: string; text?: string; image?: Shot; error?: string }
}

/** A call frame. */
export let call = (id: string, tool: string, args: Args = {}): string =>
  JSON.stringify({ call: { id, tool, args } } satisfies Call)

/** An answer frame. */
export let answer = (a: Answer['answer']): string =>
  JSON.stringify({ answer: a } satisfies Answer)

let parsed = (data: unknown): Record<string, unknown> | null => {
  if (typeof data != 'string') return null
  try {
    let v = JSON.parse(data)
    return v && typeof v == 'object' ? v : null
  } catch {
    return null
  }
}

/** The call a frame holds, or null for anything else. */
export let callOf = (data: unknown): Call['call'] | null => {
  let c = parsed(data)?.call as Call['call'] | undefined
  return c && typeof c.id == 'string' && typeof c.tool == 'string'
    ? { id: c.id, tool: c.tool, args: c.args ?? {} }
    : null
}

/** The answer a frame holds, or null for anything else. */
export let answerOf = (data: unknown): Answer['answer'] | null => {
  let a = parsed(data)?.answer as Answer['answer'] | undefined
  return a && typeof a.id == 'string' ? a : null
}

/** The frame a chat sends on its socket, each time it opens, to lend the
 * person's browser through it: calls then come down that socket. */
export let LENDS = '{"lends":true}'

/// lendsOf('{"lends":true}') -> true
/// lendsOf('{"tab":{}}') -> false
/** Whether a frame says its socket lends the browser. */
export let lendsOf = (data: unknown): boolean => parsed(data)?.lends === true

/** The identifier minted by the page for the life of its screen. */
export let screenId = (id: unknown): string | undefined =>
  typeof id == 'string' &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)
    ? id
    : undefined

/** A socket offers either one page or the extension's browser. */
export let offered = (data: unknown): { screen?: string } | undefined => {
  let frame = parsed(data)
  if (frame?.lends === true) return {}
  let screen = screenId(frame?.screen)
  return screen ? { screen } : undefined
}
