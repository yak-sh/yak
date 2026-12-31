// Gmail uses the ordinary mail_post queue even when there is no space
// mailbox. Keep the intended account on each letter, never a bearer token.
import { call, type Ctx } from './mod.ts'
import { type Bundle, type Comp, mint } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { identityEid } from '@yaks/graph/identity'
import {
  AwaitingSender,
  type Sender,
  Undeliverable,
  Unsent,
} from '@yaks/host/senders'
import { deliveryProgress, withdraw } from '@yaks/mail/delivery'
import { GMAIL, gmailSend } from '@yaks/mail/gmail'
import { review, SEEN, seen, sentTo, type Source } from '@yaks/mail/sent'
import { line, sub } from '@yaks/query'
import type { Tool } from '@yaks/session'
import { EID } from '@yaks/tools/arguments'
import { CallError } from '@yaks/tools/errors'

/** The sender lent to mail_post for letters addressed through Gmail. */
export let gmailPost = (ctx: Ctx): Sender => ({
  send: async (mail) => {
    if (!mail.connection) throw new Undeliverable('No Gmail connection.')
    let handed = false
    try {
      return await gmailSend(
        (request) =>
          call(ctx, mail.connection!, request, (row) => {
            let c = row.connection as Comp
            if (c.integration != GMAIL || c.account != mail.from) {
              throw new Undeliverable('The connected Gmail account changed.')
            }
            handed = true
          }),
        mail,
      )
    } catch (error) {
      // A lost response after dispatch can mean a sent message. Only a
      // known refusal or a failure before dispatch is safe to retry.
      if (handed || error instanceof Undeliverable) throw error
      if (error instanceof CallError && error.code == 'missing') {
        throw new AwaitingSender('Reconnect Gmail to send.')
      }
      if (!(error instanceof CallError)) ctx.report?.(error)
      throw new Unsent('Waiting for the Gmail connection.', 60_000)
    }
  },
})

type Letter = { to: string[]; cc: string[]; subject: string; text: string }

type Receipt = ReturnType<typeof deliveryProgress> & {
  letter: string
  from: string
  to: string[]
  id?: string
  draft?: { subject: string; text: string; cc: string[] }
}

type Scope = {
  writer: string | null
  space: string
  app?: string
  only?: string
}

type Outbox = {
  send: (letter: Letter, source?: string) => Promise<Receipt>
  status: (id: string, unsend?: boolean) => Promise<Receipt>
  recover: (source: string) => Promise<Receipt | undefined>
  /** the letters this writer sent any of `addresses` from this space */
  earlier: (addresses: string[]) => Source
}

/** One conversation's view of an authorized connection. A replay of the
 * same tool invocation reads its old receipt, even after withdrawal. */
let gmailOutbox = (
  ctx: Ctx,
  { writer, space, app, only }: Scope,
  connection?: Bundle,
): Outbox => {
  let from = String((connection?.connection as Comp | undefined)?.account ?? '')
  let via = connection?.entity.eid
  let idFor = (source: string) => identityEid('gmail_send', [source])
  let read = async (id: string) => {
    if (!writer) return
    let caller = app ? line`.gmail_outbox.app=${app}` : line`!gmail_outbox.app`
    let route = only ? line`.mail.connection=${only}` : line`.mail.connection`
    let [row] = await ctx.graph.read(
      line`.entity.eid=${id} .gmail_outbox.space=${space} .gmail_outbox.writer=${writer} ${
        sub(caller)
      } ${sub(route)} .deliver *`,
    )
    return row
  }
  let receipt = (row: Bundle): Receipt => {
    let mail = row.mail as Comp
    let doc = row.doc as Comp
    return {
      letter: row.entity.eid,
      from: String(mail.from),
      to: String(mail.to).split(', '),
      ...row.delivered ? { id: String(mail.message_id) } : {},
      ...deliveryProgress(row, 'Gmail'),
      ...(row.deliver as Comp).withdrawn
        ? {
          draft: {
            subject: String(doc.title ?? ''),
            text: String(doc.body ?? ''),
            cc: mail.cc ? String(mail.cc).split(', ') : [],
          },
        }
        : {},
    }
  }
  let status = async (id: string, unsend = false): Promise<Receipt> => {
    let row = EID.test(id) && await read(id)
    if (!row) {
      throw new CallError('missing', 'No such email in this Gmail outbox.')
    }
    let patch = unsend && withdraw(row)
    if (patch) {
      try {
        await ctx.graph.apply([patch])
        return receipt({ ...row, deliver: patch.deliver })
      } catch (error) {
        if (!(error instanceof Stale && error.eid == id)) throw error
        return status(id)
      }
    }
    return receipt(row)
  }
  // A letter keeps its recipients as one line, so each is looked for within.
  let earlier = (addresses: string[]): Source => ({
    read: () => [],
    messages: async () => {
      if (!writer) return []
      let rows = await Promise.all(
        addresses.map((a) =>
          ctx.graph.read(
            line`.gmail_outbox.space=${space} .gmail_outbox.writer=${writer} (.mail.to~=${a}|.mail.cc~=${a}) !deliver.withdrawn *`,
          )
        ),
      )
      return rows.flat()
    },
  })
  return {
    status,
    earlier,
    recover: async (source: string) => {
      let row = await read(idFor(source))
      return row && receipt(row)
    },
    send: async (letter: Letter, source?: string) => {
      if (!from || !via) {
        throw new CallError(
          'connection',
          'Reconnect Gmail so we know which address to send from.',
        )
      }
      let id = source ? idFor(source) : mint()
      let address = letter.to.join(', ')
      let recipient = identityEid('gmail_recipient', [id])
      let row: Bundle = {
        entity: { eid: id },
        gmail_outbox: {
          space,
          ...writer ? { writer } : {},
          ...app ? { app } : {},
        },
        mail: {
          connection: via,
          from,
          to: address,
          ...letter.cc.length ? { cc: letter.cc.join(', ') } : {},
          plain: true,
          at: new Date((ctx.now ?? Date.now)()).toISOString(),
        },
        doc: { title: letter.subject, body: letter.text },
        deliver: { to: recipient },
        $was: { mail: { '': null } },
      }
      try {
        await ctx.graph.apply([
          { entity: { eid: recipient }, email: { address } },
          row,
        ])
      } catch (error) {
        if (error instanceof Stale && error.eid == id) return status(id)
        throw error
      }
      return receipt(row)
    },
  }
}

let str = (v: unknown) => typeof v == 'string' ? v.trim() : ''
let list = (v: unknown) =>
  (Array.isArray(v) ? v : str(v).split(','))
    .map((s) => String(s).trim()).filter(Boolean)

/** Gmail delivery and withdrawal through the caller's own connection.
 * The host supplies the signature and the graph that works mail_post. */
export let gmailTools = (
  ctx: Ctx,
  scope: Scope,
  sending?: {
    connection: Bundle
    sign: (text: string) => Promise<string>
    /** where else its recipients were written to: given, the first call shows
     * its writer what they were sent (@yaks/mail/sent) and sends nothing */
    heard?: Source[]
  },
): Tool[] => {
  let outbox = gmailOutbox(ctx, scope, sending?.connection)
  let check = (unsend: boolean): Tool => ({
    name: unsend ? 'gmail_unsend' : 'gmail_delivery',
    title: unsend ? 'Withdraw a queued Gmail message' : 'Check Gmail delivery',
    readOnly: !unsend,
    description: unsend
      ? 'Withdraw a saved email before handover to Gmail and keep its draft. Check the result, since Gmail may have already taken it.'
      : 'Check a queued email by the letter id from gmail_send. Only report it sent once Gmail confirms delivery.',
    parameters: {
      type: 'object',
      properties: { letter: { type: 'string' } },
      required: ['letter'],
    },
    run: async (args) =>
      JSON.stringify(await outbox.status(str(args.letter), unsend)),
  })
  let tools = scope.writer ? [check(false), check(true)] : []
  if (!sending) return tools
  return [...tools, {
    name: 'gmail_send',
    title: 'Send from their Gmail',
    step: {
      doing: 'Saving email to %{to}…',
      done: 'Saved email to %{to}',
      icon: 'send',
    },
    description:
      'Send an email from the Gmail of the person you work for, as if they wrote it, signed as their AI assistant. Write it as a draft in the conversation first and send it once they say to, unless they asked you to send something already worded. It goes from their address, so a reply reaches their inbox, not you. To write to the person themselves, use mail_send. Check gmail_delivery with the returned letter id before saying it was sent. Offer gmail_unsend while it waits.',
    parameters: {
      type: 'object',
      properties: {
        to: {
          type: 'array',
          items: { type: 'string' },
          description: 'The email addresses it goes to.',
        },
        cc: {
          type: 'array',
          items: { type: 'string' },
          description: 'Addresses to copy.',
        },
        subject: { type: 'string', description: 'Its subject.' },
        text: {
          type: 'string',
          description: 'What it says, in plain text. It is signed for you.',
        },
        ...sending.heard ? { seen: SEEN } : {},
      },
      required: ['to', 'subject', 'text'],
    },
    recover: async (_, context) => {
      let recovered = await outbox.recover(context.call.entity.eid)
      return recovered && JSON.stringify(recovered)
    },
    run: async (args, context) => {
      let to = list(args.to), cc = list(args.cc)
      let subject = str(args.subject), text = str(args.text)
      if (!to.length || [...to, ...cc].some((a) => !a.includes('@'))) {
        throw new CallError('arguments', 'Give the email addresses it goes to.')
      }
      if (!text) throw new CallError('arguments', 'Say what the email says.')
      if (sending.heard) {
        let all = [...to, ...cc]
        let history = await sentTo([outbox.earlier(all), ...sending.heard], all)
        if (!seen(history, args.seen)) {
          return review(
            history,
            `to ${all.join(', ')} · ${subject}\n\n${text}`,
          )
        }
      }
      return JSON.stringify(
        await outbox.send({
          to,
          cc,
          subject,
          text: await sending.sign(text),
        }, context?.call?.entity.eid),
      )
    },
  }]
}
