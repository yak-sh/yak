export type SeenTurnPart = {
  turn: string
  at: number
  ms: number
  name: 'received' | 'acknowledgment' | 'reply'
  received?: number
}

type Send = {
  at: number
  received?: number
  obscured?: boolean
  first?: Pick<SeenTurnPart, 'name' | 'ms'>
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
  let report = (turn: string, sent: Send) => {
    if (sent.received == null || !sent.first && !sent.obscured) return
    pending.delete(turn)
    post({
      turn,
      at: Math.round(win.performance.timeOrigin + sent.at),
      ...sent.first
        ? { ...sent.first, received: sent.received }
        : { name: 'received', ms: sent.received },
    })
  }
  let obscured = () => {
    for (let [id, sent] of pending) {
      if (!sent.first) sent.obscured = true
      report(id, sent)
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
      report(id, sent)
    },
    forget: (id: string) => pending.delete(id),
    visible: (
      id: string,
      name: 'acknowledgment' | 'reply',
      showing = () => true,
    ) => {
      let sent = pending.get(id)
      if (!sent || sent.first || sent.obscured || !shown() || !showing()) {
        return Promise.resolve()
      }
      return new Promise<void>((resolve) => {
        win.requestAnimationFrame(() =>
          win.requestAnimationFrame(() => {
            if (
              pending.get(id) == sent && !sent.first && !sent.obscured &&
              shown() && showing()
            ) {
              sent.first = { name, ms: Math.round(now() - sent.at) }
              report(id, sent)
            }
            resolve()
          })
        )
      })
    },
  }
}
