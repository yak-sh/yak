import { h } from 'preact'
import { useRef, useState } from 'preact/hooks'
import {
  Button,
  Card,
  Choices,
  Combobox,
  Composer,
  IconButton,
  Surface,
} from '@yaks/ui/parts'
import { useRows } from '@yaks/ux'
import { useReviewFaces } from '@yaks/ux/face-tagger'
import { NameClues } from './face-clues.js'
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

const button = (label, onClick, disabled = false) =>
  h(Button, { type: 'button', onClick, disabled }, label)

export const similarity = (score) =>
  (score >= 0.65 ? 'Strong' : 'Possible') + ' resemblance · ' +
  Math.round(score * 100) + '/100'

const count = (rows) => new Set(rows.map((row) => row.face.photo)).size
const faceCount = (n) => n + (n === 1 ? ' face' : ' faces')

function Comparison(
  {
    options,
    source,
    match,
    row,
    group,
    groupSize,
    person,
    busy,
    save,
    combine,
    reject,
  },
) {
  const target = match.person && options.person(match.person)
  const [whole, show] = useState(false)
  const peers = useRows(
    options.store,
    `.face.photo=${match.photo} .identified .fields=face,identified.person`,
  )
  const members = useRows(
    options.store,
    match.kind === 'group' ? `.face .identified.person=${match.person}` : '',
  )
  const context = options.photoContext(match.photo)
  const name = target
    ? options.name(target)
    : match.kind === 'group'
    ? 'Unnamed group'
    : 'Unnamed face'
  const others = [
    ...new Set([
      ...context.people,
      ...peers.filter(({ entity }) => entity.eid !== match.face)
        .map((face) => face.identified.person),
    ]),
  ].filter((id) => id !== match.person).map(options.person).filter(Boolean)
  return h(
    Card.Frame,
    { as: 'article', className: 'FaceReview_Comparison' },
    h(
      'div',
      { className: 'FaceReview_CompareFaces' },
      h(
        'figure',
        null,
        h(Avatar, { src: crop(options.api, source) }),
        h('figcaption', null, 'Selected face'),
      ),
      h(
        'figure',
        null,
        h(Avatar, { src: crop(options.api, row) }),
        h('figcaption', null, name),
      ),
    ),
    h(
      'div',
      { className: 'FaceReview_ComparisonText' },
      h('strong', null, name),
      h('span', null, similarity(match.score)),
      match.kind === 'group' && members.length > 0 &&
        h(
          'span',
          null,
          count(members) + (count(members) === 1 ? ' photo' : ' photos'),
        ),
      h(
        'span',
        null,
        [context.title, context.date, context.place].filter(Boolean).join(
          ' · ',
        ),
      ),
      others.length > 0 &&
        h(
          'span',
          null,
          'Also in the photo · ' + others.map(options.name).join(', '),
        ),
    ),
    h(
      'div',
      { className: 'FaceReview_ReviewActions' },
      button(whole ? 'Hide full photo' : 'View full photo', () => show(!whole)),
      target
        ? button(
          group
            ? 'Tag ' + faceCount(groupSize) + ' as ' + name
            : 'Tag as ' + name,
          () => save(target.eid),
          busy || !!group && !groupSize,
        )
        : (!person || group) && button(
          group && match.kind === 'group'
            ? 'Merge groups'
            : match.kind === 'group'
            ? 'Join group'
            : 'Same person',
          () => combine(match),
          busy,
        ),
      button(
        'Different person',
        () => reject(match.person ?? match.face),
        busy,
      ),
    ),
    whole &&
      h('img', {
        className: 'FaceReview_ComparePhoto',
        src: context.url,
        alt: context.title,
      }),
  )
}

function Evidence(
  { options, photo, rows, metadata, active, save, busy, section },
) {
  const [upload] = useRows(
    options.store,
    `.attachment.blob=${photo.eid} .created.at ?attachment .order=-created.at .limit=1`,
  )
  const at = Date.parse(upload?.created?.at)
  const group = upload?.attachment?.group
  const around = (offset) => new Date(at + offset * 60_000).toISOString()
  const uploads = useRows(
    options.store,
    group && Number.isFinite(at)
      ? `.attachment.group=${JSON.stringify(group)} .created.at>=${
        around(-3)
      } .created.at<=${around(3)} .limit=64`
      : '',
  )
  const { clues, candidates } = options.evidence(
    photo,
    rows,
    metadata,
    active,
    uploads,
  )
  const [copy] = useRows(
    options.store,
    `.entity.eid=${photo.eid} .photo_copy`,
  )
  const original = copy?.photo_copy.original ?? photo.eid
  const copies = useRows(
    options.store,
    `.photo_copy.original=${original} .limit=25`,
  )
  const copyIds = [original, ...copies.map(({ entity }) => entity.eid)]
    .filter((id) => id !== photo.eid)
  const attachments = useRows(
    options.store,
    copyIds.length
      ? `.attachment.blob=${
        copyIds.join(',')
      } .fields=attachment.blob,attachment.name .limit=64`
      : '',
  )
  for (const id of copyIds) {
    const record = options.photoContext(id)
    const attachment = attachments.find((row) => row.attachment.blob === id)
    clues.push({
      label: record.row?.doc.title || attachment?.attachment.name ||
        'Open photo copy',
      text: [
        'Another copy of this photograph',
        record.date,
        record.place,
        record.row?.doc.body,
        record.source,
      ]
        .filter(Boolean).join(' · '),
      href: options.photoHref(id),
    })
  }
  const subject = active.identified?.person
  const earlier = useRows(
    options.store,
    subject ? `.face_merged.person=${subject} .face_note .limit=25` : '',
  )
  for (const row of earlier) {
    clues.push({
      label: 'Note from an earlier group',
      text: row.face_note.text,
    })
  }
  return h(
    'section',
    {
      className: 'FaceReview_EvidenceBoard',
      'aria-label': 'Photo clues',
      ref: section,
      tabIndex: -1,
    },
    h('h3', null, 'Photo clues'),
    clues.length === 0 && h('p', null, 'No archive clues for this photo yet.'),
    clues.map(({ label, text, href }, i) =>
      h(
        'div',
        { className: 'FaceReview_ClueRow', key: href ?? label + i },
        href
          ? h('a', { href, target: '_blank', rel: 'noopener' }, label)
          : h('strong', null, label),
        text && h('p', null, text),
      )
    ),
    candidates.length > 0 &&
      h(
        'div',
        { className: 'FaceReview_ClueRow' },
        h('strong', null, 'Family tree candidates'),
        candidates.map(({ person, why }) =>
          h(
            'div',
            { key: person.eid, className: 'FaceReview_ClueCandidate' },
            h('span', null, why),
            button(
              'Tag as ' + options.name(person),
              () => save(person.eid),
              busy,
            ),
          )
        ),
      ),
  )
}

export function FaceEditor({
  options,
  active,
  namePhoto,
  photo,
  rows,
  person,
  group,
  members,
  anchor,
  comparison,
  run,
  busy,
  save,
  reject,
  untag,
  combine,
  navigate,
  close,
  status,
  undo,
  saveNote,
}) {
  const eid = active.face_copy?.original ?? active.entity.eid
  const [text, setText] = useState('')
  const [clue, setClue] = useState()
  const [cursor, setCursor] = useState(0)
  const [dismissed, dismiss] = useState([])
  const [note, setNote] = useState()
  const [more, setMore] = useState(false)
  const cluesSection = useRef(null)
  const namesSection = useRef(null)
  const jump = (section) => {
    section.current?.focus({ preventScroll: true })
    section.current?.scrollIntoView({ block: 'start' })
  }
  const noteId = group ?? eid
  const [noted] = useRows(options.store, `.entity.eid=${noteId} ?face_note`)
  const [photoRow] = useRows(
    options.store,
    `.entity.eid=${photo.eid} ?metadata ?photo_indexed`,
  )
  const metadata = photoRow?.metadata ?? {}
  const automatic = active.identified?.score != null
  const draft = note ?? noted?.face_note?.text ?? ''
  const matches = text.trim() ? rankFaceNames(options.people(), text, 8) : []
  const suggestions = (comparison?.matches ?? []).filter(({ face, person }) =>
    !dismissed.includes(person ?? face)
  )
  const ids = suggestions.map(({ face }) => face)
  const examples = useReviewFaces(
    options.store,
    ids.length ? `.entity.eid=${ids.join(',')} .face ?portrait` : '',
  )
  const input = (value) => {
    setText(value)
    setClue(undefined)
    setCursor(0)
  }
  const choose = (id, name) => save(id, name, clue)
  const accept = (value, request) => {
    input(value)
    setClue(request)
  }
  const different = (target) =>
    run(async () => {
      await reject(eid, target)
      dismiss((held) => [...held, target])
    })
  const number = members.length
  const unassigned = !active.identified
  const anchorRow = anchor && options.person(anchor)
  return h(
    Surface.Raised,
    {
      as: 'section',
      className: 'FaceReview_ClueBoard',
      'aria-label': 'Identify face',
    },
    h(
      'header',
      { className: 'FaceReview_BoardHead' },
      h(
        'div',
        null,
        h('h2', null, person ?? 'Identify face'),
        group && h('span', null, faceCount(number) + ' in this group'),
        automatic &&
          h(
            'span',
            null,
            group ? 'Grouped automatically' : 'Tagged automatically',
          ),
      ),
      h(FaceAction, {
        icon: 'cross',
        label: 'Close face review',
        disabled: busy,
        onClick: close,
      }),
    ),
    h(
      'div',
      { className: 'FaceReview_ReviewActions' },
      active.identified && button(
        automatic
          ? 'Undo automatic match'
          : group
          ? 'Split this face from group'
          : 'Remove name',
        untag,
        busy,
      ),
      button(group ? 'Name group' : 'Name face', () => jump(namesSection)),
      button('Photo clues', () => jump(cluesSection)),
      button(
        anchor ? 'Back to suggested photos' : 'Next face',
        () => navigate(1, true),
        busy,
      ),
    ),
    (status || undo) &&
      h(
        'div',
        { className: 'FaceReview_ReviewActions' },
        h('span', { role: 'status' }, status),
        undo && button('Undo', undo, busy),
      ),
    h(
      'section',
      { className: 'FaceReview_Lookalikes', 'aria-label': 'Lookalikes' },
      h('h3', null, 'Lookalikes'),
      h(
        'p',
        { role: 'status' },
        comparison?.error ??
          (!comparison
            ? active.face_embedded
              ? 'Finding lookalikes…'
              : photoRow?.photo_indexed
              ? 'No usable match for this face.'
              : 'Waiting for the face index.'
            : !comparison.enabled
            ? 'Face matching is off for this archive.'
            : !suggestions.length
            ? 'No close lookalikes found.'
            : null),
      ),
      suggestions.slice(0, more ? suggestions.length : 1).map((match) =>
        h(Comparison, {
          key: match.face,
          options,
          source: active,
          match,
          row: examples.find(({ entity }) => entity.eid === match.face),
          group,
          groupSize: number,
          person,
          busy,
          save: choose,
          combine,
          reject: different,
        })
      ),
      suggestions.length > 1 &&
        button(
          more ? 'Show fewer lookalikes' : 'Show more lookalikes',
          () => setMore(!more),
        ),
    ),
    h(Evidence, {
      options,
      photo,
      rows,
      metadata,
      active,
      save: choose,
      busy,
      section: cluesSection,
    }),
    h(
      'section',
      {
        className: 'FaceReview_Naming',
        'aria-label': group ? 'Name group' : 'Name this face',
        ref: namesSection,
        tabIndex: -1,
      },
      h('h3', null, group ? 'Name group' : 'Name this face'),
      group &&
        h(
          'p',
          null,
          'Choosing a name tags all ' + faceCount(number) + ' in the group.',
        ),
      anchorRow && active.identified?.person !== anchor &&
        !dismissed.includes(anchor) &&
        h(
          'div',
          { className: 'FaceReview_ReviewActions' },
          button(
            'Tag as ' + options.name(anchorRow),
            () => choose(anchor),
            busy,
          ),
          button('Different person', () => different(anchor), busy),
        ),
      h(Combobox, {
        type: 'text',
        'aria-label': 'Search people in the tree',
        placeholder: 'Find a person…',
        value: text,
        active: cursor,
        onActive: setCursor,
        onText: input,
        onChoose: (id) => {
          input('')
          choose(id)
        },
        disabled: busy,
        options: matches.map((row) => ({
          value: row.eid,
          label: options.name(row),
          content: [
            h(Choices.Text, null, options.name(row)),
            h(Choices.Note, null, details(row)),
          ],
        })),
      }),
      text.trim() && !matches.length &&
        h('span', null, 'No matching names in the tree.'),
      text.trim() &&
        button(
          'Create ' + text.trim(),
          () => choose(crypto.randomUUID(), text.trim()),
          busy,
        ),
      (unassigned || group) && h(NameClues, {
        options,
        face: eid,
        group,
        photo,
        namePhoto,
        accept,
        clear: (request) =>
          setClue((held) => held === request ? undefined : held),
        run,
        busy,
      }),
    ),
    h(
      'section',
      { className: 'FaceReview_Naming', 'aria-label': 'Face notes' },
      h('h3', null, group ? 'Group notes' : 'Face notes'),
      h(
        Composer,
        {
          as: 'form',
          onSubmit: (event) => {
            event.preventDefault()
            if (busy || draft.trim() === (noted?.face_note?.text ?? '')) return
            void saveNote(noteId, draft.trim(), noted?.face_note?.text).then(
              (saved) => {
                if (saved) setNote(undefined)
              },
            )
          },
        },
        h(Composer.Field, {
          lines: true,
          'aria-label': group ? 'Group note' : 'Face note',
          placeholder: 'Add a clue or a question…',
          value: draft,
          onInput: (event) => setNote(event.currentTarget.value),
        }),
        h(
          Composer.Send,
          {
            type: 'submit',
            disabled: busy || draft.trim() === (noted?.face_note?.text ?? ''),
          },
          unassigned ? 'Leave unknown and save note' : 'Save note',
        ),
      ),
    ),
  )
}
