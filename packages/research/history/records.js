import { fields, kinds } from '@yaks/data-editor'
import { drawForm } from '@yaks/data-editor/form'
import { Button, Notice, Rows } from '@yaks/ui/parts'
import { useRows } from '@yaks/ux'
import { h } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { personLink } from './person-link.js'

let names = {
  history_topic: 'Topics',
  history_topic_subject: 'Topic links',
  history_organization: 'Organizations',
  history_event: 'Events',
  history_membership: 'Memberships',
  history_participation: 'Event participants',
  research_place: 'Places',
  research_place_record: 'Place records',
  genealogy_event: 'Genealogy events',
  ancestor_fact: 'Person facts',
  ancestor_fact_citation: 'Person fact citations',
  ancestor_person: 'People',
  kinship: 'Family relationships',
  relationship_case: 'Relationship cases',
  kinship_evidence: 'Relationship evidence',
  genealogy_source: 'Sources',
  genealogy_lead: 'Research leads',
  research_log: 'Research notes',
  genealogy_document: 'Documents',
  genealogy_document_text: 'Transcriptions and translations',
  genealogy_document_annotation: 'Document annotations',
  genealogy_photo: 'Photographs',
  photo_subject: 'People in photographs',
  document_subject: 'People in documents',
  research_citation: 'Citations',
}

export let records = (defs) =>
  kinds(defs).filter((k) => k.name in names).map((k) => ({
    ...k,
    label: names[k.name],
    fields: k.name === 'genealogy_document' && defs.historical_map
      ? [
        ...k.fields,
        ...fields('historical_map', defs.historical_map).filter((f) =>
          f.comp === 'historical_map'
        ),
      ]
      : k.fields,
  })).sort((a, b) => a.label.localeCompare(b.label))

export let eidOf = (ref) => typeof ref == 'string' ? ref : ref?.eid

export let nameOf = (row) =>
  row.doc?.title ||
  [row.ancestor_person?.first, row.ancestor_person?.last].filter(Boolean)
    .join(' ') ||
  row.history_membership?.role ||
  row.history_participation?.role || row.entity.eid

export let href = (kind, eid) =>
  '#archive/' + kind + (eid ? '/' + encodeURIComponent(eid) : '')

let MAX = 500
let byTitle = (a, b) => nameOf(a).localeCompare(nameOf(b))
let personDates = (row) =>
  [row.ancestor_person?.born, row.ancestor_person?.died].filter(Boolean)
    .join(' – ')
export let dated = (row) => {
  let event = row.history_event
  return event ? [event.from, event.to].filter(Boolean).join(' – ') : ''
}

export let Listing = ({ app, kind, who }) => {
  let rows = useRows(app, kind.line + '&?doc&.limit=' + MAX)
  let [filter, setFilter] = useState('')
  let [refused, setRefused] = useState([])
  useEffect(() => {
    if (!app.outbox) return
    let update = () =>
      setRefused(
        app.outbox.pending().flatMap((entry) =>
          entry.state === 'refused'
            ? (entry.sent.image ?? []).map((
              row,
            ) => ({
              row,
              key: entry.key,
              message: entry.refusal?.message,
            }))
            : []
        ),
      )
    update()
    return app.outbox.onPending(update)
  }, [app])
  let shown = rows.filter((row) =>
    (nameOf(row) + ' ' + (row.doc?.body ?? '')).toLowerCase()
      .includes(filter.trim().toLowerCase())
  ).toSorted(byTitle)
  return h(
    'section',
    null,
    h(
      'div',
      { class: 'History_Actions' },
      who.writes &&
        h(
          Button,
          { as: 'a', href: href(kind.name, 'new'), mod: 'go' },
          'Add record',
        ),
      h('input', {
        class: 'Field',
        type: 'search',
        placeholder: 'Find a record',
        'aria-label': 'Find a record',
        value: filter,
        onInput: (e) => setFilter(e.currentTarget.value),
      }),
    ),
    shown.length
      ? h(
        Rows,
        { as: 'ul' },
        shown.map((row) =>
          h(
            Rows.Item,
            { as: 'li', key: row.entity.eid },
            h(
              Rows.Main,
              null,
              h(
                Rows.Name,
                { as: 'a', href: href(kind.name, row.entity.eid) },
                nameOf(row),
              ),
              h(Rows.Meta, null, dated(row) || personDates(row)),
            ),
          )
        ),
      )
      : h('p', {}, filter ? 'No matching records.' : 'No records yet.'),
    rows.length === MAX && h('p', {}, 'Showing up to ' + MAX + ' records.'),
    refused.map(({ row, key, message }) => {
      let eid = row.entity.eid
      let existing = rows.find((item) => item.entity.eid === eid)
      if (!existing && !row[kind.name]) return null
      return h(
        Notice,
        { key, mod: 'negative', role: 'alert' },
        h(
          'a',
          { href: href(kind.name, existing ? eid : 'new') },
          nameOf(existing ?? row),
        ),
        ' · ' + (message ?? 'The store refused this edit.'),
        h(
          Button,
          { mod: 'quiet', onClick: () => app.outbox.forget(key) },
          'Dismiss',
        ),
      )
    }),
  )
}

let originalField = (name) =>
  ({ genealogy_document: 'file', genealogy_photo: 'image' })[name]

let uploadId = /^[a-f0-9]{64}$/i
let legacyPath = /^(documents|photos)\/[\w./-]+$/

export let originalUrl = (value, archive, files) => {
  if (!value) return
  if (uploadId.test(value)) return new URL(value, files).href
  if (legacyPath.test(value) && !value.split('/').includes('..')) {
    return new URL(value, archive).href
  }
  if (value.startsWith('https://')) return value
}

let withOriginal = (kind, field, value) =>
  !field ? kind : ({
    ...kind,
    fields: kind.fields.map((f) =>
      f.comp == kind.name && f.prop == field
        ? {
          ...f,
          label: 'Original file',
          control: value && !uploadId.test(value) ? 'text' : 'file',
        }
        : f
    ),
  })

export let Edit = ({
  app,
  kind,
  eid,
  who,
  all,
  drafts,
  files,
  archive,
  go,
}) => {
  let root = useRef(null)
  let [profile, setProfile] = useState()
  let [problem, setProblem] = useState('')
  let [revision, redraw] = useState(0)
  useEffect(() => {
    let live = true
    let element = root.current
    let draw = async () => {
      let row = eid === 'new'
        ? undefined
        : (await app.query('id=' + eid + '&' + kind.line + '&*'))[0]
      if (eid !== 'new' && !row) {
        return setProblem('This record is unavailable.')
      }
      let field = originalField(kind.name)
      let value = field && row?.[kind.name]?.[field]
      let original = originalUrl(value, archive, files)
      let form = await drawForm({
        doc: element.ownerDocument,
        client: app,
        kinds: all,
        kind: withOriginal(kind, field, value),
        row,
        who,
        desk: drafts,
        files,
        done: () => go(href(kind.name)),
        refused: (message) => {
          if (live) setProblem(message)
        },
        redraw: () => redraw((n) => n + 1),
      })
      if (!live) return
      setProfile(
        kind.name === 'ancestor_person'
          ? personLink(row?.research_person_link)
          : undefined,
      )
      if (original && !uploadId.test(value)) {
        let link = element.ownerDocument.createElement('a')
        link.className = 'History_Original'
        link.href = original
        link.textContent = 'Open original'
        link.target = '_blank'
        link.rel = 'noopener'
        element.replaceChildren(link, form)
      } else element.replaceChildren(form)
    }
    draw().catch((e) => {
      if (live) setProblem(e.message)
      if (e.status == null) globalThis.reportError(e)
    })
    return () => {
      live = false
    }
  }, [app, kind, eid, who, all, drafts, files, archive, go, revision])
  return h(
    'section',
    null,
    h('p', null, h('a', { href: href(kind.name) }, kind.label)),
    profile &&
      h(
        'p',
        null,
        h('a', { href: profile, rel: 'noreferrer' }, 'Open family profile'),
      ),
    problem && h(Notice, { mod: 'negative', role: 'alert' }, problem),
    h('div', { ref: root }),
  )
}
