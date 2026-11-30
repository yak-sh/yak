import { AppShell, Body, Button, Card, Notice, Rows } from '@yaks/ui/parts'
import { useRows } from '@yaks/ux'
import { WorkQueue } from '@yaks/workflow/queue'
import { tasksQuery } from '@yaks/workflow/work'
import { h } from 'preact'
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { readHistoryMap } from './map/history.js'
import { ArchiveMap } from './map/view.js'
import {
  dated,
  Edit,
  eidOf,
  href,
  Listing,
  nameOf,
  records,
} from './records.js'

let eidPattern =
  /^(?:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}|[a-f0-9]{40,64})$/i

let useRoute = () => {
  let [route, setRoute] = useState(location.hash.slice(1) || 'topics')
  useEffect(() => {
    let change = () => setRoute(location.hash.slice(1) || 'topics')
    addEventListener('hashchange', change)
    return () => removeEventListener('hashchange', change)
  }, [])
  let go = useCallback((hash) => {
    if (location.hash !== hash) history.pushState(history.state, '', hash)
    setRoute(hash.slice(1))
  }, [])
  return { route: route.split('/'), go }
}

let SyncStatus = ({ app }) => {
  let element = useRef(null)
  useEffect(() => app.syncStatus?.(element.current), [app])
  return h('small', { ref: element, hidden: true })
}

let card = (title, action, body) =>
  h(
    Card,
    { as: 'section' },
    h(Card.Head, null, h(Card.Title, { as: 'h2' }, title), action),
    h(Body, null, body),
  )

let rowList = (rows, at, detail) =>
  h(
    Rows,
    { as: 'ul' },
    rows.map((row) =>
      h(
        Rows.Item,
        { as: 'li', key: row.entity.eid },
        h(
          Rows.Main,
          null,
          h(Rows.Name, { as: 'a', href: at(row) }, nameOf(row)),
          detail && h(Rows.Meta, null, detail(row)),
        ),
      )
    ),
  )

let Topics = ({ app, who }) => {
  let rows = useRows(app, '.history_topic&?doc&.order=doc.title&.limit=200')
  return card(
    'Topics',
    who.writes &&
      h(
        Button,
        { as: 'a', mod: 'go', href: href('history_topic', 'new') },
        'Add topic',
      ),
    rows.length ? rowList(rows, (row) => '#topics/' + row.entity.eid) : h(
      'p',
      {},
      'Add a topic for the place, group or subject you’re researching.',
    ),
  )
}

let Timeline = ({ app, who }) => {
  let rows = useRows(
    app,
    '.history_event&?doc&.order=history_event.from&.limit=500',
  )
  return card(
    'Timeline',
    who.writes &&
      h(
        Button,
        { as: 'a', mod: 'go', href: href('history_event', 'new') },
        'Add event',
      ),
    rows.length
      ? rowList(rows, (row) => href('history_event', row.entity.eid), dated)
      : h('p', {}, 'No events yet.'),
  )
}

let kindOf = (row, all) => all.find((kind) => row[kind.name])?.name

let recordAt = (row, all) =>
  row.task
    ? '#research/' + row.entity.eid
    : href(kindOf(row, all), row.entity.eid)

let TopicRecords = ({ app, all, ids }) => {
  let rows = useRows(app, '.entity.eid=' + ids.join(',') + '&*')
  let linked = rows.filter((row) => row.task || kindOf(row, all))
    .toSorted((a, b) => nameOf(a).localeCompare(nameOf(b)))
  return linked.length
    ? rowList(linked, (row) => recordAt(row, all), dated)
    : null
}

let Topic = ({ app, who, eid, all }) => {
  let [topic] = useRows(app, 'id=' + eid + '&.history_topic&?doc')
  let links = useRows(
    app,
    '.history_topic_subject.topic=' + eid + '&.limit=200',
  )
  let ids = [
    ...new Set(links.map((row) => eidOf(row.history_topic_subject.subject))),
  ]
    .filter((id) => id && eidPattern.test(id)).sort()
  if (!topic) return h('p', {}, 'This topic is unavailable.')
  return card(
    nameOf(topic),
    who.writes &&
      h(Button, { as: 'a', href: href('history_topic', eid) }, 'Edit topic'),
    [
      topic.doc?.body && h('p', { class: 'History_Summary' }, topic.doc.body),
      ids.length && h(TopicRecords, { app, all, ids }),
      who.writes &&
      h(
        'p',
        {},
        h('a', { href: href('history_topic_subject', 'new') }, 'Link a record'),
      ),
    ].filter(Boolean),
  )
}

let Archive = ({ all }) =>
  card(
    'Archive',
    null,
    h(
      Rows,
      { as: 'ul' },
      all.map((kind) =>
        h(
          Rows.Item,
          { as: 'li', key: kind.name },
          h(
            Rows.Main,
            null,
            h(Rows.Name, { as: 'a', href: href(kind.name) }, kind.label),
          ),
        )
      ),
    ),
  )

let FindRecord = (props) => {
  let [row] = useRows(props.app, 'id=' + props.eid + '&*')
  let kind = row && props.all.find((k) => row[k.name])
  return kind
    ? h(Edit, { ...props, kind })
    : h('p', {}, 'This record is unavailable.')
}

let Queue = ({ app, who, drafts, eid, files }) => {
  let selected = useMemo(
    () =>
      eid && eidPattern.test(eid)
        ? { watch: (q) => app.watch(q === tasksQuery ? q + '&id=' + eid : q) }
        : app,
    [app, eid],
  )
  return h(WorkQueue, {
    app: selected,
    apply: app.apply,
    drafts,
    place: 'history:research:queue',
    upload: app.upload,
    fileLink: (blob) => new URL(blob, files).href,
    actor: who.writes ? eidOf(who.person) : undefined,
    sourceLink: (id) => ({ label: 'Open source', href: href('record', id) }),
  })
}

export let Page = (props) => {
  let { app, who, defs, drafts } = props
  let all = useMemo(() => records(defs), [defs])
  let { route: [section, name, eid], go } = useRoute()
  let kind = all.find((k) => k.name === name)
  let nav = (to, label) =>
    h(Button, {
      as: 'a',
      href: '#' + to,
      'aria-current': section === to ? 'page' : undefined,
    }, label)

  let page
  if (section === 'research') {
    page = h(Queue, { app, who, drafts, files, eid: name, key: name })
  } else if (section === 'archive') {
    page = name === 'record' && eid && eidPattern.test(eid)
      ? h(FindRecord, { ...props, all, eid, go, key: eid })
      : !kind
      ? h(Archive, { all })
      : !eid
      ? card(kind.label, null, h(Listing, { key: kind.name, app, kind, who }))
      : eid === 'new' || eidPattern.test(eid)
      ? h(Edit, { ...props, all, kind, eid, go, key: name + '/' + eid })
      : h(Notice, { mod: 'negative' }, 'This record is unavailable.')
  } else if (section === 'timeline') {
    page = h(Timeline, { app, who })
  } else if (section === 'map') {
    page = h(ArchiveMap, {
      app,
      read: readHistoryMap,
      files: props.files,
      href: (row) => href('record', row.entity.eid),
    })
  } else if (name && eidPattern.test(name)) {
    page = h(Topic, { app, who, all, eid: name })
  } else {
    page = h(
      'div',
      { class: 'History_Columns' },
      h(Topics, { app, who }),
      h(Timeline, { app, who }),
    )
  }

  return h(
    AppShell,
    null,
    h(
      AppShell.Bar,
      {},
      h(AppShell.Label, { as: 'h1' }, 'History Research'),
      h(
        'nav',
        { class: 'History_Nav', 'aria-label': 'History Research' },
        nav('topics', 'Topics'),
        nav('timeline', 'Timeline'),
        nav('map', 'Map'),
        nav('archive', 'Archive'),
        nav('research', 'Work queue'),
      ),
    ),
    h(AppShell.Main, {
      mod: section === 'map' && 'canvas',
      class: section !== 'map' ? 'History' : undefined,
    }, page),
    who.writes && h(AppShell.Status, {}, h(SyncStatus, { app })),
  )
}
