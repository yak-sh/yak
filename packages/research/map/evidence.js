import { Notice } from '@yaks/ui/parts'
import { h } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { nameOf } from './model.js'
import { readRecord } from './store.js'

export let useRead = (read, from) => {
  let [state, set] = useState({})
  useEffect(() => {
    let current = true
    read().then((value) => {
      if (current) set({ value })
    }).catch((error) => {
      if (current) set({ error: error.message })
      if (error.status == null) globalThis.reportError(error)
    })
    return () => {
      current = false
    }
  }, from)
  return state
}

let note = (text) => text && h('p', { class: 'ArchiveMap_Note' }, text)

let recordLink = (row, href, title) => {
  let to = row && href(row)
  return to && h('a', { href: to }, title ?? nameOf(row))
}

let original = (row, files) => {
  let file = row?.genealogy_document?.file
  if (/^[a-f0-9]{64}$/i.test(file ?? '')) {
    return h('a', { href: new URL(file, files).href }, 'Open original')
  }
}

let Evidence = ({ app, entry, href, files }) => {
  let { value, error } = useRead(() => readRecord(app, entry), [app, entry.id])
  if (error) return h(Notice, { mod: 'negative', role: 'alert' }, error)
  if (!value) return h('p', { role: 'status' }, 'Opening record…')
  let { record, subject, sources } = value
  let event = record?.genealogy_event
  let fact = record?.ancestor_fact
  return h(
    'div',
    { class: 'ArchiveMap_Evidence' },
    note(record?.doc?.body || event?.detail || (fact && fact.value)),
    (event?.certainty || fact?.confidence) &&
      note(event?.certainty || fact?.confidence),
    h(
      'div',
      { class: 'ArchiveMap_Links' },
      recordLink(subject, href),
      subject?.entity.eid !== record?.entity.eid &&
        recordLink(record, href, 'Open archive record'),
      original(record, files),
    ),
    sources.length
      ? h(
        'ul',
        { class: 'ArchiveMap_Sources' },
        sources.map((source, i) =>
          h(
            'li',
            { key: i },
            recordLink(source.row, href) || nameOf(source.row),
            source.locator && ' · ' + source.locator,
            source.stance && ' · ' + source.stance,
            source.note && note(source.note),
          )
        ),
      )
      : h('p', {}, 'No separate citation recorded.'),
  )
}

export let PlaceDetails = ({ app, group, people, href, files }) => {
  let row = group.row
  let parent = row?.research_place?.parent
  return h(
    'section',
    { class: 'ArchiveMap_Evidence' },
    row &&
      h(
        'details',
        { open: group.entries.length === 0 },
        h('summary', {}, 'Place record and sources'),
        h(RecordBody, { app, entry: { id: group.id, row }, href, files }),
      ),
    parent &&
      h(
        'p',
        {},
        recordLink(
          {
            entity: { eid: typeof parent === 'string' ? parent : parent.eid },
            research_place: {},
          },
          href,
          'Open surrounding place',
        ),
      ),
    group.entries.map((entry) => {
      let person = people.get(entry.subject)
      let label = [entry.label, person && nameOf(person)].filter(Boolean).join(
        ' · ',
      )
      let date = [entry.from, entry.to].filter(Boolean).join(' – ')
      return h(
        'details',
        {
          key: entry.id,
          class: 'ArchiveMap_Record',
          open: group.entries.length === 1,
        },
        h('summary', {}, label || 'Archive record', date && ' · ' + date),
        h(RecordBody, { app, entry, href, files }),
      )
    }),
  )
}

let RecordBody = (props) => {
  let [opened, open] = useState(false)
  let root = useRef(null)
  useEffect(() => {
    let details = root.current.parentElement
    let toggle = () => {
      if (details.open) open(true)
    }
    details.addEventListener('toggle', toggle)
    toggle()
    return () => details.removeEventListener('toggle', toggle)
  }, [])
  return h('div', { ref: root }, opened && h(Evidence, props))
}

export let overlaySource = (href) => ({ row }) =>
  recordLink(row, href, 'Map source record')
