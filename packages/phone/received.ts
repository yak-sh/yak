// What a box keeps of what its provider posts: a text that arrived becomes a
// `text` entity, STOP takes back the sender's consent, and a later failure
// of a text that left bounces it. Pure: it answers bundles from what a read
// found, and the caller applies them.

import { token } from '@yaks/graph/sha256'
import type { Bundle, Comp } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import {
  type Arrival,
  consentEid,
  consentRemoved,
  keyword,
  type Outcome,
} from './text.ts'

/** The eid of a text that arrived, derived from the provider's id for it and
 * the transport it came by, so a webhook posted twice keeps one. */
export let arrivalEid = (id: string, via?: string): string =>
  derivedEid(via ? `text|${via}|${id}` : `text|${id}`)

/**
 * The bundles that keep a text that arrived from the people at `people`
 * (everyone here with its number, often one, none when nobody has it): the
 * text itself, which stays as the record of what they said; the removal of
 * their consent when it says STOP; and their consent, in the words they sent,
 * when it says JOIN or START (or YES, from someone who is `stopped`).
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { consentEid, kept } from '@yaks/phone'
 * let stop = { id: 'm1', from: '+12695550142', to: '+12695550100',
 *   text: 'STOP', at: '2026-11-04T00:00:00Z', rcs: false, media: [] }
 * equal(kept(stop, ['ana'])[1], { entity: { eid: consentEid('ana') }, sms_consent: null })
 * equal(kept({ ...stop, text: 'Join' }, ['ana'])[1].sms_consent,
 *   { person: 'ana', consent: 'Join', at: '2026-11-04T00:00:00Z' })
 * ```
 */
export let kept = (
  arrival: Arrival,
  people: string[],
  stopped = true,
): Bundle[] => {
  let word = keyword(arrival.text, stopped)
  return [
    {
      entity: { eid: arrivalEid(arrival.id, arrival.via) },
      doc: { body: arrival.text },
      text: {
        from: arrival.from,
        to: arrival.to,
        at: arrival.at,
        message_id: arrival.id,
        ...(arrival.via ? { via: arrival.via } : {}),
        rcs: arrival.rcs,
      },
    },
    ...people.flatMap((person): Bundle[] =>
      word == 'stop' ? consentRemoved(person) : word == 'start'
        ? [{
          entity: { eid: consentEid(person) },
          sms_consent: { person, consent: arrival.text.trim(), at: arrival.at },
        }]
        : []
    ),
  ]
}

/** What a later failure of the text `sent` (the entity with that
 * `text.message_id`) writes onto it: a bounce, or nothing when it arrived. */
export let settled = (outcome: Outcome, sent: string): Bundle[] =>
  outcome.failed
    ? [{
      entity: { eid: sent },
      bounced: { at: new Date().toISOString(), reason: outcome.failed.reason },
    }]
    : []

// A carrier requires an acknowledgement even after STOP. The app can edit
// messages, so the host's stamp covers the exact envelope and words.
let digest = (eid: string, text: Comp, body: string) =>
  token([eid, text.from, text.to, text.via, body])

export let confirmation = (arrival: Arrival, body: string): Bundle => {
  let id = arrivalEid(arrival.id, arrival.via)
  let eid = derivedEid(`keyword reply|${id}`)
  let text = {
    from: arrival.to,
    to: arrival.from,
    ...arrival.via ? { via: arrival.via } : {},
  }
  return {
    entity: { eid },
    doc: { body },
    text: { ...text, confirmation: digest(eid, text, body) },
    deliver: { to: id },
  }
}

export let confirmed = (eid: string, text: Comp, body: string): boolean =>
  !!text.confirmation && text.confirmation == digest(eid, text, body)
