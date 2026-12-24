/** The Operator chat lends its own screen or a tab in the yaks.app extension
 * through its socket to the Operator's store. Each time the socket opens it
 * says which it lends. The answer goes up the socket the call came down.
 * @module */
import { type Answer, answer, callOf, LENDS } from '@yaks/extension/wire'

/** The sockets a lending chat opens (`open`, a browser's WebSocket), and how
 * an answer from its parent reaches the socket its call came down. `ask`
 * hands a call to the parent. */
export let lending = (
  ask: (call: NonNullable<ReturnType<typeof callOf>>) => void,
  open: (address: string, protocols: string[]) => WebSocket = (a, p) =>
    new WebSocket(a, p),
  screen?: string,
): {
  connect: (address: string, protocols: string[]) => WebSocket
  answered: (a: Answer['answer']) => void
} => {
  let asked = new Map<string, WebSocket>()
  return {
    /** A socket for the chat's store, which lends the browser. Its listener
     * comes first, so a call never reaches the store's own. */
    connect: (address: string, protocols: string[]) => {
      let ws = open(address, protocols)
      ws.addEventListener(
        'open',
        () => ws.send(screen ? JSON.stringify({ screen }) : LENDS),
      )
      ws.addEventListener('message', (e) => {
        let call = callOf(e.data)
        if (!call) return
        e.stopImmediatePropagation()
        asked.set(call.id, ws)
        ask(call)
      })
      ws.addEventListener('close', () => {
        for (let [id, at] of asked) if (at == ws) asked.delete(id)
      })
      return ws
    },
    /** The parent's answer to a call, sent up the socket it came down. */
    answered: (a: Answer['answer']) => {
      let ws = asked.get(a.id)
      asked.delete(a.id)
      if (ws?.readyState == WebSocket.OPEN) ws.send(answer(a))
    },
  }
}
