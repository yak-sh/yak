import client from './api/client.js'

export let isWorkspace = (tab) => tab === 'tree' || tab === 'map'

export let routeYear = (value) =>
  /^\d{4}$/.test(value ?? '') ? Number(value) : null

export let bindWorkspace = (
  { root, db, parentsOf, wheel, selectPerson, setYear },
) => {
  let find = (selector) => root.querySelector(selector)
  let mapHost = find('#maphost')
  let map, loading
  let state
  let load = () => {
    if (loading) return loading
    loading = import('./family-map.js')
      .then(({ mountFamilyMap }) => {
        map = mountFamilyMap({
          root,
          host: mapHost,
          app: client,
          db,
          parentsOf,
          wheel,
          selectPerson,
        })
        map.update(state)
      })
      .catch((error) => {
        loading = undefined
        if (error.status == null) globalThis.reportError(error)
        mapHost.textContent =
          'Could not open the family map. Reopen the map to retry.'
      })
    return loading
  }
  let yearField = find('#family-year')
  let yearExact = find('#family-year-exact')
  let allYears = find('#family-all-years')
  let play = find('#family-play')
  let timer
  let stop = () => {
    clearInterval(timer)
    timer = undefined
    play.textContent = 'Play'
  }
  let chooseYear = (year) => {
    stop()
    setYear(year)
  }
  yearField.oninput = () => chooseYear(yearField.valueAsNumber)
  yearExact.onchange = () => {
    let year = routeYear(yearExact.value)
    if (year === null) yearExact.value = yearField.value
    else chooseYear(year)
  }
  allYears.onclick = () => chooseYear(null)
  play.onclick = () => {
    if (timer) return stop()
    let years = map?.years() ?? []
    if (!years.length) return
    let index = state.year === null
      ? 0
      : years.findIndex((year) => year > state.year)
    if (index < 0) index = 0
    let advance = () => {
      setYear(years[index++])
      if (index === years.length) stop()
    }
    play.textContent = 'Pause'
    timer = setInterval(advance, 700)
    advance()
  }
  let updateYear = (year) => {
    let today = new Date().getFullYear()
    let first = db.people.reduce((minimum, { born }) => {
      let known = routeYear(born?.match(/\b\d{4}\b/)?.[0])
      return known === null ? minimum : Math.min(minimum, known)
    }, today)
    // Permalinks may name a year outside the dates currently recorded.
    yearField.min = Math.min(first, year ?? first)
    yearField.max = Math.max(today, year ?? today)
    yearField.value = year ?? today
    yearExact.value = yearField.value
    find('#family-year-label').textContent = year ?? 'All years'
    allYears.disabled = year === null
  }
  let update = (next) => {
    let showing = next.tab === 'map'
    let entered = showing && state?.tab !== 'map'
    if (state?.tab !== next.tab) {
      stop()
      find('#map-places').open = false
      find('#tree-settings').open = false
      find('#tree-help').open = false
    }
    state = next
    root.dataset.view = next.tab
    for (let el of root.querySelectorAll('[data-workspace-view]')) {
      el.hidden = el.dataset.workspaceView !== next.tab
    }
    for (
      let [id, label] of [
        ['tree-settings', showing ? 'Map settings' : 'Tree settings'],
        ['tree-help', showing ? 'Map help' : 'Tree help and legend'],
      ]
    ) {
      let summary = find('#' + id + ' summary')
      summary.title = label
      summary.setAttribute('aria-label', label)
    }
    let fit = find('#fit')
    fit.title = showing ? 'Fit family places to screen' : 'Fit tree to screen'
    fit.setAttribute('aria-label', fit.title)
    let controls = find('.view-controls')
    controls.setAttribute(
      'aria-label',
      showing ? 'Map navigation' : 'Tree navigation',
    )
    if (isWorkspace(next.tab)) updateYear(next.year)
    if (showing) {
      if (map) map.update(state, entered)
      else load()
    }
  }
  return { update, camera: () => map, refresh: () => map?.refresh() }
}
