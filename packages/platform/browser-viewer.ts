import type { Input, Status } from '@yaks/browser'
import { BROWSER_VIEW } from './managed-browser-wire.ts'

let words = (status: Status) => {
  switch (status.mode) {
    case 'agent':
      return 'Watching the agent'
    case 'signing-in':
      return 'View paused for sign-in'
    case 'challenge':
      return 'Take over to finish verification.'
    case 'person':
      return status.yours
        ? 'You have control'
        : 'The agent is paused while you control the browser in another view'
    case 'closed':
      return 'Browser closed'
  }
}

let WIDTH = 960
let HEIGHT = 680
let KEYS = new Set([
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
])

let clamp = (n: number, max: number) =>
  Math.round(Math.max(0, Math.min(n, max)))

/** Open the viewer only for the lifetime of its conversation fold. */
export let mountBrowserViewer = (
  root: HTMLElement,
  ref: string,
): () => void => {
  let make = <T extends keyof HTMLElementTagNameMap>(tag: T, part: string) => {
    let node = root.ownerDocument.createElement(tag)
    node.className = `BrowserViewer_${part}`
    return node
  }
  let panel = make('section', 'Panel')
  panel.setAttribute('aria-label', 'Managed browser')
  let bar = make('div', 'Bar')
  let label = make('p', 'Status')
  label.setAttribute('role', 'status')
  let controls = make('button', 'Control')
  controls.classList.add('Button')
  controls.type = 'button'
  let image = make('img', 'Screen')
  image.width = WIDTH
  image.height = HEIGHT
  image.alt = 'Live browser tab'
  image.draggable = false
  bar.append(label, controls)
  panel.append(bar, image)
  root.append(panel)

  let url = new URL(BROWSER_VIEW, root.ownerDocument.location!.href)
  url.protocol = url.protocol == 'https:' ? 'wss:' : 'ws:'
  url.searchParams.set('ref', ref)
  let socket: WebSocket | undefined
  let gone = false
  let retry = 0
  let reopen: ReturnType<typeof setTimeout> | undefined
  let state: Status | undefined
  let shot: string | undefined
  let pending = false
  let queue: Input[] = []
  let control: 'take' | 'back' | undefined
  let send = (data: unknown) => {
    if (socket?.readyState !== WebSocket.OPEN) return false
    socket.send(JSON.stringify(data))
    return true
  }
  let release = () => {
    if (shot) URL.revokeObjectURL(shot)
    shot = undefined
  }
  let clear = () => {
    image.hidden = true
    image.removeAttribute('src')
    release()
  }
  let shown = () => state?.mode == 'agent' || state?.yours === true
  let draw = (status?: Status) => {
    clear()
    state = status
    queue = []
    control = undefined
    label.textContent = status ? words(status) : 'Connecting to the browser…'
    controls.textContent = status?.yours ? 'Hand back' : 'Take over'
    controls.disabled = !(status?.yours || status?.mode == 'agent' ||
      status?.mode == 'challenge' || status?.mode == 'person')
    image.tabIndex = status?.yours ? 0 : -1
  }
  let advance = () => {
    if (pending) return
    let next = control ? { kind: control } : queue.shift()
    if (!next) return
    control = undefined
    pending = send(next)
  }
  let input = (next: Input) => {
    if (!state?.yours || control) return
    if (next.kind == 'move' && queue.at(-1)?.kind == 'move') queue.pop()
    if (queue.length < 64) queue.push(next)
    advance()
  }
  let connect = () => {
    draw()
    pending = false
    let link = socket = new WebSocket(url)
    link.binaryType = 'arraybuffer'
    link.addEventListener('message', ({ data }) => {
      if (gone || link !== socket) return
      if (typeof data == 'string') {
        let reply = JSON.parse(data) as {
          status?: Status
          ready?: boolean
          notice?: string
        }
        if (reply.status) {
          retry = 0
          draw(reply.status)
        }
        if (reply.notice) label.textContent = reply.notice
        if (reply.ready) {
          pending = false
          controls.disabled = !state || state.mode == 'closed' ||
            state.mode == 'signing-in'
          advance()
        }
      } else {
        if (shown()) {
          // Hiding a focused image blurs it and interrupts keyboard input.
          release()
          shot = URL.createObjectURL(new Blob([data], { type: 'image/jpeg' }))
          image.src = shot
          image.hidden = false
        }
        send({ kind: 'ack' })
      }
    })
    link.addEventListener('close', () => {
      if (gone || link !== socket) return
      if (state?.mode == 'closed') return clear()
      draw()
      if (retry < 4) reopen = setTimeout(connect, 500 * ++retry)
      else label.textContent = 'Browser view unavailable'
    })
  }

  controls.addEventListener('click', () => {
    if (controls.disabled) return
    queue = []
    control = state?.yours ? 'back' : 'take'
    controls.disabled = true
    advance()
  })
  let point = (event: MouseEvent) => {
    let at = image.getBoundingClientRect()
    return {
      x: clamp((event.clientX - at.left) * WIDTH / at.width, WIDTH - 1),
      y: clamp((event.clientY - at.top) * HEIGHT / at.height, HEIGHT - 1),
    }
  }
  image.addEventListener(
    'pointermove',
    (event) => input({ kind: 'move', ...point(event) }),
  )
  image.addEventListener('pointerdown', (event) => {
    if (!state?.yours || event.button != 0) return
    event.preventDefault()
    image.focus()
    image.setPointerCapture(event.pointerId)
    input({ kind: 'down', ...point(event) })
  })
  let released = (event: PointerEvent) => input({ kind: 'up', ...point(event) })
  image.addEventListener('pointerup', released)
  image.addEventListener('pointercancel', released)
  image.addEventListener('wheel', (event) => {
    if (!state?.yours) return
    event.preventDefault()
    let delta = (n: number, max: number) =>
      Math.sign(n) * clamp(Math.abs(n), max)
    input({
      kind: 'wheel',
      ...point(event),
      dx: delta(event.deltaX, WIDTH),
      dy: delta(event.deltaY, HEIGHT),
    })
  }, { passive: false })
  image.addEventListener('keydown', (event) => {
    if (
      !state?.yours || event.metaKey || event.ctrlKey || event.altKey ||
      (event.shiftKey && event.key == 'Tab')
    ) return
    if (KEYS.has(event.key)) {
      event.preventDefault()
      input({ kind: 'key', key: event.key })
    } else if ([...event.key].length == 1) {
      event.preventDefault()
      input({ kind: 'text', text: event.key })
    }
  })
  image.addEventListener('paste', (event) => {
    if (!state?.yours) return
    let text = event.clipboardData?.getData('text')
    if (!text) return
    event.preventDefault()
    input({ kind: 'text', text: text.slice(0, 256) })
  })

  connect()
  return () => {
    gone = true
    clearTimeout(reopen)
    clear()
    socket?.close()
    panel.remove()
  }
}
