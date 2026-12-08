/** The tab a person lends their Operator from the yaks.app extension's side
 * panel (@yaks/extension). The panel frames the Operator's chat, and the
 * chat's own socket to the Operator's store says it lends the browser
 * (@yaks/extension/wire `LENDS`). While one is open the Operator is offered
 * the browser tools, and each call is sent down the person's newest lending
 * socket and answered up it, and a socket that goes away fails the calls
 * asked of it at once. A socket outlives the seat it was opened with, so its person's
 * seat is asked again on each call and each answer: once they no longer
 * write in the space it is asked and answers nothing more, and closes.
 * @module */
import { type Answer, answerOf, call } from '@yaks/extension/wire'
import { TOOLS } from '@yaks/extension/tools'
import { type Clock, system } from '@yaks/fp'
import type { Told, Tool, ToolContext } from '@yaks/session'
import { CallError } from '@yaks/tools/errors'

/** Who lends a browser through a socket, as the socket's host knows them. */
export type Lent = { person: string; space: string; administrative?: boolean }

/** A socket as its host holds it. */
export type Socket = {
  send: (data: string) => void
  close?: (code?: number, reason?: string) => void
}

/** Whether the person who lent a browser still writes in its space. */
export type Stands = (held: Lent) => Promise<boolean>

/** What a browser answered a call. */
export type Said = Answer['answer']

/** How long a call waits for the browser to answer, in milliseconds: long
 * enough for a step's page to load. */
export let WAIT = 30_000

/** What the model reads when nobody's browser is there to ask. */
export let NONE =
  "The person's browser isn't open to you now. Ask them to open the yaks.app extension's side panel beside the page."

/** What the model reads when the browser a call was asked of went away. */
export let GONE =
  "The yaks.app extension's side panel closed before it answered. Ask the person to open it again."

let refuse = (message: string) => new CallError('browser', message)

/** The browsers lent to one space's Operator: whether a person has one open,
 * a call asked of their newest, an answer a socket brought back, which
 * settles the call it names when it came from that person, and a socket
 * gone, which fails the calls asked of it. `lentOf` says who lends through a
 * socket, or null for one that lends nothing. */
export type Browsers<S extends Socket = Socket> = ReturnType<
  typeof browsers<S>
>

/** What the Operator's tools ask of the browsers lent to it. */
export type BrowsersLent = Pick<Browsers, 'lends' | 'ask'>

export let browsers = <S extends Socket>(
  sockets: () => S[],
  lentOf: (ws: S) => Lent | null,
  stands: Stands,
  clock: Clock = system,
  wait = WAIT,
) => {
  type Asked = { person: string; ws: S; fail: (e: Error) => void }
  let pending = new Map<string, Asked & { done: (a: Said) => void }>()
  let lentBy = (person: string) =>
    sockets().filter((ws) => lentOf(ws)?.person == person)
  // Whether `held`'s person still writes in the space; once they do not,
  // every browser they lent closes, and the calls asked of it fail.
  let seated = async (held: Lent) => {
    if (await stands(held)) return true
    for (let ws of lentBy(held.person)) {
      try {
        ws.close?.(1012, 'authorization handshake required')
      } catch {
        // A browser that has gone away is closed already.
      }
      gone(ws)
    }
    return false
  }
  let ask = async (
    person: string,
    tool: string,
    args: Record<string, unknown>,
  ): Promise<Said> => {
    let newest = lentBy(person).at(-1)
    if (!newest || !await seated(lentOf(newest)!)) throw refuse(NONE)
    return await new Promise<Said>((ok, no) => {
      let ws = lentBy(person).at(-1)
      if (!ws) return no(refuse(NONE))
      let id = crypto.randomUUID()
      let end = () => (cancel(), pending.delete(id))
      let cancel = clock.after(wait, () => {
        end()
        no(new Error(`The browser did not answer ${tool} in ${wait} ms.`))
      })
      pending.set(id, {
        person,
        ws,
        done: (a) => (end(), ok(a)),
        fail: (e) => (end(), no(e)),
      })
      try {
        ws.send(call(id, tool, args))
      } catch {
        // A socket that went away as it was asked: nobody is there.
        end()
        no(refuse(NONE))
      }
    })
  }
  /** An answer a lending socket brought back; whether the frame was one. */
  let heard = (ws: S, data: unknown): boolean => {
    let held = lentOf(ws)
    let a = held && answerOf(data)
    if (!a) return false
    let waiting = pending.get(a.id)
    if (waiting?.person == held!.person) {
      seated(held!).then((yes) => yes && waiting!.done(a!), waiting.fail)
    }
    return true
  }
  let gone = (ws: S) => {
    for (let p of [...pending.values()]) {
      if (p.ws == ws) p.fail(refuse(GONE))
    }
  }
  return {
    lends: (person: string) => lentBy(person).length > 0,
    ask,
    heard,
    gone,
  }
}

/** The browser tools a person's Operator is offered, each run by asking
 * their browser: none while they have no browser open. `told` turns an
 * answer into the call's result: its words, and a screenshot kept where the
 * model is shown it. */
export let browserTools = (
  person: string,
  lent: BrowsersLent,
  told: (said: Said, ctx?: ToolContext) => Promise<Told>,
): Tool[] =>
  lent.lends(person)
    ? TOOLS.map((t) => ({
      name: t.name,
      title: t.title,
      step: t.step,
      description: t.description,
      parameters: t.parameters,
      readOnly: t.readOnly,
      run: async (args, ctx) => {
        let said = await lent.ask(person, t.name, args)
        if (said.error) throw refuse(said.error)
        return told(said, ctx)
      },
    }))
    : []
