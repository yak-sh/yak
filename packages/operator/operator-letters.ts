/**
 * Where a letter that arrived goes: to the app its address names, to the
 * space's Operator, or to a new person's.
 *
 * `<space>.<app>@` is that app's, and so is every address at a hostname aimed
 * at one app. A letter to the space itself is its Operator's when a member
 * wrote it or when it answers a letter the Operator sent; anyone else's is
 * filed in the home app and answered by the space's guest helper. In a space
 * with no home app, one the helper does not answer is kept in the Operator's
 * store. The sign-up address signs its writer up.
 *
 * Only a letter its From domain vouches for (`vouched`, the receiving server's
 * DMARC verdict) signs anybody up, asks an Operator as a member, or is
 * answered by the guest helper.
 *
 * @module
 */
import type { Bundle } from '@yaks/graph'
import { mint } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import type { Incoming, MailSource } from '@yaks/host/senders'
import { inbound, messageId } from '@yaks/mail'
import {
  type Deposit,
  machine,
  Refused,
  spoken,
  threadOf,
  words,
  writerOf,
} from '@yaks/mail/arrivals'
import { type Box, mailedTo, type Reads } from '@yaks/mail/mailboxes'
import { writes } from '@yaks/member'
import type { App, Happened, Role, Space } from '@yaks/platform/directory-types'
import {
  type Host as Site,
  mailNaming,
  signupAddress,
  url,
} from '@yaks/platform/host'
import { line } from '@yaks/query'
import type { Meta } from '@yaks/store/meta'
import type { KernelAsk } from './operator-seat.ts'

/** The eid of a message given a space's Operator: one for each message, so a
 * retry gives it once. */
export let requestId = (space: string, message: string): string =>
  message ? derivedEid(`operator-email|${space}|${message}`) : mint()

/** What a host lends the letters that arrive. */
export type LettersHost = {
  site: Site
  /** the directory a mailbox is found in */
  mailboxes: Reads<Space, App> & {
    home: (space: Space) => Promise<App | null>
    owners: (space: Space) => Promise<string[]>
  }
  /** who may do what, as it stands now and never a kept copy */
  seats: {
    personAt: (address: string) => Promise<string | null>
    role: (space: Space, person: string) => Promise<Role | null>
  }
  meta: Meta
  /** the word to a space's Operator */
  ask: (space: string) => Promise<KernelAsk>
  /** keep a letter's original, privately */
  keep: (mail: Incoming) => Promise<unknown>
  /** keep an attachment beside the Operator's conversation */
  keepFile: (space: Space, file: MailSource) => Promise<unknown>
  /** file a letter in an app */
  deposited: (
    at: { space: Space; app: App },
    mail: Incoming,
    options: Deposit,
  ) => Promise<string>
  /** sign the writer up, or find the space they have */
  joined: (
    address: string,
    name: string | undefined,
    said: string,
    source: () => Promise<string | undefined>,
  ) => Promise<{ person: string; space: Space; signup: boolean }>
  /** tell somebody through a space's Operator */
  told: (space: string, telling: Happened) => Promise<unknown>
  /** count a letter the Operator took, and the space's use of mail */
  counted: (space: Space) => Promise<unknown>
  /** the person was on email just now */
  present: (person: string) => Promise<unknown>
  caught: (error: unknown, about: Record<string, string>) => void
}

/** The letters that arrive at a host. */
export type OperatorLetters = {
  /** Take one letter in, answering the entity it landed as. {@link Refused}
   * means the address is nobody's here and the sender should be told;
   * anything else thrown is the host's, and the provider tries again. */
  arrived: (mail: Incoming) => Promise<string>
  /** Bring a letter already filed and counted from the space's own mailbox to
   * the Operator, where it answers one of its letters: an outsider's words,
   * since such a mailbox carries no verdict on who wrote. */
  mailboxReply: (space: Space, mail: Incoming) => Promise<void>
}

/** Take letters in over what a host lends. */
export let operatorLetters = (host: LettersHost): OperatorLetters => {
  let { site, seats, meta } = host
  let personOf = async (address: string) =>
    (await import('@yaks/identity/signin')).personOf(meta, address)

  // A letter for the Operator, its attachments kept, handed to the space's
  // Operator at `path`.
  let asked = async (
    mail: Incoming,
    space: Space,
    path: string,
    who: Record<string, string>,
    arrival: {
      verified?: boolean
      reply?: string
      heard?: boolean
      count?: boolean
    },
    extra: {
      address?: string
      thread?: string[]
      signup?: boolean
      channel?: string
      /** keep all it says, the letter it quotes included */
      whole?: boolean
      spaceLetter?: boolean
    } = {},
  ): Promise<string> => {
    let files = []
    for (let one of mail.attachments) {
      files.push(await host.keepFile(space, one))
    }
    let id = requestId(space.eid, messageId(mail))
    // `verified` in this store says the From address was vouched for, which
    // DKIM alone (`mail.verified`) does not.
    let signed = arrival.verified ?? mail.vouched
    let said = extra.whole ? words(mail) : spoken(mail)
    // Kept in one case, so what matches the address finds every letter to it.
    let to = mail.to.trim().toLowerCase()
    let received: Bundle = inbound({ ...mail, to }, {
      eid: id,
      text: said,
      ...arrival.reply ? { reply: arrival.reply } : {},
      ...signed == null ? {} : { verified: signed },
    })[0]
    let response = await (await host.ask(space.eid))(path, {
      say: said,
      request: {
        channel: extra.channel ?? 'email',
        address: extra.address ?? writerOf(mail),
        reply_to: messageId(mail),
        files,
        ...extra.signup ? { signup: true } : {},
      },
      options: {
        id,
        mail: received.mail,
        ...extra.spaceLetter ? { spaceLetter: true } : {},
        title: mail.headers.get('subject') ?? '',
        ...arrival.heard ? { heard: true } : {},
      },
      in_reply_to: mail.headers.get('in-reply-to') ?? undefined,
      ...extra.thread ? { thread: extra.thread } : {},
    }, who)
    if (!response.ok) {
      throw new Error('Operator email intake failed: ' + await response.text())
    }
    if (response.status == 202 && arrival.count !== false) {
      await host.counted(space)
    }
    let person = who['x-yak-person']
    if (person && signed !== false) {
      await host.present(person).catch((error) =>
        host.caught(error, { request: 'email whereabouts' })
      )
    }
    return id
  }

  // Only a vouched reply from the recipient of this sign-in letter can carry
  // its source. The Message-ID keeps replies valid after the code expires.
  let signupSource = async (mail: Incoming) => {
    let [id] = threadOf(mail)
    if (!id) return
    try {
      let [letter] = await meta.query(
        line`.mail.message_id=${id}&.mail.to=${
          writerOf(mail)
        }&.delivered&.signup_source`,
      ) as { signup_source?: { source: string } }[]
      return letter?.signup_source?.source
    } catch (error) {
      host.caught(error, { request: 'signup reply source' })
    }
  }

  // The whole of signing up, with no form, link or password: the writer is a
  // person with their own space, and the letter is their first words to its
  // Operator, which answers in the letter's thread. Someone who already has a
  // space is writing to its Operator. A reply to the Operator's sign-in
  // letter lands here too.
  let signingUp = async (mail: Incoming): Promise<string | null> => {
    if (mail.to.trim().toLowerCase() != signupAddress(site)) return null
    let from = writerOf(mail)
    // An auto-reply header alone does not refuse a sign-up, so this asks only
    // the address, as `machine` does first.
    let { automated } = await import('@yaks/mail/answers')
    if (automated(from) || !mail.vouched) {
      throw new Refused(
        `yaks.app could not confirm that ${from} sent this letter, so it signed nobody up. Sign up at ${
          url(site, '/login')
        } instead.`,
      )
    }
    let { person, space, signup } = await host.joined(
      from,
      mail.name?.trim(),
      `${mail.headers.get('subject') ?? ''}\n${spoken(mail)}`,
      () => signupSource(mail),
    )
    return await asked(
      mail,
      space,
      '/operator/receive',
      { 'x-yak-person': person },
      { verified: true },
      { signup },
    )
  }

  // A reply to a letter the Operator wrote for a person, authenticated as the
  // address it went to, comes to the writer's own conversation with only
  // their permissions, and the person it was written for is told. A machine's
  // reply is only told: answering it could answer forever.
  //
  // One nothing authenticated (`unproven`) is heard as an outsider's, so the
  // turn it starts holds nobody's authority, and is only told where the
  // address is a member's, whose conversation unproven words never run.
  let replied = async (
    mail: Incoming,
    space: Space,
    unproven = false,
    count = true,
    spaceLetter = false,
  ): Promise<string | null> => {
    let thread = threadOf(mail), from = writerOf(mail)
    if (!thread.length) return null
    let found = await (await host.ask(space.eid))('/operator/letter', {
      thread,
    })
    if (found.status == 404) return null
    if (!found.ok) {
      throw new Error('Operator letter lookup failed: ' + await found.text())
    }
    let { letter, to } = await found.json() as { letter: string; to?: string }
    if (
      (!mail.vouched && !unproven) || !to || from != to.trim().toLowerCase()
    ) {
      throw new Refused(
        'The operator needs an authenticated reply from the address its letter was sent to.',
      )
    }
    let seated = async () => {
      let person = await seats.personAt(from)
      return !!person && !!await seats.role(space, person)
    }
    let told = machine(mail) || unproven && await seated()
    return await asked(
      mail,
      space,
      '/operator/replied',
      told ? {} : { 'x-yak-person': await personOf(from) },
      { reply: letter, heard: unproven, count },
      { address: from, thread, spaceLetter },
    )
  }

  // A letter to the space itself, from a member or answering the Operator.
  let operatorMail = async (
    mail: Incoming,
    { space, app }: Box<Space, App>,
    count = true,
  ): Promise<string | null> => {
    if (app) return null
    let person = await seats.personAt(writerOf(mail))
    if (!person || !writes(await seats.role(space, person))) {
      return await replied(mail, space, false, count, true)
    }
    if (!mail.vouched) {
      throw new Refused(
        'The operator needs an authenticated email from your member address. Sign in and use Operator chat, or resend with DMARC authentication.',
      )
    }
    return await asked(
      mail,
      space,
      '/operator/receive',
      {
        'x-yak-kernel': '1',
        'x-yak-person': person,
      },
      { verified: true, count },
      { spaceLetter: true },
    )
  }

  // A letter to the space from someone who does not write in it, answering
  // nothing: answered by the guest helper in the writer's own conversation,
  // with only their permissions (./operator-telling.ts `outside`), on the
  // `letter` channel a reply to the Operator's letter comes on. `count` is
  // false for a letter already counted where it was filed.
  let guestMail = async (
    mail: Incoming,
    space: Space,
    count = true,
  ): Promise<string | null> => {
    if (!mail.vouched || machine(mail)) return null
    return await asked(
      mail,
      space,
      '/operator/guest',
      { 'x-yak-person': await personOf(writerOf(mail)) },
      { verified: true, count },
      { channel: 'letter', spaceLetter: true },
    )
  }

  return {
    arrived: async (mail) => {
      await host.keep(mail)
      let signup = await signingUp(mail)
      if (signup) return signup
      let dir = host.mailboxes
      let box = await mailedTo(mail.to, dir, mailNaming(site))
      if (!box) throw new Refused(`no mailbox for ${mail.to}`)
      let { space } = box
      let shared = box.custom && !box.app
      if (!box.app && !shared) {
        let requested = await operatorMail(mail, box)
        if (requested) return requested
      }
      let app = box.app ?? await dir.home(space)
      if (!app) {
        let requested = (shared && await operatorMail(mail, box)) ||
          await guestMail(mail, space)
        return requested ||
          await asked(mail, space, '/operator/mailed', {}, {}, {
            whole: true,
            spaceLetter: true,
          })
      }
      let id = await host.deposited({ space, app }, mail, { kept: true })
      if (box.app) return id
      let requested = shared
        ? await operatorMail(mail, box, false).catch((why) => {
          if (why instanceof Refused) return null
          throw why
        })
        : null
      requested ??= await guestMail(mail, space, false)
      let [owner] = shared && !requested ? await dir.owners(space) : []
      if (owner) {
        await host.told(space.eid, {
          id,
          to: owner,
          subject: 'New inbox email',
          words: `Mail to ${mail.to} is in the ${app.slug} inbox.`,
          about: id,
        })
      }
      return id
    },
    mailboxReply: async (space, mail) => {
      try {
        await replied(mail, space, true, false)
      } catch (error) {
        if (!(error instanceof Refused)) throw error
      }
    },
  }
}

/** The letter that carries `eid` (an answer, a notification) by email: one
 * each, so writing it again writes the same letter. */
export let letterFor = (eid: string): string =>
  derivedEid('operator-letter|' + eid)
