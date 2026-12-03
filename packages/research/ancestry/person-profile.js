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

export let viewerKin = (p, viewer, relationshipPath) => {
  if (!viewer) return ''
  if (p.eid === viewer) return 'Your profile'
  let path = relationshipPath(viewer, p.eid)
  if (!path) return ''
  if (['Family connection', 'Related through marriage'].includes(path.label)) {
    return path.label + (path.provisional ? ' · provisional' : '')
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
  return 'Your ' + label + (path.provisional ? ' · provisional' : '')
}

let dateParts = (value) => {
  let year = byYear(value)
  let exact = String(value ?? '').match(/\b\d{4}-\d\d(?:-\d\d)?\b/)?.[0]
  return exact || year || '9999'
}

let chronological = (a, b) => dateParts(a.date).localeCompare(dateParts(b.date))

let isBirth = (event) => /^b(?:orn|irth)\b(?!\s+of\b)/i.test(event.kind ?? '')
let isDeath = (event) => /^d(?:ied|eath)\b(?!\s+of\b)/i.test(event.kind ?? '')

export let personHistory = (p, events, marriages) => {
  let recorded = events.filter((event) => event.subject === p.eid).sort(
    chronological,
  )
  let birth = recorded.find(isBirth)
  let death = recorded.find(isDeath)
  let milestones = [
    !birth && (p.born || p.birthplace) &&
    { kind: 'Birth', date: p.born, place: p.birthplace },
    !death && p.died && { kind: 'Death', date: p.died },
    ...marriages.filter(({ date }) =>
      date && !recorded.some(
        (event) =>
          /^(?:marriage|married|wedding)\b/i.test(event.kind ?? '') &&
          (event.date === date ||
            (byYear(date) && byYear(date) === byYear(event.date))),
      )
    ),
  ].filter(Boolean)
  return {
    birth,
    death,
    recorded,
    timeline: [...recorded, ...milestones].sort(chronological),
  }
}

let groups = (
  p,
  {
    people,
    parentsOf,
    childrenOf,
    partnersOf,
    parentAssertion,
    marriageOf,
    decisionOf,
    name,
  },
) => {
  let provisional = (edge) => edge && decisionOf(edge) === 'provisional'
  let distinct = (rows) =>
    [...new Map(rows.map((row) => [row.eid, row])).values()]
      .filter((row) => row.eid !== p.eid)
  let byBirth = (a, b) =>
    dateParts(a.person.born).localeCompare(dateParts(b.person.born)) ||
    name(a.person).localeCompare(name(b.person))
  let parents = distinct(parentsOf(p.eid)).map((parent) => ({
    person: parent,
    provisional: provisional(parentAssertion(parent.eid, p.eid)),
  }))
  let spouses = distinct(partnersOf(p.eid)).flatMap(({ eid }) => {
    let spouse = people(eid)
    let marriage = marriageOf(p.eid, eid)
    return spouse
      ? [{
        person: spouse,
        date: marriage?.married,
        provisional: provisional(marriage),
      }]
      : []
  }).sort(chronological)
  let children = distinct(childrenOf(p.eid)).map((child) => ({
    person: child,
    provisional: provisional(parentAssertion(p.eid, child.eid)),
    withParents: distinct(parentsOf(child.eid)).filter((parent) =>
      parent.eid !== child.eid
    )
      .map((parent) =>
        name(parent) +
        (provisional(parentAssertion(parent.eid, child.eid))
          ? ' (provisional)'
          : '')
      ),
  })).sort(byBirth)
  return { parents, spouses, children }
}

let fields = ({ escape: E, writable }) => (key, title, value, event) => {
  let text = E(value)
  return writable
    ? '<button type="button" class="Button Button-quiet Profile_Value" data-profile-field="' +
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
      ? '<details class="Profile_More"><summary>Read biography</summary><p class="Profile_BioText">' +
        E(text.trim()) + '</p></details>'
      : '') +
    '</div>'
}

let heading = ({ p, birth, death, options, value }) => {
  let { escape: E, avatar, name, viewer, relationshipPath, research } = options
  let relative = viewerKin(p, viewer, relationshipPath)
  let birthDate = p.born
    ? value('born', 'birth date', p.born)
    : birth?.date
    ? value('date', 'birth date', birth.date, birth)
    : ''
  let birthPlace = p.birthplace
    ? value('birthplace', 'birthplace', p.birthplace)
    : birth?.place
    ? value('place', 'birthplace', birth.place, birth)
    : ''
  let deathDate = p.died
    ? value('died', 'death date', p.died)
    : death?.date
    ? value('date', 'death date', death.date, death)
    : ''
  let deathPlace = death?.place
    ? value('place', 'place of death', death.place, death)
    : ''
  let fact = (part) => '<div class="Profile_Fact">' + part + '</div>'
  let vital = (label, first, second) =>
    first || second
      ? '<div class="Profile_Vital"><dt>' + label +
        '</dt><dd class="Profile_VitalData">' +
        (first ? fact(first) : '') +
        (first && second ? '<span aria-hidden="true">·</span>' : '') +
        (second ? fact(second) : '') + '</dd></div>'
      : ''
  return '<div class="Profile_Hero">' + avatar(p, 'Profile_Portrait') +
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

let family = ({ parents, spouses, children }, options) => {
  let { escape: E, avatar, name, href, viewer, relationshipPath } = options
  if (!parents.length && !spouses.length && !children.length) {
    return '<section class="Profile_Section"><h4 class="Profile_Heading">Family</h4>' +
      '<p class="Profile_Empty">No parents, spouses or children recorded.</p></section>'
  }
  let card = ({ person, provisional, date, withParents }) => {
    let years = lifeYears(person)
    let kin = viewerKin(person, viewer, relationshipPath)
    return '<li class="Profile_FamilyItem"><a class="Profile_Card" href="' +
      E(href(person.eid)) + '">' +
      avatar(person, 'Profile_CardPortrait') +
      '<span class="Profile_CardText"><strong class="Profile_CardName">' +
      E(name(person)) + '</strong>' +
      (years ? '<span class="Profile_CardDates">' + E(years) + '</span>' : '') +
      (kin ? '<span class="Profile_CardKin">' + E(kin) + '</span>' : '') +
      (date
        ? '<span class="Profile_CardMeta">Married ' + E(date) + '</span>'
        : '') +
      (withParents?.length
        ? '<span class="Profile_CardMeta">Other parent' +
          (withParents.length === 1 ? '' : 's') +
          ' · ' + E(withParents.join(', ')) + '</span>'
        : '') +
      (provisional
        ? '<span class="Profile_Provisional">Provisional link</span>'
        : '') +
      '</span><span class="Profile_CardArrow" aria-hidden="true">›</span></a></li>'
  }
  let group = (title, list) =>
    list.length
      ? '<div class="Profile_FamilyGroup"><h5 class="Profile_GroupLabel">' +
        title + '</h5><ul class="Profile_FamilyList">' +
        list.map(card).join('') + '</ul></div>'
      : ''
  return '<section class="Profile_Section"><h4 class="Profile_Heading">Family</h4>' +
    group('Parents', parents) +
    group(spouses.length === 1 ? 'Spouse' : 'Spouses', spouses) +
    group('Children', children) + '</section>'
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
      (event.date
        ? fact('date', event.date)
        : '<span class="Profile_Undated">Undated</span>') +
      '</div>' +
      '<div class="Profile_Fact Profile_EventName">' +
      fact('kind', event.kind || 'Life event') + '</div>' +
      where + '</li>'
  }
  let list = (events) =>
    '<ol class="Profile_Timeline">' + events.map(item).join('') + '</ol>'
  let more = timeline.slice(5)
  return '<section class="Profile_Section"><h4 class="Profile_Heading">Life events</h4>' +
    (timeline.length
      ? list(timeline.slice(0, 5))
      : '<p class="Profile_Empty">No life events recorded.</p>') +
    (more.length
      ? '<details class="Profile_More"><summary>Show ' + more.length +
        ' more ' +
        (more.length === 1 ? 'event' : 'events') + '</summary>' + list(more) +
        '</details>'
      : '') +
    '</section>'
}

export let renderPersonProfile = (p, options) => {
  let { escape: E, events, research, historyHref } = options
  let value = fields({ ...options, writable: options.writable && !research })
  let relatives = research ? null : groups(p, options)
  let marriages = relatives?.spouses.map(({ person, date }) => ({
    kind: 'Marriage to ' + options.name(person),
    date,
  })) ?? []
  let { birth, death, recorded, timeline } = personHistory(p, events, marriages)
  return '<article class="Profile' + (research ? ' Profile-research' : '') +
    '">' +
    heading({ p, birth, death, options, value }) +
    '<div class="Profile_Tools"><a class="Button Surface_Press Profile_Switch" href="' +
    E(options.switchHref) + '">' +
    (research ? '‹ Back to profile' : 'Research') +
    '</a><div id="profile-actions" class="Profile_Actions actions profile-actions"></div></div>' +
    (research
      ? options.researchContent(p, recorded)
      : biography(p.doc?.body, value, E) +
        (historyHref
          ? '<a class="Profile_History" rel="noreferrer" href="' +
            E(historyHref) + '">Open History profile</a>'
          : '') +
        family(relatives, options) + lifeEvents(timeline, value, E)) +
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
    let expanded = moved
      ? []
      : [...host.querySelectorAll('.Profile_More')].map((item) => item.open)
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
      host.querySelectorAll('.Profile_More').forEach((item, index) => {
        item.open = !!expanded[index]
      })
    }
  }
  return { clear, show }
}
