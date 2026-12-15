/** Whether the Builder can repeat this call if the connection is cut.
 * Work and repair listings only read. Opening a conversation can also mark its
 * notices read. Chat and repair requests with an ID keep one
 * request across sends. */
export let operatorCall = (path: string, args: unknown) => {
  if (path == 'work' || path == 'repairs' || path == 'search') {
    return { readOnly: true }
  }
  // The person's words an outside assistant passed on are kept once by
  // their own eid (./person-said.ts).
  if (path == 'conversation' || path == 'tasks' || path == 'said') {
    return { replayable: true }
  }
  let call = args as {
    request?: { channel?: unknown }
    options?: { id?: unknown }
  } | null
  let id = call?.options?.id
  if (
    path == 'receive' &&
    (call?.request?.channel == 'chat' || call?.request?.channel == 'error') &&
    typeof id == 'string' && id.length > 0
  ) return { replayable: true }
}

/** Whether the caller can safely send this Operator request again. */
export let replayableOperatorCall = (path: string, args: unknown): boolean =>
  operatorCall(path, args) != null
/** The most context a message sends to the Operator, as JSON. */
export let OPERATOR_CONTEXT_LIMIT = 4000
