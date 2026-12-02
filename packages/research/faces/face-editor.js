import { h } from 'preact'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Button, Field, IconButton, Tile } from '@yaks/ui/parts'
import { useRows } from '@yaks/ux'
import {
  faceSuggestions,
  lookup,
  useReviewFaces,
  useUnnamedFaces,
} from '@yaks/ux/face-tagger'
import { rankFaceNames } from './face-picker.js'

const glyphs = {
  back: 'm12 19-7-7 7-7 M5 12h14',
  info: 'M12 11v5m0-8h.01 M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z',
  edit: 'm14 5 5 5 M4 20l5-1 12-12a2 2 0 0 0-4-4L5 15z',
  link:
    'M10 13a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-2 2 M14 11a4 4 0 0 0-6 0l-4 4a4 4 0 0 0 6 6l2-2',
  share: 'M12 16V3m-4 4 4-4 4 4 M6 13H4v8h16v-8h-2',
  left: 'm15 18-6-6 6-6',
  right: 'm9 18 6-6-6-6',
  check: 'm5 12 4 4L19 6',
  cross: 'm6 6 12 12 M18 6 6 18',
  search: 'M21 21l-5-5 M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z',
  group:
    'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z M17 4a4 4 0 0 1 0 8 M22 21v-2a4 4 0 0 0-3-4',
  unlink:
    'M11 13a5 5 0 0 0 7.1 0l2-2a5 5 0 0 0-7.1-7.1l-1 1 M13 11a5 5 0 0 0-7.1 0l-2 2a5 5 0 0 0 7.1 7.1l1-1 M4 4l16 16',
  skip: 'm6 6 8 6-8 6V6z M18 6v12',
}

export const FaceAction = ({ icon, label, ...props }) =>
  h(IconButton, {
    ...props,
    className: 'FaceReview_Icon',
    label,
    of: [['path', { d: glyphs[icon] }]],
  })

export const crop = (api, row) =>
  row?.portrait && new URL('blob/' + row.portrait.artifact, api).href

export const Avatar = ({ src }) =>
  src
    ? h('img', { className: 'FaceReview_Avatar', src, alt: '' })
    : h('span', { className: 'FaceReview_Avatar', 'aria-hidden': 'true' }, '?')

const details = (person) => {
  const born = String(person.born ?? '').match(/\b\d{4}\b/)?.[0]
  const died = String(person.died ?? '').match(/\b\d{4}\b/)?.[0]
  const years = born && died
    ? born + '–' + died
    : born
    ? 'b. ' + born
    : died
    ? 'd. ' + died
    : ''
  return [years, person.birthplace].filter(Boolean).join(' · ')
}

const nameRequest = (store, target, photo, clues) => async () => {
  await store.apply([{
    entity: { eid: crypto.randomUUID() },
    face_name_request: {
      ...target,
      photo: photo.eid,
      clues: clues(photo).slice(0, 12),
    },
  }])
}

function Clue({ options, face, group, photo, accept, run, busy }) {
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
  const dismiss = () =>
    run(() => options.store.apply([{ entity: request.entity, cancelled: {} }]))
  return h(
    'div',
    { className: 'FaceReview_Clues' },
    h(FaceAction, {
      icon: 'search',
      label: 'Find a name from photo clues',
      disabled: busy || waiting,
      onClick: () =>
        run(nameRequest(options.store, target, photo, options.clues)),
    }),
    candidate && h(Button, {
      type: 'button',
      className: 'FaceReview_Clue',
      title: candidate.clues.map((clue) =>
        [clue.label, clue.text].filter(Boolean).join(' · ')
      ).join('\n'),
      onClick: () => accept(candidate.name),
    }, 'Clue · ' + candidate.name),
    (candidate || waiting) && h(FaceAction, {
      icon: 'cross',
      label: waiting ? 'Cancel clue search' : 'Dismiss name clue',
      disabled: busy,
      onClick: dismiss,
    }),
    waiting && h('span', { role: 'status' }, 'Reading clues…'),
    request?.failed &&
      h(
        'span',
        { role: 'status' },
        request.content?.body ?? 'Clues unavailable',
      ),
    request?.completed && !candidate && !request.failed &&
      h('span', { role: 'status' }, 'No name found'),
  )
}

export function FaceEditor({
  options,
  active,
  photo,
  person,
  group,
  anchor,
  panel,
  run,
  busy,
  save,
  reject,
  untag,
  groupFaces,
  navigate,
  close,
}) {
  const eid = active.entity.eid
  const [text, setText] = useState('')
  const [cursor, setCursor] = useState(0)
  const [dismissed, dismiss] = useState([])
  const [hiddenPeers, hidePeers] = useState([])
  const [merging, setMerging] = useState(false)
  const [answers, setAnswers] = useState({ people: [], peers: [] })
  const field = useRef(null)
  const results = useRef(null)
  const id = 'FaceReview_Options'
  const automatic = active.identified?.score != null
  useEffect(() => {
    field.current?.focus({ preventScroll: true })
  }, [])
  useEffect(() => {
    if (!active.face_embedded || automatic) return
    const abort = new AbortController()
    const signal = abort.signal
    const put = (part) => {
      if (!signal.aborted) setAnswers((held) => ({ ...held, ...part }))
    }
    const read = (key, request) =>
      request.then((rows) => put({ [key]: rows }))
        .catch((error) => put({ error: error.message }))
    setAnswers({ people: [], peers: [] })
    void read('people', faceSuggestions(options.api, { face: eid }, signal))
    if (group) {
      void read(
        'peers',
        faceSuggestions(options.api, { person: group }, signal),
      )
    } else if (!active.identified) {
      void read('peers', lookup(options.api, eid, true, signal))
    }
    return () => abort.abort()
  }, [
    eid,
    active.face_embedded?.model,
    active.identified?.person,
    group,
    automatic,
  ])

  const candidates = [
    ...anchor ? [{ person: anchor }] : [],
    ...answers.people,
  ].filter(({ person }, i, all) =>
    person !== active.identified?.person && !dismissed.includes(person) &&
    all.findIndex((match) => match.person === person) === i
  )
  const peerMatches = answers.peers
    .filter(({ score, face }) => score >= 0.55 && !hiddenPeers.includes(face))
    .slice(0, 4)
  const groups = useUnnamedFaces(options.store, 50, !!group && merging)
    .filter((row) => row.identified.person !== group)
  const examples = [
    ...new Set([
      ...[...candidates, ...peerMatches].flatMap(({ face }) =>
        face ? [face] : []
      ),
    ]),
  ]
  const portraits = useReviewFaces(
    options.store,
    examples.length ? `.entity.eid=${examples.join(',')} .face ?portrait` : '',
  )
  const eligible = new Set(portraits.map(({ entity }) => entity.eid))
  const peers = peerMatches.filter(({ face }) => eligible.has(face))
  const suggested =
    (automatic
      ? []
      : candidates.filter(({ face }) => !face || eligible.has(face)).slice(
        0,
        4,
      )).map((m) => ({ ...m, row: options.person(m.person) }))
  const people = options.people()
  const matches = useMemo(
    () =>
      rankFaceNames(people, text, 8).map((row) => ({ person: row.eid, row })),
    [people, text],
  )
  const hits = text.trim() ? matches : suggested
  const index = Math.min(cursor, Math.max(0, hits.length - 1))
  const input = (value) => {
    setText(value)
    setCursor(0)
  }
  const dismissMatch = (target) => {
    dismiss((held) => [...held, target])
    setCursor(0)
    return reject(eid, target).catch((error) => {
      dismiss((held) => held.filter((person) => person !== target))
      setAnswers((held) => ({ ...held, error: error.message }))
    })
  }
  const keys = (event) => {
    if (event.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      close()
      return
    }
    if (busy) return
    if (event.key === 'Enter') {
      event.preventDefault()
      if (hits[index]) void save(hits[index].person)
    } else if (
      ['Backspace', 'Delete'].includes(event.key) && !text && suggested[0]
    ) {
      event.preventDefault()
      void dismissMatch(suggested[0].person)
    } else if (
      ['ArrowDown', 'ArrowUp'].includes(event.key) && text && hits.length
    ) {
      event.preventDefault()
      const next =
        (index + hits.length + (event.key === 'ArrowDown' ? 1 : -1)) %
        hits.length
      setCursor(next)
      results.current?.children[next]?.scrollIntoView({
        block: 'nearest',
        inline: 'nearest',
      })
    } else if (
      event.key === 'Tab' ||
      !text &&
        ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)
    ) {
      if (
        navigate(
          event.shiftKey || ['ArrowLeft', 'ArrowUp'].includes(event.key)
            ? -1
            : 1,
          true,
        )
      ) {
        event.preventDefault()
      }
    }
  }
  const accept = (value) => {
    input(value)
    field.current?.focus({ preventScroll: true })
  }
  return h(
    'section',
    {
      className: 'FaceReview_Popover',
      ref: panel,
      'aria-label': 'Identify face',
    },
    h(
      'div',
      { className: 'FaceReview_PopHead' },
      h(
        'div',
        { className: 'FaceReview_Person' },
        h('strong', null, person ?? 'Identify face'),
        automatic &&
          h(
            'span',
            { className: 'FaceReview_Details' },
            'Matched automatically',
          ),
      ),
      h(
        'div',
        { className: 'FaceReview_PopActions' },
        !active.identified && h(FaceAction, {
          icon: 'group',
          label: 'Keep as unnamed person',
          disabled: busy,
          onClick: () => groupFaces([]),
        }),
        active.identified && h(FaceAction, {
          icon: 'unlink',
          label: automatic ? 'Remove automatic tag' : 'Remove tag',
          disabled: busy,
          onClick: untag,
        }),
        group && h(FaceAction, {
          icon: 'link',
          label: 'Merge with another unnamed person',
          'aria-pressed': merging,
          disabled: busy,
          onClick: () => setMerging(!merging),
        }),
        h(FaceAction, {
          icon: 'skip',
          label: 'Next unnamed face',
          disabled: busy,
          onClick: () => {
            if (!navigate(1, true)) close()
          },
        }),
        h(FaceAction, {
          icon: 'cross',
          label: 'Cancel naming',
          disabled: busy,
          onClick: close,
        }),
      ),
    ),
    h(Field, {
      elRef: field,
      className: 'FaceReview_Field',
      type: 'search',
      role: 'combobox',
      'aria-label': 'Search people in the tree',
      'aria-controls': text.trim() ? id : undefined,
      'aria-expanded': !!text && !!hits.length,
      'aria-activedescendant': text && hits[index]
        ? id + '-' + index
        : undefined,
      'aria-autocomplete': 'list',
      autoComplete: 'off',
      placeholder: 'Find a person…',
      value: text,
      disabled: busy,
      onInput: (event) => input(event.currentTarget.value),
      onKeyDown: keys,
    }),
    h(
      'div',
      { className: 'FaceReview_PopContent' },
      text.trim() && h(
        'div',
        {
          ref: results,
          id,
          role: 'listbox',
          className: 'FaceReview_Options',
          'aria-label': 'Matching people',
        },
        hits.length
          ? hits.map(({ person, row }, i) =>
            h(
              Tile,
              {
                id: id + '-' + i,
                key: person,
                role: 'option',
                'aria-selected': i === index,
                className: 'FaceReview_Option',
                mod: i === index ? 'on' : undefined,
                tabIndex: -1,
                disabled: busy,
                onPointerDown: (event) => event.preventDefault(),
                onClick: () => save(person),
              },
              h(
                Tile.Icon,
                {},
                h(Avatar, { src: row.photo && options.photoUrl(row.photo) }),
              ),
              h(Tile.Title, { mod: 'wrap' }, options.name(row)),
              details(row) && h(Tile.Sub, { mod: 'wrap' }, details(row)),
            )
          )
          : h('span', { className: 'FaceReview_Empty' }, 'No matching people'),
      ),
      group && text.trim() && h(Button, {
        type: 'button',
        className: 'FaceReview_Clue',
        disabled: busy,
        onClick: () => save(crypto.randomUUID(), text.trim()),
      }, 'Create ' + text.trim()),
      !!suggested.length &&
        h(
          'div',
          {
            className: 'FaceReview_Suggestions',
            'aria-label': 'Suggested matches',
          },
          ...suggested.map(({ person, row, face }, i) => {
            const label = row ? options.name(row) : 'Unnamed person'
            return h(
              'div',
              { key: person, className: 'FaceReview_Suggestion' },
              h(
                Button,
                {
                  className: 'FaceReview_Chip',
                  type: 'button',
                  disabled: busy,
                  'aria-label': 'Confirm ' + label,
                  title: [label, row && details(row)].filter(Boolean).join(
                    ' · ',
                  ),
                  onClick: () => save(person),
                },
                h(Avatar, {
                  src: row?.photo ? options.photoUrl(row.photo) : crop(
                    options.api,
                    portraits.find(({ entity }) => entity.eid === face),
                  ),
                }),
                label,
              ),
              h(FaceAction, {
                icon: 'cross',
                label: 'Reject ' + label + (i ? '' : ' (Delete)'),
                disabled: busy,
                onClick: () => dismissMatch(person),
              }),
            )
          }),
        ),
      (!active.identified || group) &&
        h(Clue, { options, face: eid, group, photo, accept, run, busy }),
      merging && h(
        'div',
        {
          className: 'FaceReview_Suggestions',
          'aria-label': 'Other unnamed people',
        },
        groups.map((sample) => {
          const target = sample.identified.person
          const title = options.title(sample.face.photo)
          return h(
            Button,
            {
              key: target,
              type: 'button',
              className: 'FaceReview_Chip',
              title,
              disabled: busy,
              onClick: () => save(target),
            },
            h(Avatar, { src: crop(options.api, sample) }),
            title,
          )
        }),
      ),
      peers.length > 0 && h(
        'div',
        {
          className: 'FaceReview_Suggestions',
          'aria-label': 'Similar unnamed faces',
        },
        peers.map(({ face }) =>
          h(
            'div',
            { key: face, className: 'FaceReview_Suggestion' },
            h(
              Button,
              {
                type: 'button',
                className: 'FaceReview_Chip',
                'aria-label': 'Confirm these faces are the same person',
                title: 'Confirm these faces are the same person',
                disabled: busy,
                onClick: () => groupFaces([face]),
              },
              h(Avatar, {
                src: crop(
                  options.api,
                  portraits.find(({ entity }) => entity.eid === face),
                ),
              }),
            ),
            h(FaceAction, {
              icon: 'cross',
              label: 'Dismiss similar face',
              disabled: busy,
              onClick: () =>
                run(async () => {
                  if (group) await reject(face, group)
                  hidePeers([...hiddenPeers, face])
                }),
            }),
          )
        ),
      ),
      answers.error && h('small', { role: 'status' }, answers.error),
    ),
  )
}
