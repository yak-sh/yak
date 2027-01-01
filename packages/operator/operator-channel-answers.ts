// How an Operator's answer goes back on each channel it is asked on.
import type { Bundle } from '@yaks/graph'
import type { Request } from './operator-receive.ts'
import type { ChannelsHost } from './operator-channels-host.ts'
import type { Source } from '@yaks/mail/sent'
import type { Space } from '@yaks/platform/directory-types'
import { ended, introduced } from './operator-sent.ts'
import { DISCLOSURE, textSigned } from './operator-text-words.ts'
import { answerTextEid } from './operator-whole.ts'
import { Blocked, Denied } from '@yaks/phone'
import { refuse } from '@yaks/tools/arguments'
import { CONTENT_CHAT } from './operator-panel.ts'
import { PAGE, SUPPORT_CHANNEL, THREAD } from './operator-trust.ts'
import { CHANNEL as PLATFORM } from '@yaks/mail/platform-news'
import { PROPOSAL_REVIEW } from './operator-arrival.ts'
import { EVENT } from './operator-event.ts'
import { writerOf } from './operator-writers.ts'

/** An answer the Operator wrote, as a channel sends it. */
export type Answer = {
  id?: string
  request?: string
  task?: string
  text: string
  message_id?: string
  with?: string
}

export type Channel = (
  request: Request,
  answer: Answer,
  subject: string,
  about?: Bundle,
) => Promise<{ id?: string; sent?: string; via?: string; from?: string }>

/**
 * Refuses a text to a number its asker no longer holds: they took it off their
 * account, or it is somebody else's now, and the answer stays in their own
 * conversation. Someone writing to a line connected from a person's own
 * account is known only to that line and wears no number, so that line's
 * texts go (@yaks/phone/number-door `lineSender`).
 */
let stillTheirs = async (host: ChannelsHost, space: Space, r: Request) => {
  if (await host.directory().phoneAt(writerOf(r)) == r.address) return
  if (!(await host.lineFor(space, r.reply_to ?? '', r.via)).paid) return
  throw new Blocked('The person who asked no longer has this number.')
}

/** How the Operator answers on each channel, signing a text only when `g`,
 * its store, holds none that reached the number before (operator-sent.ts
 * `introduced`). */
export let channels = (
  host: ChannelsHost,
  g: Source,
): Record<string, Channel> => {
  let texted = async (
    request: Request,
    answer: Answer,
    back: { from?: string; agent?: string },
  ) => {
    let space = await host.directory().at(request.space)
    if (!space) throw new Error('Operator reply has no space')
    await stillTheirs(host, space, request)
    let { wholeLine } = await import('./operator-whole.ts')
    let { charged, sentCost, unpaid } = await import('@yaks/billing/text-spend')
    let { phone, paid } = await host.lineFor(
      space,
      back.from ?? '',
      request.via,
    )
    let signed = !await introduced(g, request.address!) &&
      (paid ? textSigned(space) : `— ${space.title || space.slug}`)
    let disclosed = !!request.signup && DISCLOSURE
    // A group reads the answer whole only when nobody in it is withheld;
    // else its sender alone does.
    let group = request.withheld?.length ? [] : request.group ?? []
    let text = (words: string) => ({
      to: request.address!,
      text: ended(words, signed, disclosed),
      ...(answer.id
        ? { more: wholeLine(host.env, space, answerTextEid(answer.id)) }
        : {}),
      ...(back.from ? { from: back.from } : {}),
      ...(back.agent ? { agent: back.agent } : {}),
      ...(group.length ? { group } : {}),
    })
    try {
      // A group's conversation is everyone's in it, so its links sign nobody
      // in, even in an answer to its sender alone.
      return await (paid
        ? charged(host.ledger(), space, phone, request.person)
        : phone)
        .send(
          text(
            request.channel == 'group'
              ? answer.text
              : await host.signingIn(request.address!, answer.text),
          ),
        )
    } catch (error) {
      if (error instanceof Denied) throw refuse('connection', error.message)
      if (!unpaid(error)) throw error
      // Someone who texted is told by text why no answer came, however the
      // budget stands, and that text is counted all the same; the answer
      // bounces with the same words.
      let said = text((error as Error).message)
      await phone.send(said)
      await host.counted(space, sentCost(said))
      throw error
    }
  }
  // An answer by email is no channel's to send: it is a letter of its own
  // (`LETTERED`, `handleChannels`).
  return {
    chat: () => Promise.resolve({}),
    [CONTENT_CHAT]: () => Promise.resolve({}),
    // Words sent from their Updates are answered in the chat they open.
    update: () => Promise.resolve({}),
    decision: () => Promise.resolve({}),
    // The repair report stays in the Operator's task.
    error: () => Promise.resolve({}),
    // A wake-up's stays in its chat: the run tells the person what it means
    // them to read with notification_send, and one that could not finish
    // leaves a line there for the Operator (@yaks/operator/operator-answering `answered`).
    tasks: () => Promise.resolve({}),
    wake: () => Promise.resolve({}),
    subscription: () => Promise.resolve({}),
    // And a note another thread sent: the turn tells its person itself.
    [THREAD]: () => Promise.resolve({}),
    // What an app's page sent is answered in their chat, as their own words
    // from it are.
    [PAGE]: () => Promise.resolve({}),
    // So does what another conversation raised: nothing of it goes back to
    // that conversation unless the Operator sends it (operator-escalate.ts).
    escalated: () => Promise.resolve({}),
    // What their machine told goes back nowhere: the Operator tells them
    // itself, when it is worth it (notification_send).
    machine: () => Promise.resolve({}),
    // What an app told is a line in each owner's conversation
    // (@yaks/operator/app-operator).
    app: () => Promise.resolve({}),
    // And so is a conversation a fixed yaks.app bug had stopped, taken up
    // again (@yaks/operator/operator-rerun).
    fixed: () => Promise.resolve({}),
    // An answer to feedback: the turn tells its person itself, or nobody.
    [SUPPORT_CHANNEL]: () => Promise.resolve({}),
    // Platform news is private work whose answer stays in the Operator record.
    [PLATFORM]: () => Promise.resolve({}),
    // A review's outcome is on its proposal; the answer stays in its
    // conversation.
    [PROPOSAL_REVIEW]: () => Promise.resolve({}),
    // An event's turn tells its person itself, when they need to know.
    [EVENT]: () => Promise.resolve({}),
    // Someone replying to the Operator's text is answered from the number
    // they texted, signed as it was (@yaks/operator/operator-line `phoneSend`).
    texted: async (request, answer, _, sent) => {
      let space = await host.directory().at(request.space)
      if (!space) throw new Error('Operator reply has no space')
      await stillTheirs(host, space, request)
      return host.answerText(space, request, answer.text, {
        sent,
        whole: answer.id,
        introduced: await introduced(g, request.address!),
      })
    },
    // A text goes back from the number it reached, an RCS one from the agent,
    // signed with the Operator's name and the brand carriers ask a text to say.
    signup: async (request, answer) => {
      let space = await host.directory().at(request.space)
      if (!space) throw new Error('Operator sign-up has no space')
      await stillTheirs(host, space, request)
      return host.answerText(space, request, answer.text, {
        whole: answer.id,
        introduced: await introduced(g, request.address!),
      })
    },
    text: (request, answer) =>
      texted(request, answer, { from: request.reply_to }),
    // A group text is answered to everyone in it, from the number it reached.
    group: (request, answer) =>
      texted(request, answer, { from: request.reply_to }),
    rcs: (request, answer) =>
      texted(request, answer, { agent: request.reply_to }),
    // Spoken on the call it was asked on, or texted from the platform's
    // number once the call has ended (operator-calls.ts).
    voice: (request, answer) =>
      host.voiced(
        request,
        answer.text,
        () => texted(request, answer, {}),
      ),
  }
}
