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
  first?: Pick<SeenTurnPart, 'name' | 'ms'>
}

/** Clock Send, its receipt, and the first displayed Operator words. */
export let turnClock = (
  post: (part: SeenTurnPart) => void,
  win: Pick<Window, 'performance' | 'requestAnimationFrame' | 'document'> =
    window,
) => {
  let pending = new Map<string, Send>()
  let now = () => win.performance.now()
  let visible = () => win.document.visibilityState == 'visible'
  let report = (turn: string, sent: Send) => {
    if (sent.received == null || !sent.first && visible()) return
    pending.delete(turn)
    post({
      turn,
      at: Math.round(win.performance.timeOrigin + sent.at),
      ...sent.first
        ? { ...sent.first, received: sent.received }
        : { name: 'received', ms: sent.received },
    })
  }
  return {
    start: (id: string) => pending.set(id, { at: now() }),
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
      if (!visible() || !showing() || !sent || sent.first) {
        return Promise.resolve()
      }
      return new Promise<void>((resolve) => {
        win.requestAnimationFrame(() =>
          win.requestAnimationFrame(() => {
            if (
              pending.get(id) == sent && !sent.first && visible() && showing()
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
