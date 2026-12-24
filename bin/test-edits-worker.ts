// Reads what a change edits (./test-changes.ts `edits`) on a thread of its
// own: comparing versions loads the TypeScript parser, which on the driver's
// thread would hold up the dependency survey it runs beside.
import { edits } from './test-changes.ts'

let port = self as unknown as {
  onmessage: (e: MessageEvent<{ at?: string; paths?: string[] }>) => void
  postMessage: (said: unknown) => void
}

// Loaded before it is asked, while the driver finds the change.
let ready = import('./test-edits.ts')

port.onmessage = async ({ data }) => {
  try {
    await ready
    port.postMessage({ edits: await edits(data) })
  } catch (error) {
    port.postMessage({ error: String(error) })
  }
}
