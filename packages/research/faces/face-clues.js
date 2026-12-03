import { h } from 'preact'
import { Button } from '@yaks/ui/parts'
import { useRows } from '@yaks/ux'
import { mint } from './api/client.js'

const passage = (original, quote) => {
  if (!quote) return original
  const start = original?.toLowerCase().indexOf(quote.toLowerCase()) ?? -1
  if (start < 0) return h('mark', null, quote)
  const end = start + quote.length
  const context = 110
  const before = original.slice(Math.max(0, start - context), start)
  const after = original.slice(end, end + context)
  return [
    start > context ? '…' + before : before,
    h('mark', null, original.slice(start, end)),
    end + context < original.length ? after + '…' : after,
  ]
}

function ClueEvidence({ clue, original, source }) {
  return h(
    'figure',
    { className: 'FaceReview_Evidence' },
    h(
      'figcaption',
      null,
      h('strong', null, clue.label),
      source && h('a', {
        href: source.href,
        target: '_blank',
        rel: 'noopener',
      }, source.title),
    ),
    source?.image && h('img', { src: source.image, alt: clue.label }),
    (original || clue.text) &&
      h('blockquote', null, passage(original, clue.text)),
  )
}

export function NameClues(
  { options, face, group, photo, namePhoto, accept, clear, run, busy },
) {
  const target = group ? { group } : { face }
  const kind = group ? 'group' : 'face'
  const [request] = useRows(
    options.store,
    `.face_name_request.${kind}=${
      group ?? face
    } !cancelled !face_name_request.photo.faces_set_aside.at ?face_name_suggestion ?completed ?failed ?content .order=-created.at .limit=1`,
  )
  const candidate = request?.face_name_suggestion
  const waiting = request && !request.completed && !request.failed && !candidate
  const ask = () =>
    run(() =>
      options.store.apply([{
        entity: { eid: mint() },
        face_name_request: {
          ...target,
          photo: namePhoto ?? photo.eid,
          clues: [
            ...options.clues(photo),
            ...namePhoto ? options.clues({ eid: namePhoto }) : [],
          ].slice(0, 12),
        },
      }])
    )
  const dismiss = () => {
    clear(request.entity.eid)
    return run(() =>
      options.store.apply([{ entity: request.entity, cancelled: {} }])
    )
  }
  if (candidate) {
    const originals = request.face_name_request.clues ?? []
    return h(
      'section',
      {
        className: 'FaceReview_NameClue',
        'aria-label': 'Name from photo clues',
      },
      h('strong', null, candidate.name),
      candidate.clues.map((clue, i) => {
        const original = originals.find((entry) =>
          entry.label === clue.label && entry.source === clue.source &&
          entry.image === clue.image &&
          clue.text &&
          entry.text?.toLowerCase().includes(clue.text.toLowerCase())
        )
        return h(ClueEvidence, {
          key: i,
          clue,
          original: original?.text,
          source: options.clueSource(clue, request.face_name_request.photo),
        })
      }),
      h(
        'div',
        { className: 'FaceReview_Clues' },
        h(Button, {
          type: 'button',
          className: 'FaceReview_Clue',
          disabled: busy,
          onClick: () => accept(candidate.name, request.entity.eid),
        }, 'Use this name'),
        h(
          Button,
          { type: 'button', disabled: busy, onClick: dismiss },
          'Dismiss',
        ),
      ),
    )
  }
  return h(
    'div',
    { className: 'FaceReview_Clues' },
    h(Button, {
      type: 'button',
      disabled: busy || waiting,
      onClick: ask,
    }, 'Find a name from photo clues'),
    waiting &&
      h(Button, { type: 'button', disabled: busy, onClick: dismiss }, 'Cancel'),
    waiting && h('span', { role: 'status' }, 'Reading clues…'),
    request?.failed && h(
      'span',
      { role: 'status' },
      request.content?.body ?? 'Clues unavailable',
    ),
    request?.completed && !request.failed &&
      h('span', { role: 'status' }, 'No name found'),
  )
}

export const citeName = (face, request) => ({
  entity: { eid: '$name-clue' },
  edge: { from: face, to: request },
  cites: {},
})
