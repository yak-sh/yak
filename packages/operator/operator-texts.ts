// The Operator's texts to the person it works for, at the number they agreed
// to: the text_send tool, the sender of what it queues, and each link in a
// text made a sign-in. Texts from a person's own number are
// ./operator-line.ts's; texts that arrive are ./operator-text-arrivals.ts's.
import type { Ledger } from '@yaks/billing/model-spend'
import { charged, unpaid } from '@yaks/billing/text-spend'
import type { Handler } from '@yaks/effects'
import type { Comp } from '@yaks/graph'
import {
  type Texter,
  type TextReceipt,
  Undeliverable,
  Unsent,
} from '@yaks/host/senders'
import { onceLink, relink } from '@yaks/identity/link'
import { drawn, mint } from '@yaks/identity/signin'
import { waitForSender } from '@yaks/mail/delivery'
import { referredBy } from '@yaks/member/referral-link'
import { owed, sending, type Transport } from '@yaks/phone'
import { mobile } from '@yaks/phone/mobile'
import { textStopped } from '@yaks/phone/opt-out'
import type { Directory } from '@yaks/platform/directory-client'
import type { Space } from '@yaks/platform/directory-types'
import { apex, type Host } from '@yaks/platform/host'
import { APPROVE } from '@yaks/platform/routes'
import type { Tool } from '@yaks/session'
import type { Meta } from '@yaks/store/meta'
import { refuse } from '@yaks/tools/arguments'
import { commandRef, refusalWords } from '@yaks/tools/errors'
import { caught } from '@yaks/workerd/defects'
import type { NumbersEnv } from '@yaks/connections/own-numbers'
import type { LineCtx, OperatorLines } from './operator-line.ts'
import { spaceOf } from './operator-root.ts'
import { ended, introduced, SEEN, textOutbox, unread } from './operator-sent.ts'
import type { OperatorStore } from './operator-store.ts'
import { textSigned } from './operator-text-words.ts'
import { wholeLine } from './operator-whole.ts'

/** Who the tool works for, and the directory as they may read it. */
export type TextCtx = {
  person: string
  /** Unverified turns cannot read private correspondence. */
  privateHistory?: boolean
  dir: Pick<Directory, 'known' | 'texting'>
}

/** What a host lends the Operator's texts. */
export type TextsHost<E extends NumbersEnv> = {
  meta: (env: E) => Meta
  ledger: (env: E) => Ledger
  phoneAt: (env: E, chosen?: Transport) => Promise<Texter | undefined>
  phoneOf: (env: E, chosen?: Transport) => Promise<Texter>
  outboundPhone: OperatorLines<E, LineCtx>['outboundPhone']
}

/** The Operator's texts over a host. */
export type OperatorTexts<E extends NumbersEnv, C extends TextCtx> = {
  signingIn: (env: E, number: string, text: string) => Promise<string>
  textSend: (env: E, ctx: C, space: Space, store: OperatorStore) => Tool
  operatorTexts: (
    env: E,
    store: OperatorStore,
    directory: () => Directory,
  ) => Handler
  textPerson: (
    env: E,
    space: Space,
    number: string,
    text: string,
    person: string | undefined,
    store: OperatorStore,
  ) => Promise<TextReceipt>
}

/** The Operator's texts over what a host lends. */
export let texting = <E extends NumbersEnv & Host, C extends TextCtx>(
  host: TextsHost<E>,
): OperatorTexts<E, C> => {
  let signed = (
    env: E,
    number: string,
    text: string,
    coded: (secret: string, at: string) => Promise<string | null>,
  ) => {
    let at = mobile(number), secret = env.SESSION_SECRET
    if (!at || !secret) return Promise.resolve(text)
    let code: Promise<string | null> | undefined
    return relink(text, env, async (back) => {
      // A link to approve an act is its own credential, worth that act alone.
      // Public referral links stay usable when the recipient forwards them.
      let url = new URL(back)
      if (
        url.pathname == APPROVE || url.hostname == apex(env) && referredBy(url)
      ) return null
      let once = await (code ??= coded(secret, at))
      return once &&
        onceLink(secret, { email: at, code: once, back }, apex(env))
    })
  }

  /**
   * The Operator's words to the person wearing `number`, each link to our zone
   * in them said as a one-click sign-in landing where it pointed
   * (@yaks/identity/link `Once`), so someone who has only ever texted opens their
   * Operator page, or an app it built, already signed in. The links share one
   * code, minted for the number as a code the sign-in card texts would be
   * (signin.ts `mint`): single use, ten minutes long, and signing in no one but
   * whoever wears the number. Past the number's codes for the hour the words go
   * as written, and the page asks for a code as it would anyway.
   */
  let signingIn = (env: E, number: string, text: string) =>
    signed(env, number, text, (secret, at) => mint(host.meta(env), secret, at))

  /** `text` as long as `signingIn` will send it, asking for no code: each link
   * sealed over one that is never kept. */
  let unminted = (env: E, number: string, text: string) =>
    signed(env, number, text, () => Promise.resolve(drawn().code))

  /**
   * The Operator's `text_send`: a text to the person it works for, at the
   * number they agreed to on the Operator page, signed with its name. Their
   * reply comes back to the Operator of the space they agreed on.
   */
  let textSend = (
    env: E,
    ctx: C,
    space: Space,
    store: OperatorStore,
  ): Tool => ({
    name: 'text_send',
    title: 'Send a text',
    step: {
      doing: 'Texting %{person}…',
      done: 'Queued text for %{person}',
      icon: 'send',
    },
    description:
      'Send a text message to the person you are working for, at the mobile number they agreed to be texted at. Use it when they asked to be texted; to tell them something away from the page, use notification_send, which reaches them the way they chose. Keep it short; your first text to them is signed with your name, and later ones go unsigned, so never sign it yourself. Their reply reaches you as a new request. If they give a new mobile number, use contact_add first to show the inline consent form. Refused until they agree. A queued text is saved. Only a delivery receipt means it went out. Use text_status to check or unsend.',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'What to say.' },
        seen: SEEN,
      },
      required: ['text'],
    },
    recover: (_, context) =>
      textOutbox(store.g, ctx.person, 'text_send', context).recover(),
    run: async (args, context) => {
      let outbox = textOutbox(store.g, ctx.person, 'text_send', context)
      let saved = await outbox.recover()
      if (saved) return saved
      let text = String(args.text ?? '').trim()
      if (!text) throw refuse('arguments', 'Say what to text.')
      let texting = await ctx.dir.texting(ctx.person)
      if (!texting) {
        throw refuse(
          'missing',
          refusalWords(
            'This person has not agreed to texts. Use ',
            commandRef('contact_add'),
            ' with the mobile number they gave to show the inline consent form.',
          ),
        )
      }
      let me = await ctx.dir.known(ctx.person)
      let held = await unread(
        store,
        [texting.number, me?.email ?? ''],
        args.seen,
        `to ${texting.number}\n\n${text}`,
        ctx.privateHistory === false ? undefined : ctx.person,
      )
      if (held) return held
      let body = ended(
        text,
        !await introduced(store.g, texting.number) && textSigned(space),
      )
      let phone = await host.phoneAt(env, space.sender)
      return await outbox.queue(
        body,
        texting.number,
        undefined,
        phone?.cuts?.({
          to: texting.number,
          text: await unminted(env, texting.number, body),
        }),
      )
    },
  })

  /** The Operator's text queue uses the directory's current consent. A change
   * of number never redirects a queued text to a new recipient. */
  let operatorTexts =
    (env: E, store: OperatorStore, directory: () => Directory): Handler =>
    async (event, tx, write, attempt) => {
      let [row] = await tx.get([event.entity.eid])
      let ask = row?.deliver as Comp | undefined
      if (
        !ask || (!owed(row) && !(ask.unsure && !row.bounced && !row.delivered))
      ) return
      let dir = directory()
      let eid = await spaceOf(store)
      let space = eid && await dir.at(eid)
      if (!space) throw new Error('Operator text has no space')
      let own = (row.text as Comp).for
      let provider = own
        ? await host.outboundPhone(
          env,
          store,
          space,
          dir,
          row,
        )
        : await host.phoneAt(env, space.sender)
      let reason = provider?.waiting?.()
      if (!provider || reason) {
        let waiting = reason || 'Waiting for a configured phone'
        if (ask.unsure && attempt?.defer) {
          return await attempt.defer(60_000, waiting)
        }
        return await waitForSender(write, row, waiting, attempt)
      }
      let more = wholeLine(env, space, event.entity.eid)
      if (own) {
        let { from, to } = row.text as { from: string; to: string }
        return await sending({
          agreed: async () =>
            await textStopped(store.g, { from: to, to: from }) ? undefined : to,
          sender: {
            ...provider,
            send: (message) => provider.send({ ...message, more }),
          },
        })(event, tx, write, attempt)
      }
      let phone = charged(host.ledger(env), space, provider, String(ask.to))
      return await sending({
        agreed: async (person) => (await dir.texting(person))?.number,
        sender: {
          ...phone,
          send: async (message) => {
            // A sign-in link is short lived and private to the phone. Keep
            // only the original URL in the queued message and its history.
            let text = await signingIn(env, message.to, message.text).catch(
              (error) => {
                caught(error, { request: 'prepare text sign-in link' })
                throw new Unsent('Waiting for sign-in links')
              },
            )
            return phone.send({ ...message, text, more }).catch((error) => {
              throw unpaid(error) ? new Undeliverable(error.message) : error
            })
          },
        },
      })(event, tx, write, attempt)
    }

  /** A text from `space`'s Operator to `person` at `number`, a number they
   * agreed to: signed with its name when it is the first text there, its links
   * signing them in, paid from the space's budget, and kept in its store as a `text`, so the next message to
   * them is written knowing it (@yaks/mail/sent). */
  let textPerson = async (
    env: E,
    space: Space,
    number: string,
    text: string,
    person: string | undefined,
    store: OperatorStore,
  ) => {
    let phone = charged(
      host.ledger(env),
      space,
      await host.phoneOf(env, space.sender),
      person,
    )
    let eid = crypto.randomUUID()
    let receipt = await phone.send({
      to: number,
      more: wholeLine(env, space, eid),
      text: ended(
        await signingIn(env, number, text),
        !await introduced(store.g, number) && textSigned(space),
      ),
    })
    let at = new Date().toISOString()
    await store.g.apply([{
      entity: { eid },
      doc: { body: text },
      delivered: { at },
      text: {
        to: number,
        at,
        ...receipt.from ? { from: receipt.from } : {},
        ...receipt.via ? { via: receipt.via } : {},
        ...receipt.id ? { message_id: receipt.id } : {},
        ...receipt.sent != null ? { cut: true } : {},
      },
    }], { trusted: true })
    return receipt
  }

  return { signingIn, textSend, operatorTexts, textPerson }
}
