import { h } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { AppShell, Button, Card, Modal } from '@yaks/ui/parts'
import { useRows } from '@yaks/ux'
import {
  asideFaces,
  compareFaces,
  editFaceTags,
  faceFinds,
  faceNote,
  faces,
  faceSuggestions,
  fillPortrait,
  groupTransfer,
  rejectTag,
  useReviewFaces,
} from '@yaks/ux/face-tagger'
import { citeName } from './face-clues.js'
import {
  Avatar,
  crop,
  FaceAction,
  FaceEditor,
  similarity,
} from './face-editor.js'
import { PhotoDetails } from './photo-details.js'
import { ReviewBar } from './face-review.js'

const message = (err) => err instanceof Error ? err.message : String(err)

const boxStyle = ({ x, y, w, h }) => ({
  left: x * 100 + '%',
  top: y * 100 + '%',
  width: w * 100 + '%',
  height: h * 100 + '%',
})

function FaceStrip({ rows, api, pick, selected, label, title }) {
  const strip = useRef(null)
  useEffect(() => {
    const chosen = strip.current?.querySelector('[aria-current=true]')
    chosen?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [selected])
  return h(
    'div',
    {
      className: 'FaceReview_Strip',
      role: 'group',
      'aria-label': title,
      ref: strip,
    },
    rows.map((row, i) =>
      h(
        Button,
        {
          type: 'button',
          className: 'FaceReview_Tile',
          key: row.entity.eid,
          'aria-current': row.entity.eid === selected ? 'true' : undefined,
          'aria-label': title === 'People in this photo'
            ? 'Face ' + (i + 1) + ' · ' + label(row)
            : label(row),
          onClick: () => pick(row.entity.eid),
          title: label(row),
          'data-tip': label(row),
        },
        h(Avatar, { src: crop(api, row) }),
        h('span', { className: 'FaceReview_TileName' }, label(row)),
      )
    ),
  )
}

function NotableFinds({ photo, options, markedAt }) {
  const [finds, show] = useState([])
  const [issue, report] = useState('')
  const [latest] = useRows(
    options.store,
    '.face .face_embedded ?updated .order=-updated.at .limit=1',
  )
  useEffect(() => {
    if (!markedAt || !latest) return
    const abort = new AbortController()
    faceFinds(options.api, photo, abort.signal).then((answer) => {
      if (abort.signal.aborted) return
      show(answer)
      report('')
    }).catch((error) => {
      if (!abort.signal.aborted) report(message(error))
    })
    return () => abort.abort()
  }, [options.api, photo, markedAt, latest?.updated?.at])
  if (issue) return h('p', { role: 'status' }, issue)
  if (!finds.length) return null
  return h(
    'section',
    { className: 'FaceReview_Finds', 'aria-label': 'Notable finds' },
    h('strong', null, 'Notable finds'),
    h(
      'ul',
      null,
      finds.map(({ face, person, photo }) => {
        const title = options.title(photo)
        const named = person && options.person(person)
        return h(
          'li',
          { key: person ?? face },
          h(
            Button,
            {
              type: 'button',
              onClick: () => options.openPhoto(photo),
            },
            named
              ? `Possible match for ${options.name(named)} · ${title}`
              : `Possible match in ${title}`,
          ),
        )
      }),
    ),
  )
}

export function FaceWorkspace(
  {
    options,
    photo,
    review,
    anchorPerson,
    back,
    closeReview,
    archive,
    status,
    say,
  },
) {
  const [selection, select] = useState()
  const selected = review ? review.face : selection
  const queue = review?.queue
  const [busy, setBusy] = useState(false)
  const writing = useRef(false)
  const [undo, offerUndo] = useState()
  const [comparison, showComparison] = useState()
  const [imageUrl, setImageUrl] = useState(photo.url)
  const [aspect, setAspect] = useState()
  const [missing, setMissing] = useState(false)
  const [details, setDetails] = useState(() =>
    matchMedia('(min-width: 840px)').matches
  )
  const trigger = useRef(null)
  const swipe = useRef(null)
  const detections = useRows(options.store, photo.eid ? faces(photo.eid) : '')
  const originals = [
    ...new Set(
      detections.flatMap((row) =>
        row.face_copy ? [row.face_copy.original] : []
      ),
    ),
  ]
  const shared = useRows(
    options.store,
    originals.length
      ? `.entity.eid=${originals.join(',')} .face ?identified ?face_embedded`
      : '',
  )
  const byOriginal = new Map(shared.map((row) => [row.entity.eid, row]))
  const rows = detections.map((row) => {
    const original = row.face_copy && byOriginal.get(row.face_copy.original)
    return original
      ? {
        ...row,
        identified: original.identified,
        face_embedded: original.face_embedded,
      }
      : row
  })
  const [scan] = useRows(
    options.store,
    photo.eid
      ? `.entity.eid=${photo.eid} ?photo_scanned ?face_import ?faces_set_aside`
      : '',
  )
  const aside = !!scan?.faces_set_aside
  const active = options.writable && !aside && aspect
    ? rows.find((row) => row.entity.eid === selected)
    : undefined
  const targetFace = active?.face_copy?.original ?? selected
  const person = active?.identified?.person
  const unknown = person && !options.person(person)
  const [held] = useRows(
    options.store,
    unknown ? `.entity.eid=${person} ?face_group` : '',
  )
  const group = held?.face_group && person
  const members = useRows(
    options.store,
    group
      ? `.face .identified.person=${group} .fields=face.photo,identified.person`
      : '',
  )
  const model = active?.face_embedded?.model
  useEffect(() => {
    if (!selected || !model) return
    const abort = new AbortController()
    compareFaces(options.api, targetFace, abort.signal).then((answer) => {
      if (!abort.signal.aborted) showComparison({ selected, person, ...answer })
    }).catch((error) => {
      if (!abort.signal.aborted) {
        showComparison({ selected, person, error: message(error) })
      }
    })
    return () => abort.abort()
  }, [selected, targetFace, model, person])
  const label = (row) => {
    const named = options.person(row.identified?.person)
    return named
      ? options.name(named)
      : row.identified
      ? 'Unnamed group'
      : 'Unidentified'
  }
  const editing = missing ? undefined : active
  const pick = (eid) => {
    if (busy) return
    if (review) review.pick(eid)
    else select(eid)
    say('')
  }
  const close = () => {
    pick(undefined)
    trigger.current?.focus({ preventScroll: true })
  }
  const next = (direction, unnamed) => {
    if (aside) return
    const index = rows.findIndex((row) => row.entity.eid === selected)
    const start = index < 0 ? direction > 0 ? -1 : 0 : index
    for (let i = 1; i <= rows.length; i++) {
      const row = rows[(start + rows.length + direction * i) % rows.length]
      if (row.entity.eid !== selected && (!unnamed || !row.identified)) {
        return row.entity.eid
      }
    }
  }
  const navigate = (direction, unnamed) => {
    if (queue) {
      const move = direction < 0 ? queue.previous : queue.next
      move?.()
      return !!move
    }
    const target = next(direction, unnamed)
    if (target) pick(target)
    return !!target
  }
  const run = async (act) => {
    if (writing.current) return
    writing.current = true
    setBusy(true)
    say('')
    try {
      await act()
      return true
    } catch (error) {
      say(message(error))
    } finally {
      setBusy(false)
      writing.current = false
    }
  }
  const changed = (write, saved) =>
    run(async () => {
      const inverse = await write()
      offerUndo(() => () =>
        run(async () => {
          await inverse()
          offerUndo(undefined)
          say('Change undone.')
        })
      )
      say(saved)
    })
  const transfer = (target, extra = []) => {
    const { patch, inverse } = groupTransfer(
      group,
      target,
      held.face_group.touched,
    )
    return editFaceTags(
      options.store,
      members.map(({ entity }) => ({
        face: entity.eid,
        before: group,
        after: target,
      })),
      [patch, ...extra],
      [inverse],
    )
  }
  const save = (target, newName, clue) => {
    if (unknown && !held || group && !members.length) return
    const name = newName ?? options.name(options.person(target))
    const citation = clue &&
      { ...citeName(targetFace, clue), entity: { eid: crypto.randomUUID() } }
    const extra = [
      ...newName
        ? [{ entity: { eid: target }, ...options.createPerson(newName) }]
        : [],
      ...citation ? [citation] : [],
    ]
    return changed(
      async () => {
        const reverse = group
          ? await transfer(target, extra)
          : await editFaceTags(options.store, [{
            face: targetFace,
            before: person,
            after: target,
          }], extra)
        let undoPortrait
        try {
          undoPortrait = await fillPortrait(
            options.store,
            target,
            options.portrait,
          )
        } catch (error) {
          globalThis.reportError?.(error)
        }
        return () =>
          reverse([
            ...undoPortrait ? [undoPortrait] : [],
            ...citation ? [{ entity: citation.entity, $delete: true }] : [],
          ])
      },
      group
        ? 'Tagged ' + members.length + ' faces as ' + name + '.'
        : 'Tagged this face as ' + name + '.',
    )
  }
  const reject = async (face, target) => {
    await rejectTag(options.store, { face, person: target })
    say('Suggestion dismissed.')
  }
  const combine = (match) => {
    if (match.kind === 'group') {
      return group
        ? changed(() => transfer(match.person), 'Groups merged.')
        : changed(() =>
          editFaceTags(options.store, [
            { face: targetFace, after: match.person },
          ]), 'Added this face to the unnamed group.')
    }
    const target = group ?? crypto.randomUUID()
    return changed(
      () =>
        editFaceTags(
          options.store,
          [
            ...group ? [] : [{ face: targetFace, after: target }],
            { face: match.face, after: target },
          ],
          group
            ? []
            : [{ entity: { eid: target }, face_group: { sample: targetFace } }],
        ),
      group
        ? 'Added the comparison face to the group.'
        : 'Grouped two faces without a name.',
    )
  }
  const untag = () =>
    changed(
      () => editFaceTags(options.store, [{ face: targetFace, before: person }]),
      group
        ? 'Split this face from the group.'
        : 'Removed the name from this face.',
    )
  const saveNote = (id, text, before) =>
    changed(async () => {
      await options.store.apply([faceNote(id, text, before)])
      return () => options.store.apply([faceNote(id, before ?? '', text)])
    }, text ? 'Note saved.' : 'Note removed.')
  const keys = (event) => {
    if (event.defaultPrevented) return
    if (event.key === 'Escape' && selected && !busy) {
      event.preventDefault()
      close()
    } else if (
      ['ArrowLeft', 'ArrowRight'].includes(event.key) && !busy &&
      !event.target.closest(
        'input, textarea, [contenteditable=true], .FaceReview_ClueBoard',
      )
    ) {
      const direction = event.key === 'ArrowLeft' ? -1 : 1
      if (
        selected || review ? navigate(direction, true) : archive.move(direction)
      ) event.preventDefault()
    }
  }
  const copy = () =>
    run(async () => {
      await navigator.clipboard.writeText(location.href)
      say('Photo link copied')
    })
  const swipeStart = (event) => {
    if (
      event.pointerType === 'touch' &&
      !event.target.closest('button, input, a, .FaceReview_ClueBoard')
    ) {
      swipe.current = { x: event.clientX, y: event.clientY }
    }
  }
  const swipeEnd = (event) => {
    const start = swipe.current
    swipe.current = null
    if (!start || busy) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      const direction = dx > 0 ? -1 : 1
      if (review) navigate(direction, false)
      else archive.move(direction)
    }
  }
  const setAside = photo.eid && options.writable && h(Button, {
    type: 'button',
    onClick: () => {
      if (!review) select(undefined)
      say('')
      void options.store.apply([asideFaces(photo.eid, !aside)])
        .catch((error) => say(message(error)))
    },
  }, aside ? 'Restore faces' : 'Set aside faces')
  const faceIndex = rows.findIndex((row) => row.entity.eid === selected)
  const step = (direction) =>
    next(direction, false) ? () => navigate(direction, false) : null
  const scanStatus = aside
    ? 'Faces set aside'
    : rows.length || scan?.photo_scanned
    ? rows.length + (rows.length === 1 ? ' face' : ' faces')
    : scan?.face_import
    ? 'Finding faces…'
    : photo.eid
    ? 'Waiting for photo scan'
    : ''
  const actions = h(
    'div',
    {
      className: 'FaceReview_Actions',
      role: 'group',
      'aria-label': 'Photo actions',
    },
    h(FaceAction, {
      icon: 'left',
      label: 'Previous photo',
      disabled: busy || !archive.previous,
      onClick: () => archive.move(-1),
    }),
    h(FaceAction, {
      icon: 'right',
      label: 'Next photo',
      disabled: busy || !archive.next,
      onClick: () => archive.move(1),
    }),
    h(FaceAction, {
      icon: 'info',
      label: details ? 'Hide photo details' : 'Show photo details',
      disabled: !!editing,
      'aria-pressed': details,
      onClick: () => setDetails(!details),
    }),
    archive.act && options.writable && h(FaceAction, {
      icon: 'edit',
      label: 'Edit photo',
      onClick: () => archive.act(archive.edit),
    }),
    archive.act && options.writable && h(FaceAction, {
      icon: 'link',
      label: 'Link a person to the photo',
      onClick: () => archive.act(archive.link),
    }),
    h(FaceAction, {
      icon: 'share',
      label: 'Copy photo link',
      onClick: copy,
    }),
    !review && setAside,
  )
  const faceActions = review && h(ReviewBar, {
    face: !aside && faceIndex >= 0
      ? 'Face ' + (faceIndex + 1) + ' of ' + rows.length
      : undefined,
    left: queue ? queue.left : undefined,
    previous: busy ? null : queue ? queue.previous : step(-1),
    next: busy ? null : queue ? queue.next : step(1),
    skip: queue ? (busy ? null : queue.skip) : undefined,
    setAside,
  })
  return h(
    AppShell,
    { mod: 'fill', className: 'FaceReview_Workspace', onKeyDown: keys },
    h(Modal.Head, {
      title: photo.alt || 'Photo',
      subtitle: h('small', { className: 'FaceReview_Meta' }, scanStatus),
      className: 'FaceReview_Head',
      'data-yak-kit': '',
      leading: back && h(FaceAction, {
        icon: 'back',
        label: anchorPerson ? 'Back to person suggestions' : 'Back to document',
        onClick: back,
      }),
      close: { onClick: closeReview },
      actions: [actions, faceActions],
    }),
    h(
      AppShell.Body,
      {
        className: 'FaceReview_Body',
        'data-identifying': editing ? '' : undefined,
      },
      h(
        AppShell.Canvas,
        {
          className: 'FaceReview_Canvas',
          'aria-label': 'Photo canvas',
          onPointerDown: swipeStart,
          onPointerUp: swipeEnd,
          onPointerCancel: () => {
            swipe.current = null
          },
        },
        h(
          'div',
          { className: 'FaceReview_Stage' },
          missing || !imageUrl
            ? h(
              'p',
              { className: 'FaceReview_Status', role: 'status' },
              missing
                ? 'This image could not be displayed.'
                : 'This record has no image.',
            )
            : h(
              'div',
              {
                className: 'FaceReview_Image',
                style: aspect && { '--face-aspect': aspect },
              },
              h('img', {
                src: imageUrl,
                alt: photo.alt ?? '',
                className: 'FaceReview_Photo',
                onLoad: ({ currentTarget: img }) => {
                  setAspect(img.naturalWidth / img.naturalHeight)
                },
                onError: () => {
                  if (photo.fallback && imageUrl !== photo.fallback) {
                    setImageUrl(photo.fallback)
                  } else setMissing(true)
                },
              }),
              !aside && aspect && rows.map((row, i) =>
                h(
                  'button',
                  {
                    key: row.entity.eid,
                    type: 'button',
                    className: 'FaceReview_Box',
                    style: boxStyle(row.face.box),
                    title: label(row),
                    'data-tip': label(row),
                    'aria-label': 'Face ' + (i + 1) + ' · ' + label(row),
                    'aria-pressed': selected === row.entity.eid,
                    'data-named': row.identified ? '' : undefined,
                    ref: selected === row.entity.eid ? trigger : undefined,
                    onClick: () => pick(row.entity.eid),
                  },
                  h(
                    'span',
                    { className: 'FaceReview_BoxLabel' },
                    row.identified ? label(row) : '?',
                  ),
                )
              ),
            ),
          !editing && status && h('p', {
            className: 'FaceReview_Status',
            role: 'status',
          }, status),
        ),
      ),
      editing && h(FaceEditor, {
        key: editing.entity.eid,
        options,
        active: editing,
        namePhoto: editing.face_copy && byOriginal.get(targetFace)?.face?.photo,
        photo,
        rows,
        group,
        members,
        anchor: anchorPerson,
        comparison:
          comparison?.selected === selected && comparison.person === person
            ? comparison
            : undefined,
        person: editing.identified && label(editing),
        run,
        busy,
        save,
        reject,
        close,
        untag,
        combine,
        status,
        undo,
        saveNote,
        navigate: back && anchorPerson ? back : navigate,
      }),
      details && !editing &&
        h(PhotoDetails, { archive, options, faces: rows, photo }),
    ),
    aside && options.writable && h(NotableFinds, {
      photo: photo.eid,
      options,
      markedAt: scan.faces_set_aside.at,
    }),
    !aside && rows.length > 0 &&
      h(FaceStrip, {
        rows,
        api: options.api,
        selected,
        pick,
        label,
        title: 'People in this photo',
      }),
  )
}

export function PersonSuggestions({ options, person, open, close }) {
  const [result, setResult] = useState(null)
  useEffect(() => {
    const abort = new AbortController()
    faceSuggestions(options.api, { person, grouped: true }, abort.signal).then(
      (found) => {
        if (!abort.signal.aborted) setResult({ found })
      },
    ).catch((error) => {
      if (!abort.signal.aborted) setResult({ error: message(error) })
    })
    return () => abort.abort()
  }, [person, options])

  const ids = (result?.found ?? []).map(({ face }) => face)
  const rows = useReviewFaces(
    options.store,
    ids.length
      ? `.entity.eid=${ids.join(',')} .face ?portrait ?identified`
      : '',
  )
  const by = new Map(rows.map((row) => [row.entity.eid, row]))
  const ranked = (result?.found ?? []).filter(({ face }) => by.has(face))

  return h(
    AppShell,
    { mod: 'fill', className: 'FaceReview_Workspace' },
    h(Modal.Head, {
      title: options.name(options.person(person)),
      subtitle: h(
        'small',
        { className: 'FaceReview_Meta' },
        'Suggested photos',
      ),
      className: 'FaceReview_Head',
      'data-yak-kit': '',
      close: { onClick: close },
    }),
    h(
      'div',
      { className: 'FaceReview_Collection' },
      ranked.map(({ face, score }) => {
        const row = by.get(face)
        return h(
          Card.Frame,
          {
            as: 'div',
            key: face,
            className: 'FaceReview_Card',
          },
          h(
            Button,
            {
              type: 'button',
              className: 'FaceReview_Candidate',
              onClick: () => open(row),
            },
            h(Avatar, { src: crop(options.api, row) }),
            h(
              'span',
              null,
              options.title(row.face.photo),
              h('small', null, similarity(score)),
            ),
          ),
        )
      }),
      !ranked.length && h(
        'p',
        { role: 'status' },
        result
          ? result.error ?? 'No suggested photos.'
          : 'Looking for matching photos…',
      ),
    ),
  )
}
