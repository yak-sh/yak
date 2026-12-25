// A sender in another process. The one that holds the credentials serves
// `handing(sender)`, and the one that composes letters sends through
// `handed(door)`. What a sender throws says whether the letter left, and a
// call between processes keeps only an error's words, so each answer is data.
import {
  AwaitingSender,
  type Message,
  type Receipt,
  type Sender,
  Undeliverable,
  Unsent,
  Unsure,
} from '@yaks/host/senders'

/** Why a sender did not take what it was handed, as data. */
export type Refused = {
  name: string
  message: string
  after?: number
  detail?: string
  /** an observer was told of the failure already (@yaks/outside
   * `CallFailed`), so a reporter on the other side adds nothing */
  counted?: true
}

/** What became of a letter handed over: its receipt, or why it was not
 * taken. */
export type Handed = { receipt: Receipt } | { refused: Refused }

/** A sender's rejection as data, for {@link thrown} to throw again. */
export let refusedBy = (error: unknown): Refused => {
  let e = error instanceof Error ? error : new Error(String(error))
  let { retry, detail } = e as Partial<Unsent>
  let told = (x: unknown) => Object(x).counted === true
  return {
    name: e.name,
    message: e.message,
    ...retry ? { after: retry.after } : {},
    ...detail ? { detail } : {},
    ...told(e) || retry && told(e.cause) ? { counted: true } : {},
  }
}

/** The calls a sender answers from another process. */
export type Handing = {
  send: (message: Message) => Promise<Handed>
  once: (message: Message) => Promise<boolean>
}

/** `sender`, for another process to call.
 *
 * ```ts
 * import { handed, handing } from '@yaks/mail/handed'
 * import { stash } from '@yaks/mail'
 * import { equal } from '@yaks/testing'
 *
 * let box = stash()
 * let away = handed(handing(box))
 * let m = { from: 'a@x', to: 'b@y', subject: 'Hi', text: '', html: '' }
 * equal(await away.send(m), { id: 'stash-1' })
 * equal(box.sent.length, 1)
 * ```
 */
export let handing = (sender: Sender): Handing => ({
  send: async (message) => {
    try {
      return { receipt: await sender.send(message) }
    } catch (error) {
      return { refused: refusedBy(error) }
    }
  },
  once: async (message) => !!await sender.once?.(message),
})

/** The error a {@link Refused} was. */
export let thrown = (refused: Refused): Error => {
  let error = made(refused)
  return refused.counted ? Object.assign(error, { counted: true }) : error
}

let made = (
  { name, message, after, detail }: Refused,
): Error =>
  name == 'AwaitingSender'
    ? new AwaitingSender(message, after, detail)
    : name == 'Unsent'
    ? new Unsent(message, after, detail)
    : name == 'Unsure'
    ? new Unsure(message, after)
    : name == 'Undeliverable'
    ? new Undeliverable(message, detail)
    : Object.assign(new Error(message), { name })

/** The sender behind `door`. A call cut off may have sent its letter, so it is
 * {@link Unsure}. */
export let handed = (door: Handing): Sender => ({
  send: async (message) => {
    let answer: Handed
    try {
      answer = await door.send(message)
    } catch (error) {
      throw new Unsure(`the sender did not answer: ${String(error)}`, 1000)
    }
    if ('refused' in answer) throw thrown(answer.refused)
    return answer.receipt
  },
  once: (message) => door.once(message),
})
