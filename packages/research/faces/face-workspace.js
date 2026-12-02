import { h } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { AppShell, Button, Card, Modal } from '@yaks/ui/parts'
import { useRows } from '@yaks/ux'
import {
  asideFaces,
  confirmGroup,
  confirmTags,
  faceFinds,
  faces,
  faceSuggestions,
  fillPortrait,
  mergeGroup,
  rejectTag,
  removeTag,
  useReviewFaces,
} from '@yaks/ux/face-tagger'
import { Avatar, crop, FaceAction, FaceEditor } from './face-editor.js'
import { PhotoDetails } from './photo-details.js'

const message = (err) => err instanceof Error ? err.message : String(err)

const boxStyle = ({ x, y, w, h }) => ({
  left: x * 100 + '%',
  top: y * 100 + '%',
  width: w * 100 + '%',
  height: h * 100 + '%',
})

function position(canvas, image, panel, box) {
  const area = canvas.getBoundingClientRect()
  const photo = image.getBoundingClientRect()
  const center = photo.left - area.left + (box.x + box.w / 2) * photo.width
  const top = photo.top - area.top + box.y * photo.height
  const bottom = top + box.h * photo.height
  const width = panel.offsetWidth
  const height = panel.offsetHeight
  const gutter = 12
  const edge = center - width / 2
  const below = bottom + gutter
  const above = top - height - gutter
  const y = below + height < area.height
    ? below
    : above >= gutter
    ? above
    : area.height - bottom > top
    ? below
    : above
  panel.style.setProperty(
    '--face-editor-left',
    Math.max(gutter, Math.min(edge, area.width - width - gutter)) + 'px',
  )
  panel.style.setProperty(
    '--face-editor-top',
    Math.max(gutter, Math.min(y, area.height - height - gutter)) + 'px',
  )
}

function usePosition(canvas, image, panel, active) {
  useLayoutEffect(() => {
    if (!active || !panel.current || !image.current || !canvas.current) return
    const rect = active.face.box
    const sync = () =>
      position(canvas.current, image.current, panel.current, rect)
    const observer = new ResizeObserver(sync)
    for (const element of [canvas.current, image.current, panel.current]) {
      observer.observe(element)
    }
    sync()
    return () => observer.disconnect()
  }, [active?.entity.eid])
}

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
    firstFace,
    anchorPerson,
    afterReview,
    back,
    close: closeReview,
    archive,
  },
) {
  const [selected, select] = useState(firstFace)
  const currentFace = useRef(selected)
  currentFace.current = selected
  useEffect(() => () => {
    currentFace.current = undefined
  }, [])
  const [busy, setBusy] = useState(false)
  const [status, say] = useState('')
  const [imageUrl, setImageUrl] = useState(photo.url)
  const [aspect, setAspect] = useState()
  const [missing, setMissing] = useState(false)
  const [details, setDetails] = useState(() =>
    !!archive && matchMedia('(min-width: 840px)').matches
  )
  const canvas = useRef(null)
  const image = useRef(null)
  const panel = useRef(null)
  const trigger = useRef(null)
  const swipe = useRef(null)
  const rows = useRows(options.store, photo.eid ? faces(photo.eid) : '')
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
  const person = active?.identified?.person
  const unknown = person && !options.person(person)
  const [held] = useRows(
    options.store,
    unknown ? `.entity.eid=${person} ?face_group` : '',
  )
  const group = held?.face_group && person
  const label = (row) => {
    const named = options.person(row.identified?.person)
    return named
      ? options.name(named)
      : row.identified
      ? 'Unnamed person'
      : 'Unnamed'
  }
  const editing = missing ? undefined : active
  usePosition(canvas, image, panel, editing)
  const pick = (eid) => {
    if (busy) return
    select(eid)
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
    const target = next(direction, unnamed)
    if (target) pick(target)
    return !!target
  }
  const run = async (act) => {
    if (busy) return
    setBusy(true)
    say('')
    try {
      await act()
    } catch (error) {
      say(message(error))
    } finally {
      setBusy(false)
    }
  }
  const changed = async (write, saved, after) => {
    say('')
    try {
      await write()
    } catch (error) {
      say(message(error))
      return
    }
    say(saved)
    try {
      await after?.()
    } catch (error) {
      say('Tag saved. ' + message(error))
    }
  }
  const save = (target, newName) => {
    if (busy || unknown && !held) return
    const write = () =>
      group
        ? mergeGroup(
          options.store,
          group,
          target,
          newName && options.createPerson(newName),
          rows.filter((row) => row.identified?.person === group)
            .map((row) => row.entity.eid),
        )
        : confirmTags(options.store, [{ face: selected, person: target }])
    const saving = changed(write, 'Tag saved', () => {
      if (anchorPerson && currentFace.current === selected) {
        afterReview(selected)
      }
      if (newName || options.person(target)) {
        return fillPortrait(options.store, target, options.portrait)
      }
    })
    if (!anchorPerson) select(next(1, true))
    return saving
  }
  const reject = async (face, target) => {
    await rejectTag(options.store, { face, person: target })
    if (target === anchorPerson) afterReview(face)
    say('Suggestion dismissed')
  }
  const groupFaces = (similar) =>
    changed(
      () =>
        group
          ? confirmTags(
            options.store,
            similar.map((face) => ({ face, person: group })),
          )
          : confirmGroup(options.store, [selected, ...similar]),
      'Unnamed person saved',
    )
  const untag = () =>
    changed(() => removeTag(options.store, selected), 'Tag removed')
  const keys = (event) => {
    if (event.defaultPrevented) return
    if (event.key === 'Escape' && selected && !busy) {
      event.preventDefault()
      close()
    } else if (['ArrowLeft', 'ArrowRight'].includes(event.key) && !busy) {
      const direction = event.key === 'ArrowLeft' ? -1 : 1
      if (
        selected || !archive
          ? navigate(direction, true)
          : archive.move(direction)
      ) event.preventDefault()
    }
  }
  const turn = (direction) =>
    archive ? archive.move(direction) : navigate(direction, false)
  const copy = () =>
    run(async () => {
      await navigator.clipboard.writeText(location.href)
      say('Photo link copied')
    })
  const swipeStart = (event) => {
    if (
      archive && event.pointerType === 'touch' &&
      !event.target.closest('button, input, a, .FaceReview_Popover')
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
      archive.move(dx > 0 ? -1 : 1)
    }
  }
  const scanStatus = aside
    ? 'Faces set aside'
    : rows.length || scan?.photo_scanned
    ? rows.length + (rows.length === 1 ? ' face' : ' faces')
    : scan?.face_import
    ? 'Finding faces…'
    : photo.eid
    ? 'Waiting for photo scan'
    : ''
  return h(
    AppShell,
    { mod: 'fill', className: 'FaceReview_Workspace', onKeyDown: keys },
    h(
      'div',
      { className: 'FaceReview_Header' },
      h(Modal.Head, {
        title: photo.alt || 'Photo',
        subtitle: h('small', { className: 'FaceReview_Meta' }, scanStatus),
        className: 'FaceReview_Head',
        close: { onClick: closeReview },
        leading: back && h(FaceAction, {
          icon: 'back',
          label: 'Back to person suggestions',
          onClick: back,
        }),
      }),
      h(
        AppShell.Bar,
        {
          as: 'div',
          className: 'FaceReview_Bar',
          'data-archive': archive ? '' : undefined,
        },
        h(FaceAction, {
          icon: 'left',
          label: archive ? 'Previous photo' : 'Previous face',
          disabled: busy || (archive ? !archive.previous : !next(-1, false)),
          onClick: () => turn(-1),
        }),
        h(FaceAction, {
          icon: 'right',
          label: archive ? 'Next photo' : 'Next face',
          disabled: busy || (archive ? !archive.next : !next(1, false)),
          onClick: () => turn(1),
        }),
        h(
          'div',
          { className: 'FaceReview_Actions' },
          archive && h(FaceAction, {
            icon: 'info',
            label: details ? 'Hide photo details' : 'Show photo details',
            'aria-pressed': details,
            onClick: () => setDetails(!details),
          }),
          archive && options.writable && h(FaceAction, {
            icon: 'edit',
            label: 'Edit photo',
            onClick: () => archive.act('photoedit'),
          }),
          archive && options.writable && h(FaceAction, {
            icon: 'link',
            label: 'Link a person to the photo',
            onClick: () => archive.act('photolink'),
          }),
          archive &&
            h(FaceAction, {
              icon: 'share',
              label: 'Copy photo link',
              onClick: copy,
            }),
          photo.eid && options.writable && h(Button, {
            type: 'button',
            className: 'FaceReview_SetAside',
            onClick: () => {
              select(undefined)
              say('')
              void options.store.apply([asideFaces(photo.eid, !aside)])
                .catch((error) => say(message(error)))
            },
          }, aside ? 'Restore faces' : 'Set aside faces'),
        ),
      ),
    ),
    h(
      AppShell.Body,
      { className: 'FaceReview_Body' },
      h(
        AppShell.Canvas,
        {
          className: 'FaceReview_Canvas',
          elRef: canvas,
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
                ref: image,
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
          status && h('p', {
            className: 'FaceReview_Status',
            role: 'status',
          }, status),
        ),
        editing && h(FaceEditor, {
          key: editing.entity.eid,
          options,
          active: editing,
          photo,
          group,
          anchor: anchorPerson,
          panel,
          person: editing.identified && label(editing),
          run,
          busy,
          save,
          reject,
          navigate,
          close,
          untag,
          groupFaces,
        }),
      ),
      archive && details &&
        h(PhotoDetails, {
          archive,
          options,
          faces: rows,
          photo,
          close: closeReview,
        }),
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
  const [handled, setHandled] = useState([])
  const [status, say] = useState('')
  useEffect(() => {
    const abort = new AbortController()
    faceSuggestions(options.api, { person }, abort.signal).then((found) => {
      if (!abort.signal.aborted) setResult({ found })
    }).catch((error) => {
      if (!abort.signal.aborted) setResult({ error: message(error) })
    })
    return () => abort.abort()
  }, [person, options])
  const ids = (result?.found ?? []).map(({ face }) => face).filter((face) =>
    !handled.includes(face)
  )
  const rows = useReviewFaces(
    options.store,
    ids.length
      ? `.entity.eid=${ids.join(',')} .face ?portrait !identified`
      : '',
  )
  const ranked = ids.flatMap((id) =>
    rows.filter((row) => row.entity.eid === id)
  )
  const review = async (face, accept) => {
    setHandled((rows) => [...rows, face])
    say('')
    try {
      if (accept) await confirmTags(options.store, [{ face, person }])
      else await rejectTag(options.store, { face, person })
      say(accept ? 'Tag saved' : 'Suggestion dismissed')
    } catch (error) {
      setHandled((rows) => rows.filter((id) => id !== face))
      say(message(error))
      return
    }
    if (accept) {
      await fillPortrait(options.store, person, options.portrait)
        .catch((error) => say('Tag saved. ' + message(error)))
    }
  }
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
      close: { onClick: close },
    }),
    h(
      'div',
      { className: 'FaceReview_Collection' },
      ranked.map((row) =>
        h(
          Card.Frame,
          { as: 'div', key: row.entity.eid, className: 'FaceReview_Card' },
          h(
            Button,
            {
              type: 'button',
              className: 'FaceReview_Candidate',
              onClick: () => open(row),
            },
            h(Avatar, { src: crop(options.api, row) }),
            options.title(row.face.photo),
          ),
          h(
            'div',
            { className: 'FaceReview_CardActions' },
            h(FaceAction, {
              icon: 'check',
              label: 'Confirm match',
              onClick: () => review(row.entity.eid, true),
            }),
            h(FaceAction, {
              icon: 'cross',
              label: 'Reject match',
              onClick: () => review(row.entity.eid, false),
            }),
          ),
        )
      ),
      !ranked.length && h(
        'p',
        { role: 'status' },
        result
          ? result.error ?? 'No suggested photos.'
          : 'Looking for matching photos…',
      ),
    ),
    status &&
      h('p', { className: 'FaceReview_Status', role: 'status' }, status),
  )
}
