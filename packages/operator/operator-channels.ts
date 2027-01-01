// What a space's Operator does for its channels' rows: takes words in, sends
// answers and alerts, and carries what was decided.
import { type OperatorStore } from './operator-store.ts'
import type { Bundle, Comp } from '@yaks/graph'
import type { Request } from './operator-receive.ts'
import type { ChannelsHost } from './operator-channels-host.ts'
import { answerTextEid } from './operator-whole.ts'
import { Blocked } from '@yaks/phone'
import { SMS } from './operator-trust.ts'
import { askedOf, TEXTED } from './operator-arrival.ts'
import { tellEvent } from './operator-event.ts'
import type { Space } from '@yaks/platform/directory-types'
import { reportSafety } from './operator-safety.ts'
import { LETTERED, proofOf, roomOf } from './operator-writers.ts'
import { toPlatform } from '@yaks/mail/platform-letter'
import { system } from '@yaks/fp'
import type { Operator } from './operator-runtime.ts'
import { giving, told } from './operator-hearing.ts'
import { NOTES } from './operator-framings.ts'
import { HANDOFF } from './operator-handoff.ts'
import { counted } from '@yaks/workerd/hops'
import { decisionWords } from './operator-decisions.ts'
import { tellWatch } from './operator-watches.ts'
import { rootAt, spaceOf } from './operator-root.ts'
import { cancel } from '@yaks/wake'
import { passes } from '@yaks/session/turn'
import { url as hostUrl } from '@yaks/platform/host'
import { replyRows } from './operator-mail.ts'
import { letterFor } from './operator-letters.ts'
import { Unsent } from '@yaks/mail'
import { CallError } from '@yaks/tools/errors'
import { caught } from '@yaks/workerd/defects'
import {
  type Answer,
  type Channel,
  channels,
} from './operator-channel-answers.ts'
import { heeded, takingIn } from './operator-take-in.ts'

type Store = OperatorStore
let part = <T>(b: Bundle | undefined, name: string) => b?.[name] as T

/** The safety report of a space's conversations (@yaks/platform
 * `reportSafety`), sent as a letter to yaks.app's owner. */
export let safetyOf = (
  host: ChannelsHost,
  store: Store,
  space: Pick<Space, 'slug'>,
): ReturnType<typeof reportSafety> =>
  reportSafety(store, host.meta(), space, {
    came: (came) => ({
      channel: SMS.has(came.channel) ? 'SMS' : came.channel ||
        'unknown channel',
      proof: proofOf(host.chat.platforms, came),
    }),
    letter: (words) => toPlatform(host.owner, words.eid, words),
  })

export let handleChannels = (
  operator: Operator,
  host: ChannelsHost,
  adapters: Record<string, Channel> = channels(host, operator.store.g),
): void => {
  let { g, fx } = operator.store
  let give = giving(operator, host)
  let takeIn = takingIn(operator, host)
  fx.handle(counted({
    // How the Operator uses one of the person's own numbers changed: their
    // callbacks follow it (@yaks/connections/own-numbers `pointed`).
    operator_line_point: async (event) => {
      let [row] = await g.get([event.entity.eid])
      let line = part<{ connection?: string; number?: string } | undefined>(
        row ?? event.before,
        'own_number',
      )
      if (!line?.connection) return
      await host.pointed(g, line.connection, row ? undefined : line.number)
    },
    // What came of an approval, said where it was asked
    // (@yaks/operator/operator-approval-answer `outcome`).
    operator_approval_outcome: async (event) => {
      let [row] = await g.get([event.entity.eid])
      let { person, outcome } = part<Comp | undefined>(
        row,
        'operator_approval',
      ) ?? {}
      if (!outcome) return
      let about = event.entity.eid
      await give(
        { person: String(person), channel: 'decision', about },
        String(outcome),
        { entity: { eid: decisionWords(about) } },
      )
    },
    operator_watch_tell: (event) => tellWatch(g, event.entity.eid, give),
    operator_event_tell: async (event, _g, _mark, attempt) => {
      let now = (host.env.CLOCK ?? system).now()
      let left = await tellEvent(operator.store, event.entity.eid, give, now)
      if (left) await attempt?.defer?.(left)
    },
    // A letter written for someone did not arrive. One that carries an alert
    // starts no turn: telling them again could email the same dead address.
    operator_letter_bounced: async (event) => {
      let [row] = await g.get([event.entity.eid])
      let person = part<Comp | undefined>(row, 'operator_letter')?.person
      let bounced = part<Comp | undefined>(row, 'bounced')
      let space = await spaceOf(operator.store)
      if (!person || !bounced || !space) return
      let mail = part<Comp | undefined>(row, 'mail')
      let subject = String(part<Comp | undefined>(row, 'doc')?.title ?? '')
      await told(operator.store, host, space, {
        to: String(person),
        words: `The email to ${mail?.to ?? 'its recipient'}${
          subject ? `, “${subject}”,` : ''
        } did not arrive. ${bounced.reason ?? ''}`.trim(),
        about: row.entity.eid,
        id: `bounced|${row.entity.eid}`,
        ...mail?.target ? {} : { needs: true },
      }, () => Promise.resolve(operator))
    },
    // An approval answered from the person's Updates or an alert is
    // pressed as theirs (@yaks/operator/operator-approval-answer `answered`).
    operator_approval_answer: async (event) => {
      let { answered } = await import('./operator-approval-answer.ts')
      await answered(operator.store, operator.approve, event.entity.eid)
    },
    // What a stranger's conversation raised, answered in their Updates:
    // taken up in their conversation, or let go (operator-escalate.ts).
    operator_escalation_take: async (event) => {
      let { taken } = await import('./operator-escalate.ts')
      await taken(
        operator.store,
        host.directory(),
        event.entity.eid,
        give,
      )
    },
    // Answered by someone else who may answer it, as theirs.
    operator_approval_ask_answer: async (event) => {
      let { answered } = await import('./operator-approval-answer.ts')
      await answered(operator.store, operator.approve, event.entity.eid)
    },
    // An app's question answered: written on the app's row as theirs
    // (@yaks/operator/app-decisions).
    app_decision_answer: async (event) => {
      await host.decisionAnswered(g, event.entity.eid)
    },
    // A question of a released draft's merge answered: once all are, the
    // merge runs with their picks (draft-merge.ts `settled`).
    draft_merge: async (event) => {
      let { settled } = await import('@yaks/release/draft-merge')
      await settled(await host.merges(), g, event.entity.eid)
    },
    // A wake set for a person that fired: what it asks, once per firing
    // (@yaks/operator/operator-schedules `fired`).
    wake_run: async (event) => {
      let [row] = await g.get([event.entity.eid])
      let at = part<{ at?: string } | undefined>(row, 'fired')?.at
      if (!row || !at) return
      let wake = part<{ for?: string }>(row, 'wake')
      if (!wake?.for) return
      let dir = host.directory()
      let space = await dir.at(await spaceOf(operator.store) ?? '')
      let access = space && !space.trashed
        ? await dir.page(space.slug, null, wake.for, false)
        : undefined
      if (!access?.role) {
        await cancel(g, wake.for, row.entity.eid, { trusted: true })
        return
      }
      await operator.scheduled(row, at)
    },
    operator_arrive: async (event, _g, _mark, attempt) => {
      let [row] = await g.get([event.entity.eid])
      let request = askedOf(row) as Request
      // An older request names its space; an item keeps none.
      let space = request.space ?? await spaceOf(operator.store)
      if (!space) throw new Error('This Operator store holds no space')
      await takeIn(row, { ...request, space }, attempt)
    },
    // The Operator's name, set on its persona by its people or itself, is
    // copied to its space's directory row, which the platform reads it off,
    // and its chat bots go by it in each server (chat.ts `renamed`).
    operator_named: async (event) => {
      let { named } = await import(
        './operator-persona.ts'
      )
      let [row] = await g.get([event.entity.eid])
      let copy = named(row)
      if (!copy.length) return
      await host.directory().apply({ entities: copy })
      await (await import('@yaks/chat/bots')).renamed(
        host.chat,
        copy[0].entity.eid,
      )
    },
    // What the Operator tells a person reaches them the way they chose
    // (@yaks/operator/operator-alerting).
    operator_alert: async (event, _g, _mark, attempt) => {
      await host.alert(
        operator.store,
        event.entity.eid,
        (ms) => Promise.resolve(attempt?.defer?.(ms)),
      )
    },
    // Once read or answered in the app, its notifications go away.
    operator_alert_read: async (event) => {
      let [row] = await g.get([event.entity.eid])
      let { actor, target } = part<Comp | undefined>(row, 'subscription') ??
        {}
      if (!actor || !target) return
      await host.unalert(operator.store, String(actor), String(target))
    },
    operator_alert_answered: async (event) => {
      await host.unalert(operator.store, undefined, event.entity.eid)
    },
    operator_handoff_send: async (event) => {
      let [row] = await g.get([event.entity.eid])
      if (!row?.operator_handoff || row.completed) return
      let { sendHandoff } = await import('./operator-handoff-door.ts')
      await sendHandoff(await host.across(), operator.store, row)
    },
    operator_handoff_reply: async (event) => {
      let [row] = await g.get([event.entity.eid])
      if (!row?.operator_answer || row.delivered) return
      let answer = part<Answer>(row, 'operator_answer')
      let [asked] = await g.get([answer.request!])
      let request = askedOf(asked) as Request
      let space = request.space ?? await spaceOf(operator.store)
      if (!space) throw new Error('This Operator store holds no space')
      request = { ...request, space }
      let silent = passes(answer.text)
      let { sendHandoffReport } = await import('./operator-handoff-door.ts')
      await sendHandoffReport(await host.across(), request, {
        id: row.entity.eid,
        request: answer.request!,
        text: silent ? 'The Operator gave no reply.' : answer.text,
        failed: !!(row.failed || asked.failed) || silent,
      })
      await g.apply([{
        entity: row.entity,
        delivered: { at: new Date().toISOString() },
      }], { trusted: true })
    },
    // An answer goes out on its request's channel, unless another answer of
    // its turn carries it (`with`). One kept on the request itself is from
    // before a request could be answered twice.
    operator_deliver: async (event) => {
      let [row] = await g.get([event.entity.eid])
      if (row.delivered) return
      let answer = part<Answer>(row, 'operator_answer')
      // A turn that passed (@yaks/session/turn) says nothing anywhere.
      if (answer.with || passes(answer.text)) return
      let [asked] = answer.request ? await g.get([answer.request]) : [row]
      let request = askedOf(asked) as Request
      // An item keeps no space: its store is one space's.
      if (!request.space) {
        let space = await spaceOf(operator.store)
        if (!space) throw new Error('This Operator store holds no space')
        request = { ...request, space }
      }
      if (request.channel == HANDOFF) return
      // Every channel from here sends words: each part the answer shows is
      // said in words (./operator-part-text.ts), read as the person asking, or
      // as nobody where the answer reaches more than them (`readerOf`).
      if (answer.text.includes('```show')) {
        let { partsSaid, linkIn, readerOf } = await import(
          './operator-part-text.ts'
        )
        let at = await host.directory().at(request.space)
        answer = {
          ...answer,
          text: await partsSaid(
            g,
            answer.text,
            readerOf(
              request,
              at && request.person
                ? await host.directory().role(at, request.person)
                : null,
            ),
            // A text reads no Markdown, and a sign-in link a row would cut
            // it short: its rows are plain words.
            at && !TEXTED.has(request.channel)
              ? linkIn(hostUrl(host.env), at.slug)
              : undefined,
            operator.appRows,
            TEXTED.has(request.channel) ? 'plain' : 'markdown',
          ),
        }
      }
      // By email it is a letter in the thread it answers, carrying the
      // answer, which @yaks/mail sends; what became of the letter is what
      // became of the answer (operator-host.ts `answering`).
      if (LETTERED.has(request.channel)) {
        let space = await host.directory().at(request.space)
        if (!space) throw new Error('Operator reply has no space')
        await g.apply(
          await replyRows(host, space, request.channel, asked, {
            eid: letterFor(row.entity.eid),
            text: answer.text,
            target: row.entity.eid,
          }),
          { trusted: true },
        )
        return
      }
      // A call's notes are a doc of their own (@yaks/operator/operator-docs),
      // the caller's for a phone call's, everyone's in the space for a voice
      // room's, named by a line that waits in the conversation of whoever
      // they are for.
      if (request.channel == NOTES) {
        let { madeDoc } = await import('./operator-docs.ts')
        let room = roomOf(host.chat.platforms, request)
        let title = room
          ? `Notes of the ${room.title} call`
          : 'Notes of your call'
        let doc = madeDoc({
          answer: row.entity.eid,
          request: asked.entity.eid,
          title,
          body: answer.text,
          by: request.space,
          ...room ? {} : {
            via: await rootAt(operator.store, request.space, request.person),
          },
        })
        await g.apply([doc], { trusted: true })
        await told(operator.store, host, request.space, {
          to: room ? request.space : request.person,
          words: `“${title}” is kept as a doc in the space.`,
          about: doc.entity.eid,
          id: row.entity.eid,
        }, () => Promise.resolve(operator))
        await g.apply([{
          entity: row.entity,
          delivered: { at: new Date().toISOString() },
        }], { trusted: true })
        return
      }
      let adapter = adapters[request.channel]
      if (!adapter) {
        throw new Error('No operator channel configured: ' + request.channel)
      }
      let [about] = request.about ? await g.get([request.about]) : []
      let receipt
      try {
        // A text goes to nobody who replied STOP to the number it is sent
        // from, and to a group only while everyone in it may be texted.
        if (TEXTED.has(request.channel)) {
          let { textStopped } = await import('@yaks/phone/opt-out')
          if (
            await textStopped(g, {
              from: request.address!,
              to: request.reply_to!,
            })
          ) {
            throw new Blocked('This person replied STOP.')
          }
          if (request.group?.length) request = await heeded(host, g, request)
        }
        receipt = await adapter(
          request,
          { ...answer, id: row.entity.eid },
          String(part<Comp>(asked, 'doc').title ?? 'Your request'),
          about,
        )
      } catch (error) {
        if (error instanceof Unsent) throw error
        // A carrier's block (a text before the number may send, or to a
        // person who replied STOP) is expected, and only bounces, as does a
        // refusal said to the person, such as a spent budget.
        if (!(error instanceof Blocked) && !(error instanceof CallError)) {
          caught(error, {
            request: 'operator delivery',
            channel: request.channel,
          })
        }
        await g.apply([{
          entity: row.entity,
          bounced: {
            reason: error instanceof Error ? error.message : String(error),
          },
        }], { trusted: true })
        return
      }
      let at = new Date().toISOString()
      let from = request.channel == 'voice' ? receipt.from : request.reply_to
      await g.apply([
        {
          entity: row.entity,
          delivered: { at },
          ...(receipt.id
            ? { operator_answer: { message_id: receipt.id } }
            : {}),
        },
        // A text answer is kept as the text the person was sent, so it is in
        // what the next writer reads first (@yaks/mail/sent), and read whole
        // where it went cut. A call's answer is one only where it went by
        // text, which names the phone it went through.
        ...request.address &&
            (TEXTED.has(request.channel) ||
              request.channel == 'voice' && receipt.via)
          ? [{
            entity: { eid: answerTextEid(row.entity.eid) },
            doc: { body: answer.text },
            delivered: { at },
            text: {
              to: request.address,
              // A call's answer leaves the number the space texts from,
              // which need not be the one called.
              ...from ? { from } : {},
              at,
              ...request.via ? { via: request.via } : {},
              ...receipt.id ? { message_id: receipt.id } : {},
              ...receipt.sent != null ? { cut: true } : {},
            },
          }]
          : [],
      ], { trusted: true })
    },
  }))
}
