/** Whether the Builder can repeat this call if the connection is cut.
 * Opening a conversation reads it and can mark its notices read. Chat intake
 * with a request ID keeps the message and its draft spend under that same ID
 * across sends. */
export let replayableOperatorCall = (path: string, args: unknown): boolean => {
  if (path == 'conversation' || path == 'tasks') return true
  let call = args as {
    request?: { channel?: unknown }
    options?: { id?: unknown }
  } | null
  let id = call?.options?.id
  return path == 'receive' && call?.request?.channel == 'chat' &&
    typeof id == 'string' && id.length > 0
}
