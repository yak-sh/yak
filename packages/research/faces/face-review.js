import { h } from 'preact'
import { Button } from '@yaks/ui/parts'
import { useReviewFaces } from '@yaks/ux/face-tagger'
import { FaceAction } from './face-editor.js'

const position = (photo, face) => photo + '/' + face
const place = (row) => position(row.face.photo, row.entity.eid)

export const usePendingFaces = (store, enabled = true) =>
  useReviewFaces(store, enabled ? '.face .portrait !identified !face_copy' : '')
    .toSorted((a, b) => place(a).localeCompare(place(b)))

export function reviewNeighbors(rows, photo, selected) {
  const current = position(photo, selected)
  const previous = selected && rows.findLast((row) => place(row) < current)
  const next = rows.find((row) => !selected || place(row) > current)
  const skip = next ?? rows.find((row) => row.entity.eid !== selected)
  return { previous, next, skip }
}

export function ReviewBar({ face, left, previous, next, skip, setAside }) {
  return h(
    'section',
    { className: 'FaceReview_ReviewBar', 'aria-label': 'Face review' },
    h(
      'div',
      { className: 'FaceReview_Title', 'aria-live': 'polite' },
      h('strong', null, face ?? 'Face review'),
      left != null &&
        h('small', { className: 'FaceReview_Meta' }, left + ' left'),
    ),
    h(FaceAction, {
      icon: 'left',
      label: 'Previous face',
      disabled: !previous,
      onClick: previous,
    }),
    h(FaceAction, {
      icon: 'right',
      label: 'Next face',
      disabled: !next,
      onClick: next,
    }),
    skip !== undefined && h(Button, {
      type: 'button',
      disabled: !skip,
      onClick: skip,
    }, 'Skip'),
    setAside,
  )
}
