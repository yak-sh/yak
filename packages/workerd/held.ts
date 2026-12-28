// A hold refuses RPC before the handler can return its usual answer. The
// runtime carries the error's message, not its name, across that boundary.
export let HELD = 'this Worker is held'

/** A Worker deliberately not answering yet (status 503). */
export let heldError = (cause?: Error): Error =>
  Object.assign(new Error(HELD, { cause }), { name: 'Busy' })
