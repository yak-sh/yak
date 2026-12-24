// A texter in another process, as @yaks/mail/handed is a sender in one: the
// process that holds the provider's key serves `handing(texter)`, and the one
// that runs `text_post` sends through `handed(door)`.
import { type Refused, refusedBy, thrown } from '@yaks/mail/handed'
import { type Text, type TextReceipt, Unsure } from '@yaks/host/senders'
import { Blocked, Denied } from './text.ts'

/** What a texter answered, or why it refused. */
export type Handed<T> = { answer: T } | { refused: Refused }

/** The calls a texter answers from another process. */
export type Handing = {
  send: (text: Text) => Promise<Handed<TextReceipt>>
  went: (text: Text, since: string) => Promise<Handed<TextReceipt | null>>
}

type Texts = {
  send: (text: Text) => Promise<TextReceipt>
  went?: (text: Text, since: string) => Promise<TextReceipt | null>
}

let told = async <T>(run: () => Promise<T>): Promise<Handed<T>> => {
  try {
    return { answer: await run() }
  } catch (error) {
    return { refused: refusedBy(error) }
  }
}

let heard = <T>(said: Handed<T>): T => {
  if ('answer' in said) return said.answer
  let { name, message } = said.refused
  throw name == 'Blocked'
    ? new Blocked(message)
    : name == 'Denied'
    ? new Denied(message)
    : thrown(said.refused)
}

/** `texter`, for another process to call. */
export let handing = (texter: Texts): Handing => ({
  send: (text) => told(() => texter.send(text)),
  went: (text, since) =>
    told(async () => await texter.went?.(text, since) ?? null),
})

/** The texter behind `door`. A call cut off may have sent its text, so it is
 * {@link Unsure}, and `went` asks the provider later.
 *
 * ```ts
 * import { handed, handing } from '@yaks/phone/handed'
 * import { stash } from '@yaks/phone'
 * import { equal } from '@yaks/testing'
 *
 * let box = stash()
 * let away = handed(handing(box))
 * equal((await away.send({ to: '+12695550142', text: 'Hi' })).id, 'stash-1')
 * equal(box.sent.length, 1)
 * ```
 */
export let handed = (door: Handing): Required<Texts> => ({
  send: async (text) => {
    let said: Handed<TextReceipt>
    try {
      said = await door.send(text)
    } catch (error) {
      throw new Unsure(`the texter did not answer: ${String(error)}`)
    }
    return heard(said)
  },
  went: async (text, since) => heard(await door.went(text, since)),
})
