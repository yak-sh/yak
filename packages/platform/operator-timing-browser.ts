export type SeenTurnPart = {
  turn: string
  at: number
  ms: number
  name: 'received' | 'acknowledgment' | 'reply' | 'heard'
  received?: number
}

type Send = {
  at: number
  received?: number
  obscured?: boolean
  reply?: number
  acknowledgment?: number
  heard?: number
}

let turnKey = (space: string, person: string, request: string) =>
  `operator-turn:${space}:${person}:${request}`

/** Carry Send through a same-origin navigation in this tab. */
export let keepTurn = (
  win: Pick<Window, 'sessionStorage'>,
  space: string,
  person: string,
  request: string,
  at: number,
): void => {
  try {
    win.sessionStorage.setItem(turnKey(space, person, request), String(at))
  } catch { /* Timing is optional when the tab disallows storage. */ }
}

export let takeTurn = (
  win: Pick<Window, 'sessionStorage'>,
  space: string,
  person: string,
  request: string,
): number | undefined => {
  try {
    let key = turnKey(space, person, request)
    let at = win.sessionStorage.getItem(key)
    if (at == null) return
    win.sessionStorage.removeItem(key)
    return Number(at)
  } catch { /* Timing is optional when the tab disallows storage. */ }
}

/** Clock Send, its receipt, and the first displayed Operator words. A send
 * that goes out of sight before its first paint keeps the receipt alone;
 * a frame that resumes when the user returns is not a slow first word. */
export let turnClock = (
  post: (part: SeenTurnPart) => void,
  win: Pick<Window, 'performance' | 'requestAnimationFrame' | 'document'> =
    window,
) => {
  let pending = new Map<string, Send>()
  let now = () => win.performance.now()
  let shown = () => win.document.visibilityState == 'visible'
  let report = (
    turn: string,
    sent: Send,
    name: SeenTurnPart['name'],
    ms: number,
  ) => {
    post({
      turn,
      at: Math.round(win.performance.timeOrigin + sent.at),
      name,
      ms,
    })
  }
  let obscured = () => {
    for (let [id, sent] of pending) {
      sent.obscured = true
      if (sent.received != null) pending.delete(id)
    }
  }
  let visibility = () => {
    if (!shown()) obscured()
  }
  win.document.addEventListener('visibilitychange', visibility)
  return {
    start: (id: string) => pending.set(id, { at: now(), obscured: !shown() }),
    obscured,
    close: () => {
      win.document.removeEventListener('visibilitychange', visibility)
      pending.clear()
    },
    received: (id: string) => {
      let sent = pending.get(id)
      if (!sent || sent.received != null) return
      sent.received = Math.round(now() - sent.at)
      report(id, sent, 'received', sent.received)
      if (sent.reply != null || sent.obscured) pending.delete(id)
    },
    handoff: (id: string) => {
      let sent = pending.get(id)
      if (!sent || sent.obscured || sent.reply != null || !shown()) return
      pending.delete(id)
      return Math.round(win.performance.timeOrigin + sent.at)
    },
    resume: (id: string, at: number) => {
      let start = at - win.performance.timeOrigin
      if (
        shown() && Number.isFinite(start) && now() - start >= 0 &&
        now() - start < 10 * 60_000
      ) {
        pending.set(id, { at: start, received: 0 })
      }
    },
    /** The reply's first words reached the page, before it draws them: what
     * its paint took is `reply` less this, on the page's own clock. */
    heard: (id: string) => {
      let sent = pending.get(id)
      if (
        !sent || sent.heard != null || sent.reply != null || sent.obscured ||
        !shown()
      ) return
      sent.heard = Math.round(now() - sent.at)
      report(id, sent, 'heard', sent.heard)
    },
    forget: (id: string) => pending.delete(id),
    visible: (
      id: string,
      name: 'acknowledgment' | 'reply',
      showing = () => true,
    ) => {
      let sent = pending.get(id)
      if (
        !sent || sent[name] != null || sent.obscured || !shown() || !showing()
      ) {
        return Promise.resolve()
      }
      return new Promise<void>((resolve) => {
        win.requestAnimationFrame(() =>
          win.requestAnimationFrame(() => {
            if (
              pending.get(id) == sent && sent[name] == null && !sent.obscured &&
              shown() && showing()
            ) {
              let ms = sent[name] = Math.round(now() - sent.at)
              report(id, sent, name, ms)
              if (name == 'reply' && sent.received != null) pending.delete(id)
            }
            resolve()
          })
        )
      })
    },
  }
}
