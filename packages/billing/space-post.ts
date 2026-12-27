// Which mailbox a space's letter leaves from, and the space it is counted
// against: an app's letters, and those its Operator sends.
import type { GmailMailbox } from '@yaks/connections/gmail-mailbox'
import { type Sender, Undeliverable } from '@yaks/mail'
import { heldBy, mailedTo } from '@yaks/mail/mailboxes'
import type { Directory } from '@yaks/platform/directory-client'
import type { Space } from '@yaks/platform/directory-types'
import { type Host, mailNaming } from '@yaks/platform/host'

/** What a host lends the letters its spaces send. */
export type PostHost = {
  env: Host
  directory: () => Directory
  /** the Gmail mailbox a space sends from, where it has one */
  mailbox: (space: string) => Promise<GmailMailbox | undefined>
  mailboxSender: (box: GmailMailbox) => Sender
  /** whether an address is on a domain of the space's own */
  custom: (address: string) => boolean
  /** the platform's own sender, for a space's Operator */
  outgoing: (space: string) => Sender
  /** a sender counted against a space */
  charging: (space: Space, sender: Sender) => Sender
}

/**
 * A letter counted against the space whose mailbox an app store sends from
 * (./metered.ts `charging`).
 *
 * A store with no namespace bound and one that cannot name its own mailbox
 * both send uncounted — the stand-in in a test, an object that has not learned
 * its address yet — the way an unset analytics token meters nothing.
 */
export let metering = (
  lent: () => PostHost | undefined,
  from: () => string | null,
  sender: Sender,
  app?: () => { app: string | null; space: string | null },
): Sender => ({
  send: async (m) => {
    let host = lent()
    if (!host) return await sender.send(m)
    let dir = host.directory()
    if (m.connection) {
      let at = app?.()
      let box = at?.space && await host.mailbox(at.space)
      if (!box || box.app != at?.app) {
        throw new Undeliverable(
          'This app no longer uses the space’s Gmail mailbox.',
        )
      }
      let space = await dir.at(box.space)
      if (!space || space.trashed) {
        throw new Undeliverable('This space no longer has a mailbox.')
      }
      // Queued app letters may still carry an older sender address.
      return await host.charging(space, host.mailboxSender(box)).send({
        ...m,
        from: box.address,
      })
    }
    let box = await mailedTo(from() ?? '', dir, mailNaming(host.env))
    let own = app?.().app
    if (
      own && host.custom(m.from) &&
      !await heldBy(m.from, own, dir, mailNaming(host.env))
    ) {
      throw new Undeliverable(`${m.from} is not this app's address`)
    }
    if (!box) return await sender.send(m)
    return await host.charging(box.space, sender).send(m)
  },
})

/**
 * The sender a space's Operator store lends @yaks/mail as `operator`
 * (operator-store.ts): a letter leaves from its space's own address, counted
 * against that space (./metered.ts `charging`), and its provider's notices about it
 * come back to that space's Operator (@yaks/mail/noticed). A letter from any
 * other address is not the Operator's to send, and bounces. A letter
 * yaks.app owes the person (`owed`, the letter's `operator_letter.platform`:
 * an invitation, a contact code) is sent in the Operator's name and never
 * counted, as the platform's own letters never are.
 */
export let operatorPost = (
  host: PostHost,
  owed: (letter: string) => Promise<boolean> = () => Promise.resolve(false),
  spaceOf?: () => string | undefined | Promise<string | undefined>,
): Sender => ({
  send: async (m) => {
    if (m.connection) {
      let spaceId = await spaceOf?.()
      if (!spaceId) {
        throw new Undeliverable('This Operator has no Gmail mailbox.')
      }
      let box = await host.mailbox(spaceId)
      let space = box && await host.directory().at(spaceId)
      if (!box || !space || space.trashed) {
        throw new Undeliverable('This space no longer uses a Gmail mailbox.')
      }
      return await host.charging(space, host.mailboxSender(box)).send(m)
    }
    let box = await mailedTo(m.from, host.directory(), mailNaming(host.env))
    let custom = host.custom(m.from)
    if (
      !box || box.app || custom && spaceOf && await spaceOf() != box.space.eid
    ) {
      throw new Undeliverable(`${m.from} is not a space’s own address`)
    }
    let { space } = box
    let sender = host.outgoing(space.eid)
    if (m.id && await owed(m.id)) return await sender.send(m)
    return await host.charging(space, sender).send(m)
  },
})
