import { derivedEid, mint } from '@yaks/graph'
import type { Receipt, Text } from '@yaks/phone'
import { KERNEL, type Meta } from '@yaks/store/meta'
import { caught } from '@yaks/workerd/defects'

/** A platform text's safe history copy. The sender alone sees the actual code
 * or action link. */
export type TextCopy = 'sign-in code' | 'contact code' | 'address removal'

let copy: Record<TextCopy, string> = {
  'sign-in code': 'yaks.app sent a sign-in code. The code is omitted.',
  'contact code':
    'yaks.app sent a code to verify this mobile number. The code is omitted.',
  'address removal':
    'yaks.app sent an account address removal notice. The restore link is omitted.',
}

/** Send first, then record the carrier's acceptance. A failed history write
 * must not turn a text that went out into one the caller thinks failed, or
 * prompt a second delivery. No delivery effect is owed by this row. */
export let sendPlatformText = async (
  store: Pick<Meta, 'apply'>,
  send: (text: Text) => Promise<Receipt>,
  asked: Text,
  redact?: TextCopy,
  now: () => number = Date.now,
): Promise<Receipt> => {
  let { to, from, text, agent } = asked
  let receipt = await send(asked)
  let at = new Date(now()).toISOString()
  let eid = receipt.id
    ? derivedEid(`platform-text|${receipt.via ?? ''}|${to}|${receipt.id}`)
    : mint()
  try {
    await store.apply([{
      entity: { eid },
      text: {
        to,
        at,
        ...receipt.from || from ? { from: receipt.from ?? from } : {},
        ...receipt.id ? { message_id: receipt.id } : {},
        ...receipt.via ? { via: receipt.via } : {},
        ...agent ? { rcs: true } : {},
        ...receipt.sent != null ? { cut: true } : {},
      },
      doc: { body: redact ? copy[redact] : receipt.sent ?? text },
      delivered: { at },
    }], KERNEL)
  } catch (error) {
    caught(error, { request: 'record a platform text' })
  }
  return receipt
}
