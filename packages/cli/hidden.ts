// A private line typed or pasted at this terminal: a key, a sign-in's return
// address. It is read from stdin without echo and never passes through a
// command line, where a shell's history and the process list would keep it.

import * as system from '@yaks/process/system'
import { Refused } from '@yaks/graph/errors'

let START = '\x1b[200~'
let END = '\x1b[201~'

/** Read one private line, including a terminal's bracketed paste protocol. */
export let readHidden = async (
  read: () => Promise<Uint8Array | null>,
  mask: (shown: boolean) => void = () => {},
): Promise<string> => {
  let input: number[] = []
  let escape = ''
  let pasted = false
  let shown = false
  let text = () => new TextDecoder().decode(new Uint8Array(input)).trim()
  for (;;) {
    let chunk = await read()
    if (!chunk) return text()
    for (let byte of chunk) {
      if (escape) {
        escape += String.fromCharCode(byte)
        if (escape == START || escape == END) {
          pasted = escape == START
          escape = ''
        } else if (!START.startsWith(escape) && !END.startsWith(escape)) {
          escape = ''
        }
        continue
      }
      if (byte == 27) {
        escape = '\x1b'
        continue
      }
      if (byte == 3) throw new Refused('Cancelled')
      if (byte == 10 || byte == 13) {
        if (!pasted) return text()
        continue
      }
      if (byte == 8 || byte == 127) {
        input.pop()
        if (!input.length && shown) mask(shown = false)
        continue
      }
      if (byte < 32) continue
      input.push(byte)
      if (input.length > 16384) throw new Refused('The pasted line is too long')
      if (!shown) mask(shown = true)
    }
  }
}

/** Read one masked line from this process's stdin. `onEnd` signals that stdin
 * closed without a line. */
export let hidden = async (
  signal?: AbortSignal,
  onEnd?: () => void,
): Promise<string> => {
  signal?.throwIfAborted()
  let bytes = new Uint8Array(1024)
  let raw = system.stdin.isTerminal()
  let ended = false
  if (raw) system.stdin.setRaw(true)
  try {
    if (raw) system.stderr.writeSync(new TextEncoder().encode('\x1b[?2004h'))
    let line = await readHidden(
      async () => {
        let n = await system.stdin.read(bytes, signal)
        ended = n == null
        return n == null ? null : bytes.subarray(0, n)
      },
      (shown) =>
        system.stderr.writeSync(
          new TextEncoder().encode(shown ? '****' : '\b\b\b\b    \b\b\b\b'),
        ),
    )
    if (ended && !line) onEnd?.()
    return line
  } finally {
    if (raw) {
      system.stdin.setRaw(false)
      system.stderr.writeSync(new TextEncoder().encode('\x1b[?2004l\n'))
    }
  }
}
