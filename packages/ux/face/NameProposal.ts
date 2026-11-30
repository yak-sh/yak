import { mint } from '@yaks/graph'
import { line } from '@yaks/query'
import { Button } from '@yaks/ui/parts'
import { createElement as h } from 'react'
import { useRows } from '../rows.ts'
import type { Frame, NameClue, TagStore } from './tags.ts'

type Props = {
  store: TagStore
  /** The unnamed group, or the untagged face, to name. */
  target: { group: string } | { face: string }
  photo: Frame
  clues?: (target: string, photo: Frame) => NameClue[] | Promise<NameClue[]>
  job: (run: () => Promise<void>) => Promise<void>
  keep: (name: string) => void
  busy: boolean
}

export let NameProposal = (
  { store, target, photo, clues, job, keep, busy }: Props,
) => {
  let eid = 'face' in target ? target.face : target.group
  let asked = 'face' in target
    ? line`.face_name_request.face=${eid}`
    : line`.face_name_request.group=${eid}`
  let [row] = useRows(
    store,
    asked +
      ' !cancelled !face_name_request.photo.faces_set_aside.at ?face_name_suggestion ?completed ?failed ?content .order=-created.at .limit=1',
  )
  let candidate = row?.face_name_suggestion as {
    name: string
    clues: NameClue[]
  } | undefined
  let ask = () =>
    void job(async () => {
      let evidence = (await clues?.(eid, photo) ?? []).slice(0, 12)
      await store.apply([{
        entity: { eid: mint() },
        face_name_request: { ...target, photo: photo.eid, clues: evidence },
      }])
    })
  let dismiss = () =>
    void job(async () => {
      await store.apply([{ entity: row.entity, cancelled: {} }])
    })
  if (candidate) {
    return h(
      'section',
      { 'aria-label': 'Suggested name' },
      h('p', null, 'Suggested name: ', h('strong', null, candidate.name)),
      h(
        'ul',
        null,
        ...candidate.clues.map(({ label, text, source }, i) =>
          h('li', { key: source ?? i }, `${label}${text ? ': ' + text : ''}`)
        ),
      ),
      h(Button, {
        type: 'button',
        disabled: busy,
        onClick: () => keep(candidate.name),
      }, 'Use this name'),
      h(
        Button,
        { type: 'button', disabled: busy, onClick: dismiss },
        'Dismiss suggestion',
      ),
    )
  }
  return h(
    'div',
    null,
    row &&
      h(
        'p',
        { role: 'status' },
        row.failed
          ? String(
            (row.content as { body?: string })?.body ??
              'The clues could not be read.',
          )
          : row.completed
          ? 'No supported name was found.'
          : 'Reading photo clues…',
      ),
    (!row || row.completed) &&
      h(
        Button,
        { type: 'button', disabled: busy, onClick: ask },
        'Suggest a name from photo clues',
      ),
    row && !row.completed &&
      h(
        Button,
        { type: 'button', disabled: busy, onClick: dismiss },
        'Cancel request',
      ),
  )
}
