/**
 * The address a store's letters leave from: a graph plugin that stamps `from`
 * on each letter a batch asks to send.
 *
 * An address is a claim about who wrote, signed for by the host's domain, and
 * a property a client may write is a property a client may forge. So `from` is
 * the host's word: a letter keeps the one it names only when the store holds
 * that address and the host can send from it. A reply leaves from the address
 * the letter it answers was written to, and any other letter from the store's
 * own.
 *
 * @module
 */
import type { Bundle, Comp, Tx } from '@yaks/graph'
import { hook, type HookContext, type Plugin } from '@yaks/graph/plugin'
import { DELIVER, MAIL } from './comp.ts'

/** Which addresses a store may write from, as its host knows them. */
export type Desk = {
  /** a connected account the store's letters leave through instead */
  account: () => Promise<{ address: string; connection: string } | undefined>
  /** the store's address at a mail domain of its own, where it has one */
  preferred: () => Promise<string | undefined>
  /** whether a letter to `address` lands in this store */
  holds: (address: string) => Promise<boolean>
  /** whether a letter can leave from `address` now */
  sends: (address: string) => Promise<boolean>
}

/** What {@link posting} asks its host. */
export type Posting = {
  /** the store's own address, or empty where it has none yet */
  own: () => string
  /** where the store's addresses are looked up, or none where they cannot be,
   * and its letters leave from `own` */
  desk: () => Desk | undefined
  /** whether the batch being applied is the host's own, whose letters are left
   * as written unless they ask to leave */
  trusted: () => boolean
}

let mailOf = (b: Bundle) => b[MAIL] as Comp | null | undefined
let sending = (b: Bundle) => !!(b[DELIVER] as Comp | undefined)?.to
let refOf = (v: unknown): string | null =>
  typeof v == 'string' ? v : (v as { eid?: string } | null)?.eid ?? null

/**
 * The plugin that stamps `from`. A letter the host writes is left alone unless
 * it asks to leave: an arrival keeps its sender's own. A batch applied with
 * `stamp: false` (a store merge, a row back from the trash) carries letters
 * stamped when they were first written, and they keep that sender and
 * connection. Who may ask for a letter to leave is the host's to decide, not
 * this plugin's.
 */
export let posting = ({ own, desk, trusted }: Posting): Plugin => {
  let letter = (b: Bundle): Bundle => {
    let mail = mailOf(b)
    if (
      mail === null || (!mail && (!sending(b) || b.text || b.chat_message))
    ) return b
    let { connection: _, from, ...given } = mail ?? {}
    // A letter leaving keeps the address it asks for until `replying` has read
    // whether it may.
    let asked = sending(b) && typeof from == 'string' ? from : own()
    return { ...b, [MAIL]: { ...given, from: asked } }
  }
  let replying = async (
    bundles: Bundle[],
    tx: Tx,
    _err?: unknown,
    context?: HookContext,
  ): Promise<Bundle[]> => {
    if (context?.stamp === false) return bundles
    let mine = own()
    let letters = bundles.filter((b) =>
      mailOf(b)?.from == mine || sending(b) && mailOf(b)
    )
    if (!letters.length) return bundles
    let ours = new Set(letters)
    let stamped = (b: Bundle, from: string, connection?: string): Bundle => ({
      ...b,
      [MAIL]: { ...mailOf(b), from, ...(connection ? { connection } : {}) },
    })
    let at = mine ? desk() : undefined
    if (!at) return bundles.map((b) => ours.has(b) ? stamped(b, mine) : b)
    let leaving = letters.filter(sending)
    let account = leaving.length ? await at.account() : undefined
    let drafted = letters.filter((b) => !mailOf(b)?.reply_to)
    let kept = new Map(
      (drafted.length
        ? await tx.get(drafted.map((b) => b.entity.eid), [MAIL])
        : []).map((r) => [r.entity.eid, mailOf(r)?.reply_to]),
    )
    let answers = (b: Bundle) =>
      refOf(mailOf(b)?.reply_to ?? kept.get(b.entity.eid))
    let asked = [...new Set(letters.map(answers).filter((e) => e != null))]
    let preferred = !account && leaving.length
      ? await at.preferred()
      : undefined
    let chosen = new Map<Bundle, string>()
    for (let b of account ? [] : leaving) {
      let from = mailOf(b)?.from
      if (
        typeof from == 'string' && from != mine && await at.holds(from) &&
        await at.sends(from)
      ) chosen.set(b, from)
    }
    let from = new Map<string, string>()
    for (
      let row of asked.length ? await tx.get(asked, [MAIL, DELIVER]) : []
    ) {
      let { to, message_id, connection } = mailOf(row) ?? {}
      if (!message_id || row[DELIVER] || typeof to != 'string') continue
      if (account && connection == account.connection) continue
      if (await at.holds(to)) from.set(row.entity.eid, to)
    }
    return bundles.map((b) => {
      if (!ours.has(b)) return b
      let reply = answers(b) ?? ''
      if (account && sending(b) && !from.has(reply)) {
        return stamped(b, account.address, account.connection)
      }
      return stamped(b, chosen.get(b) ?? from.get(reply) ?? preferred ?? mine)
    })
  }
  return {
    name: '@yaks/mail/posting',
    // Reading who holds an address leaves nothing behind, so a check that
    // only admits a batch may run it.
    admission: () => true,
    hooks: {
      normalize: (bundles, _tx, _err, context) =>
        context?.stamp === false
          ? bundles
          : bundles.map((b) => trusted() && !b[DELIVER] ? b : letter(b)),
      prepare: hook([MAIL, DELIVER], replying),
    },
  }
}
