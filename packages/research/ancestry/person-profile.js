import { archiveSections } from './person-media.js'

let byYear = (value) => String(value ?? '').match(/\b\d{4}\b/)?.[0] ?? ''

let yearLabel = (value) => {
  let year = byYear(value)
  return year && /^(?:c(?:a)?\.|about|circa)\s/i.test(value)
    ? 'c. ' + year
    : year || value
}

export let personDetailsHref = (
  hash,
  id,
  research = false,
  refocus = false,
) => {
  let [page, params] = hash.split('?')
  let q = new URLSearchParams(params)
  let focus = q.get('person')
  if (!focus || refocus && id !== focus) {
    q.set('person', id)
    q.delete('selected')
    q.delete('branches')
  } else if (id === focus) {
    q.delete('selected')
  } else {
    q.set('selected', id)
  }
  q.delete('photo')
  q.set('details', '1')
  if (research) q.set('profile', 'research')
  else q.delete('profile')
  return page + '?' + q
}

let lifeYears = ({ born, died }) => {
  let start = yearLabel(born)
  let end = yearLabel(died)
  if (start && end) return start + '–' + end
  if (start) return 'Born ' + start
  return end ? 'Died ' + end : ''
}

export let viewerKin = (p, viewer, relationshipPath, qualify = true) => {
  if (!viewer) return ''
  if (p.eid === viewer) return 'Your profile'
  let path = relationshipPath(viewer, p.eid)
  if (!path) return ''
  if (['Family connection', 'Related through marriage'].includes(path.label)) {
    return path.label + (qualify && path.provisional ? ' · provisional' : '')
  }
  let label = path.label.toLowerCase()
  let gender = p.gender?.trim().toLowerCase()
  let names = gender === 'female'
    ? { parent: 'mother', child: 'daughter', sibling: 'sister' }
    : gender === 'male'
    ? { parent: 'father', child: 'son', sibling: 'brother' }
    : null
  if (names) {
    label = label.replace(/(?:parent|child|sibling)$/, (term) => names[term])
  }
  return 'Your ' + label + (qualify && path.provisional ? ' · provisional' : '')
}

let dateParts = (value) => {
  let year = byYear(value)
  let exact = String(value ?? '').match(/\b\d{4}-\d\d(?:-\d\d)?\b/)?.[0]
  return exact || year || '9999'
}

let chronological = (a, b) => dateParts(a.date).localeCompare(dateParts(b.date))

let isBirth = (event) => /^b(?:orn|irth)\b(?!\s+of\b)/i.test(event.kind ?? '')
let isDeath = (event) => /^d(?:ied|eath)\b(?!\s+of\b)/i.test(event.kind ?? '')

let sameEvent = (a, b) => {
  let key = (e) =>
    isBirth(e)
      ? 'birth'
      : isDeath(e)
      ? 'death'
      : /^marriage(?: to |$)/i.test(e.kind)
      ? 'marriage'
      : e.kind?.toLowerCase()
  if (key(a) !== key(b)) return false
  if (isBirth(a) || isDeath(a)) return true
  let first = dateParts(a.date), second = dateParts(b.date)
  let dated = first !== '9999' && second !== '9999'
  return dated && (first.startsWith(second) || second.startsWith(first)) &&
    (!a.place || !b.place || a.place.toLowerCase() === b.place.toLowerCase())
}

let plainEvent = (event) =>
  !/^(?:tentative|unverified|disputed|hypothesis|candidate|rejected|superseded)\b/i
    .test(event.certainty?.trim() ?? '')

export let personHistory = (p, events, marriages, supplements = []) => {
  let recorded = events.filter((event) => event.subject === p.eid).sort(
    chronological,
  )
  let known = recorded.filter(plainEvent)
  let birth = known.find(isBirth)
  let death = known.find(isDeath)
  let milestones = [
    !birth && (p.born || p.birthplace) &&
    { kind: 'Birth', date: p.born, place: p.birthplace },
    !death && p.died && { kind: 'Death', date: p.died },
    ...marriages.filter(({ date }) => date),
  ].filter(Boolean)
  let timeline = [...known]
  for (let event of [...milestones, ...supplements]) {
    let previous = timeline.findIndex((current) => sameEvent(current, event))
    if (previous === -1) {
      timeline.push(event)
    } else {
      let current = timeline[previous]
      timeline[previous] = {
        ...current,
        date: current.date || event.date,
        place: current.place || event.place,
        sentence: current.sentence || event.sentence,
      }
    }
  }
  return {
    birth: timeline.find(isBirth),
    death: timeline.find(isDeath),
    recorded,
    timeline: timeline.sort(chronological),
  }
}

let groups = (
  p,
  { people, parentsOf, childrenOf, partnersOf, marriageOf, name },
) => {
  let distinct = (rows) =>
    [...new Map(rows.map((row) => [row.eid, row])).values()]
      .filter((row) => row.eid !== p.eid)
  let byBirth = (a, b) =>
    dateParts(a.person.born).localeCompare(dateParts(b.person.born)) ||
    name(a.person).localeCompare(name(b.person))
  let parents = distinct(parentsOf(p.eid)).map((person) => ({ person }))
  let spouses = distinct(partnersOf(p.eid)).flatMap(({ eid }) => {
    let spouse = people(eid)
    return spouse
      ? [{ person: spouse, date: marriageOf(p.eid, eid)?.married }]
      : []
  }).sort(chronological)
  let children = distinct(childrenOf(p.eid)).map((child) => ({
    person: child,
    others: distinct(parentsOf(child.eid)).filter(({ eid }) =>
      eid !== child.eid
    ),
  })).sort(byBirth)
  let siblings = distinct(
    parents.flatMap(({ person }) => childrenOf(person.eid)),
  )
    .map((person) => ({ person })).sort(byBirth)
  return { parents, spouses, children, siblings }
}

let fields = ({ escape: E, writable }) => (key, title, value, event) => {
  let text = E(value)
  return writable
    ? '<button type="button" class="Button Surface_Press Button-quiet Profile_Value" data-profile-field="' +
      E(key) + '"' +
      (event ? ' data-profile-event="' + E(event.eid) + '"' : '') +
      ' aria-label="' + E('Edit ' + title + ': ' + value) + '">' + text +
      '</button>'
    : '<span class="Profile_Value">' + text + '</span>'
}

let concise = (value) => {
  let text = value.trim()
  let first = text.split(/\n\s*\n/, 1)[0]
  let sentence = first.match(/^.{30,165}?[.!?](?=\s|$)/s)?.[0]
  if (sentence || first.length <= 165) return sentence ?? first
  let clip = first.slice(0, 165)
  let space = clip.lastIndexOf(' ')
  return clip.slice(0, space > 85 ? space : clip.length).trimEnd()
}

let biography = (text, value, E) => {
  if (!text?.trim()) return ''
  let summary = concise(text)
  let truncated = summary !== text.trim()
  let suffix = truncated && !/[.!?]$/.test(summary) ? '…' : ''
  return '<div class="Profile_Biography Profile_Fact">' +
    value('body', 'biography', summary + suffix) +
    (truncated
      ? '<details class="Profile_More" data-profile-disclosure="biography"><summary>Read biography</summary><p class="Profile_BioText">' +
        E(text.trim()) + '</p></details>'
      : '') +
    '</div>'
}

let heading = ({ p, birth, death, options, value }) => {
  let { escape: E, avatar, name, viewer, relationshipPath, research } = options
  let relative = viewerKin(p, viewer, relationshipPath, research)
  let eventValue = (event, key, title) =>
    event?.[key]
      ? event.eid ? value(key, title, event[key], event) : E(event[key])
      : ''
  let birthDate = p.born
    ? value('born', 'birth date', p.born)
    : eventValue(birth, 'date', 'birth date')
  let birthPlace = p.birthplace
    ? value('birthplace', 'birthplace', p.birthplace)
    : eventValue(birth, 'place', 'birthplace')
  let deathDate = p.died
    ? value('died', 'death date', p.died)
    : eventValue(death, 'date', 'death date')
  let deathPlace = eventValue(death, 'place', 'place of death')
  let fact = (part) => '<div class="Profile_Fact">' + part + '</div>'
  let vital = (label, first, second) =>
    first || second
      ? '<div class="Profile_Vital"><dt>' + label +
        '</dt><dd class="Profile_VitalData">' +
        (first ? fact(first) : '') +
        (first && second ? '<span aria-hidden="true">·</span>' : '') +
        (second ? fact(second) : '') + '</dd></div>'
      : ''
  let crop = options.media?.portrait
  let portrait = crop
    ? '<span class="Profile_Portrait av"><img class="Profile_PortraitImage" src="' +
      E(options.cropUrl(crop.crop)) + '" alt=""></span>'
    : avatar(p, 'Profile_Portrait')
  let label = E('View a larger photo of ' + name(p))
  if (crop?.photo) {
    portrait = '<a class="Profile_PortraitButton" data-route href="' +
      E(options.photoHref(crop.photo.eid)) + '" aria-label="' + label + '">' +
      portrait + '</a>'
  } else if (p.photo && options.enlarge) {
    portrait =
      '<button type="button" class="Button Surface_Press Button-quiet Profile_PortraitButton" data-profile-portrait="' +
      E(p.eid) + '" aria-label="' + label + '">' + portrait + '</button>'
  }
  return '<div class="Profile_Hero">' + portrait +
    '<div class="Profile_Identity">' +
    (relative
      ? '<p class="Profile_Relationship">' + E(relative) + '</p>'
      : '') +
    '<div class="Profile_Fact Profile_Name"><h3 class="Profile_Title" tabindex="-1">' +
    value('name', 'name', name(p)) + '</h3></div>' +
    (research
      ? ''
      : '<dl class="Profile_Vitals">' + vital('Born', birthDate, birthPlace) +
        vital('Died', deathDate, deathPlace) +
        vital(
          'Birth surname',
          p.maiden && p.maiden !== p.last
            ? value('maiden', 'birth surname', p.maiden)
            : '',
        ) +
        vital(
          'Other names',
          p.known_as ? value('known_as', 'other names', p.known_as) : '',
        ) + '</dl>') +
    '</div></div>'
}

let family = ({ parents, spouses, children, siblings }, options) => {
  let { escape: E, avatar, name, href, viewer, relationshipPath } = options
  if (
    !parents.length && !spouses.length && !children.length && !siblings.length
  ) {
    return '<section class="Profile_Section"><h4 class="Profile_Heading">Family</h4>' +
      '<p class="Profile_Empty">No family links yet.</p></section>'
  }
  let card = ({ person, date }) => {
    let years = lifeYears(person)
    let kin = viewerKin(person, viewer, relationshipPath, false)
    return '<li class="Profile_FamilyItem"><a class="Card Profile_Card" href="' +
      E(href(person.eid)) + '">' +
      avatar(person, 'Profile_CardPortrait') +
      '<span class="Profile_CardText"><strong class="Profile_CardName">' +
      E(name(person)) + '</strong>' +
      (years ? '<span class="Profile_CardDates">' + E(years) + '</span>' : '') +
      (kin ? '<span class="Profile_CardKin">' + E(kin) + '</span>' : '') +
      (date
        ? '<span class="Profile_CardMeta">Married ' + E(date) + '</span>'
        : '') +
      '</span><span class="Profile_CardArrow" aria-hidden="true">›</span></a></li>'
  }
  let group = (title, list) =>
    list.length
      ? '<div class="Profile_FamilyGroup"><h5 class="Profile_GroupLabel">' +
        title + '</h5><ul class="Profile_FamilyList">' +
        list.map(card).join('') + '</ul></div>'
      : ''
  // Children sharing the same other parent sit under one "With …" label.
  let byOther = new Map()
  for (let child of children) {
    let key = child.others.map((o) => o.eid)
      .sort().join('|')
    if (!byOther.has(key)) byOther.set(key, { others: child.others, list: [] })
    byOther.get(key).list.push(child)
  }
  let sets = [...byOther.values()]
  let withLabel = ({ others }) => {
    if (!others.length) return ''
    return '<p class="Profile_WithParent"><span class="Profile_WithWord">With</span> ' +
      others.map((person) =>
        '<a class="Profile_WithLink" href="' + E(href(person.eid)) + '">' +
        avatar(person, 'Profile_WithPortrait') +
        '<span>' + E(name(person)) + '</span></a>'
      ).join('<span class="Profile_WithAnd">&amp;</span>') + '</p>'
  }
  let childGroups = children.length
    ? '<div class="Profile_FamilyGroup"><h5 class="Profile_GroupLabel">Children</h5>' +
      sets.map((set) =>
        '<div class="Profile_ChildSet">' + withLabel(set) +
        '<ul class="Profile_FamilyList">' + set.list.map(card).join('') +
        '</ul></div>'
      ).join('') + '</div>'
    : ''
  return '<section class="Profile_Section"><h4 class="Profile_Heading">Family</h4>' +
    group('Parents', parents) +
    group(spouses.length === 1 ? 'Spouse' : 'Spouses', spouses) +
    childGroups + group('Siblings', siblings) + '</section>'
}

let lifeEvents = (timeline, value, E) => {
  let item = (event) => {
    let fact = (key, val) =>
      event.eid ? value(key, 'event ' + key, val, event) : E(val)
    let where = event.place
      ? '<div class="Profile_Fact Profile_EventPlace">' +
        fact('place', event.place) + '</div>'
      : ''
    return '<li class="Profile_Event"><div class="Profile_Fact Profile_EventDate">' +
      (event.date ? fact('date', event.date) : '') +
      '</div>' +
      '<div class="Profile_Fact Profile_EventName">' +
      fact('kind', event.kind || 'Life event') + '</div>' +
      where + '</li>'
  }
  let list = (events) =>
    '<ol class="Profile_Timeline">' + events.map(item).join('') + '</ol>'
  let more = timeline.slice(5)
  // One date column width for both lists, so every description lines up.
  let chars = Math.max(
    7,
    ...timeline.map((event) => String(event.date ?? '').length),
  )
  return '<section class="Profile_Section Profile_Events" style="--date-chars:' +
    Math.min(chars, 18) + '"><h4 class="Profile_Heading">Life events</h4>' +
    (timeline.length
      ? list(timeline.slice(0, 5))
      : '<p class="Profile_Empty">No life events recorded.</p>') +
    (more.length
      ? '<details class="Profile_More" data-profile-disclosure="events"><summary>Show ' +
        more.length +
        ' more ' +
        (more.length === 1 ? 'event' : 'events') + '</summary>' + list(more) +
        '</details>'
      : '') +
    '</section>'
}

let eventVerbs = {
  birth: 'was born',
  born: 'was born',
  death: 'died',
  died: 'died',
  marriage: 'married',
  burial: 'was buried',
  baptism: 'was baptized',
  residence: 'lived',
  census: 'appeared in the census',
  immigration: 'immigrated',
  emigration: 'emigrated',
  naturalization: 'was naturalized',
}

let sentence = (event, name) => {
  let spouse = event.kind.match(/^Marriage to (.+)$/i)?.[1]
  let child = event.kind.match(/^Marriage of (.+)$/i)?.[1]
  let verb = event.sentence || (spouse && 'married ' + spouse) ||
    eventVerbs[event.kind.toLowerCase()]
  let text = child
    ? child + ' married'
    : verb
    ? name + ' ' + verb
    : 'The records list ' + event.kind.toLowerCase()
  let date = event.date
  let time = date
    ? (/^\d{4}-\d{2}-\d{2}$|\b\d{1,2} [a-z]{3,} \d{4}\b/i.test(date)
      ? ' on '
      : ' in ') + date
    : ''
  return text + (event.place ? ' in ' + event.place : '') + time
}

let lifeStory = (p, timeline, relatives, options, value) => {
  let E = options.escape
  let name = options.name(p)
  let dated = timeline.filter((event) =>
    event.kind && (event.date || event.place)
  )
  let familyEvent = (event) => /^Marriage of /i.test(event.kind)
  let summary = dated.filter((event) => !familyEvent(event))
    .map((event) => sentence(event, name))
  let spouses = relatives.spouses.filter(({ date }) => !date)
  if (
    spouses.length &&
    !timeline.some((event) => /^marriage(?: to |$)/i.test(event.kind))
  ) {
    summary.push(
      name + ' married ' +
        spouses.map(({ person }) => options.name(person)).join(' and '),
    )
  }
  let children = relatives.children.map(({ person }) => options.name(person))
  if (children.length) {
    let names = new Intl.ListFormat('en').format(children)
    summary.push(
      name + (children.length === 1 ? ' had a child, ' : ' had children, ') +
        names,
    )
  }
  summary.push(
    ...dated.filter(familyEvent).map((event) => sentence(event, name)),
  )
  let bio = biography(p.doc?.body, value, E)
  let stories = options.stories?.(p.eid) ?? ''
  if (!bio && !summary.length && !stories) return ''
  return '<section class="Profile_Section"><h4 class="Profile_Heading">Life story</h4>' +
    bio +
    (summary.length
      ? '<p class="Profile_Narrative">' + E(summary.join('. ') + '.') + '</p>'
      : '') +
    stories + '</section>'
}

let profileTabs = ({ escape: E, readingHref, switchHref, research }) =>
  '<nav class="Tabs Profile_Tabs" aria-label="Person view">' +
  [['Person', research ? switchHref : readingHref, !research], [
    'Research',
    research ? readingHref : switchHref,
    research,
  ]]
    .map(([label, href, selected]) =>
      '<a class="Tabs_Tab' +
      (selected ? ' Tabs_Tab-on' : '') + '" data-route href="' +
      E(href || switchHref) + '"' +
      (selected ? ' aria-current="page"' : '') + '>' + label + '</a>'
    )
    .join('') +
  '</nav>'

export let renderPersonProfile = (p, options) => {
  let { escape: E, events, research, historyHref } = options
  let value = fields({ ...options, writable: options.writable && !research })
  let relatives = research ? null : groups(p, options)
  let marriages = relatives?.spouses.map(({ person, date }) => ({
    kind: 'Marriage to ' + options.name(person),
    date,
  })) ?? []
  let supplements = relatives ? options.recordEvents?.(relatives.children) : []
  let { birth, death, recorded, timeline } = personHistory(
    p,
    events,
    marriages,
    supplements,
  )
  return '<article class="Profile' + (research ? ' Profile-research' : '') +
    '">' +
    heading({ p, birth, death, options, value }) +
    '<div class="Profile_Tools">' + profileTabs(options) +
    '<div id="profile-actions" class="Profile_Actions actions profile-actions"></div></div>' +
    (research
      ? options.researchContent(p, recorded, options.archive)
      : archiveSections(p, options) +
        family(relatives, options) +
        lifeStory(p, timeline, relatives, options, value) +
        lifeEvents(timeline, value, E) +
        (historyHref
          ? '<a class="Button Button-quiet Profile_History" rel="noreferrer" href="' +
            E(historyHref) + '">Open History profile</a>'
          : '')) +
    '</article>'
}

export let bindPersonView = (host, menu) => {
  let shown
  let clear = () => {
    shown = undefined
    menu.clear()
  }
  let show = (markup, actions, moved) => {
    let actionKey = JSON.stringify(actions)
    if (!moved && markup === shown?.markup && actionKey === shown?.actionKey) {
      return
    }
    let focused = host.contains(host.ownerDocument.activeElement)
    let disclosures = '[data-profile-disclosure]'
    let expanded = new Set(
      moved ? [] : [...host.querySelectorAll(disclosures + '[open]')]
        .map((item) => item.dataset.profileDisclosure),
    )
    clear()
    shown = { markup, actionKey }
    host.innerHTML = markup
    if (actions) menu.show(host.querySelector('#profile-actions'), actions)
    if (moved) {
      let scroll = host.closest('.drawer-scroll')
      if (scroll) scroll.scrollTop = 0
      host.scrollTop = 0
      if (focused) {
        host.querySelector('.Profile_Title')?.focus({ preventScroll: true })
      }
    } else {
      host.querySelectorAll(disclosures).forEach((item) => {
        item.open = expanded.has(item.dataset.profileDisclosure)
      })
    }
  }
  return { clear, show }
}
