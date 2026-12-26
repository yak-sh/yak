// Words sent to an Operator that no session has taken yet, drawn as the
// conversation will draw them, for any host's page of it.
import { type Bundle } from '@yaks/graph'
import { askedOf } from './operator-arrival.ts'
import { type Request as Intake } from './operator-receive.ts'
import { type Progress } from '@yaks/effects/progress'
import { inputOf } from '@yaks/session/intake'
import { intakeProgress } from './operator-replies.ts'
import {
  buildPosition,
  type BuildSlot,
  buildWait,
} from '@yaks/directory/build-queue'
import { reply, trouble } from '@yaks/session/conversation'
import {
  framed,
  input,
  intakeStopped,
  type Line,
  row,
} from './operator-draw.ts'
import { createElement as h, Fragment } from 'react'
import { Notice, Transcript } from '@yaks/ui/parts'
import { outcomeOf } from './operator-root.ts'
import { html } from './talk-page.ts'

/** A request no session has taken yet, as its conversation draws it, with
 * the lines a settled one is drawn with: what was asked with the files sent
 * with it, under the id its line will have once taken, and what became of it
 * in plain words, never the error. */
export let waitingWords = (rows: Bundle[], now: number = Date.now()): string =>
  html(rows.map((asked) => {
    let request = askedOf(asked) as Intake
    let doc = asked.doc as { title?: string; body?: string }
    let answer = asked.operator_answer as { text?: string } | undefined
    let status = asked.progress as Progress | undefined
    let failed = asked.failed ?? asked.bounced ??
      (status?.state == 'failed' ? {} : undefined)
    let files = request.files ??
      (asked.sent as Pick<Intake, 'files'> | undefined)?.files ?? []
    let id = inputOf(asked.entity.eid)
    let words: Bundle = {
      entity: { eid: id },
      content: { body: doc.body ?? '' },
      created: asked.created,
    }
    let sent = files.length ? { message: asked.entity.eid, files } : undefined
    let kept = intakeProgress({ state: 'failed' }).message
    let unsent =
      'The Operator’s answer could not be delivered. A copy is saved in the conversation.'
    let slot = status?.state == 'retrying'
      ? undefined
      : asked.build_slot as BuildSlot | undefined
    let saved = slot
      ? buildWait(buildPosition(slot, now))
      : status?.message ?? intakeProgress({}).message
    let [node, text] = asked.failed && answer?.text
      ? asked.refusal ? [trouble(answer.text), answer.text] : [
        request.channel == 'chat'
          ? intakeStopped(kept, asked.entity.eid)
          : trouble(kept),
        kept,
      ]
      : answer?.text
      ? [
        h(
          Fragment,
          null,
          reply(answer.text),
          failed ? trouble(unsent) : null,
        ),
        answer.text,
      ]
      : failed
      ? [trouble(kept), kept]
      : [
        h(
          Notice,
          {},
          slot
            ? h('span', {
              'data-build-at': slot.at,
              'data-build-interval': slot.interval,
            }, saved)
            : saved,
        ),
        saved,
      ]
    let lines: Line[] = [
      {
        id,
        uses: [id],
        node: input(words, doc.body ?? '', sent),
        is: 'theirs',
      },
      { id: outcomeOf(asked.entity.eid), uses: [id], node, text },
    ]
    return h(
      Transcript,
      { 'data-pending': answer || failed ? undefined : '' },
      h(
        Transcript.Lines,
        { 'data-rows': '' },
        lines.map((l) => row(framed(l, [words]))),
      ),
    )
  }))
