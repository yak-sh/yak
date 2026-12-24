import type { Action, Input } from '@yaks/browser'

export let MANAGED_BROWSER: string = '/api/managed-browser'
export let BROWSER_VIEW: string = MANAGED_BROWSER + '/view'

export type Principal = {
  person: string
  space: string
  agent: string
  conversation: string
}

export type BrowserMachine = { id: string; relay: string }

export type Lease = Principal & {
  machine?: BrowserMachine
  id: string
  connection: string
  revision: string
  call: string
  integration?: string
  remember?: boolean
  /** The address of an extension build the run's browser loads. */
  extension?: string
}

export type Usage = {
  browserMs: number
  relayMs: number
  requests: number
  received: number
  frames: number
  bytes: number
  dollars: number
  outcome: string
}

export type Command =
  | Action
  | { kind: 'status' }
  | { kind: 'signIn' }
  | { kind: 'close' }
  /** An emailed or texted code for the waiting verification step. */
  | { kind: 'code'; text: string }
type ViewerMessage = { kind: 'ack' } | { kind: 'take' } | { kind: 'back' } | {
  kind: 'input'
  input: Input
}

let integer = (value: unknown, lo: number, hi: number): value is number =>
  typeof value == 'number' && Number.isInteger(value) && value >= lo &&
  value <= hi

let keys = new Set([
  'Enter',
  'Tab',
  'Backspace',
  'Delete',
  'Escape',
  'Home',
  'End',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'PageUp',
  'PageDown',
  'Space',
])
let key = (value: unknown): value is string =>
  typeof value == 'string' && keys.has(value)
let typed = (value: unknown, max: number): value is string =>
  typeof value == 'string' && value.length > 0 && value.length <= max

export let command = (data: unknown): Command | undefined => {
  if (!data || typeof data != 'object' || !('kind' in data)) return
  let input = data as Record<string, unknown>
  let { kind, path, target, text, dx, dy, tab, accept } = input
  switch (kind) {
    case 'status':
    case 'signIn':
    case 'close':
    case 'observe':
    case 'closeTab':
      return { kind }
    case 'navigate':
      return typed(path, 4_096) ? { kind, path } : undefined
    case 'download':
      return target == null
        ? { kind }
        : integer(target, 1, 60)
        ? { kind, target }
        : undefined
    case 'code':
      return typeof text == 'string' && /^[A-Za-z0-9-]{3,12}$/.test(text)
        ? { kind, text }
        : undefined
    case 'extension':
      return path == null
        ? { kind }
        : typed(path, 256)
        ? { kind, path }
        : undefined
    case 'click':
    case 'hover':
    case 'wait':
      return integer(target, 1, 60) ? { kind, target } : undefined
    case 'type':
      return integer(target, 1, 60) && typed(text, 2_000)
        ? { kind, target, text }
        : undefined
    case 'key':
      return key(input.key) ? { kind, key: input.key } : undefined
    case 'tab':
      return tab == null || integer(tab, 1, 10_000)
        ? { kind, tab: tab ?? undefined }
        : undefined
    case 'wheel':
      return integer(dx, -960, 960) && integer(dy, -680, 680)
        ? { kind, dx, dy }
        : undefined
    case 'dialog':
      return typeof accept == 'boolean' ? { kind, accept } : undefined
  }
}

export let viewerMessage = (raw: unknown): ViewerMessage | undefined => {
  if (typeof raw != 'string' || raw.length > 4_096) return
  let data: Record<string, unknown>
  try {
    data = JSON.parse(raw)
  } catch {
    return
  }
  if (!data || typeof data != 'object') return
  let { kind, text, x, y, dx, dy } = data
  switch (kind) {
    case 'ack':
    case 'take':
    case 'back':
      return { kind }
    case 'text':
      if (typed(text, 256)) return { kind: 'input', input: { kind, text } }
      return
    case 'key':
      if (key(data.key)) {
        return { kind: 'input', input: { kind, key: data.key } }
      }
      return
  }
  if (!integer(x, 0, 959) || !integer(y, 0, 679)) return
  switch (kind) {
    case 'move':
    case 'down':
    case 'up':
      return { kind: 'input', input: { kind, x, y } }
    case 'wheel':
      if (integer(dx, -960, 960) && integer(dy, -680, 680)) {
        return { kind: 'input', input: { kind, x, y, dx, dy } }
      }
  }
}
