import { router } from './api/client.js'

export let tabs = [
  'tree',
  'map',
  'people',
  'photos',
  'documents',
  'research',
  'stories',
]
export let routes = router({
  scroll: () => document.querySelector('main.AppShell_Main'),
  legacy: (fragment) => {
    if (/^map(?:\?|$)/.test(fragment)) return 'family-map' + fragment.slice(3)
    if (tabs.includes(fragment.split('?')[0])) return fragment
    if (/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(fragment)) {
      return 'tree?person=' + fragment
    }
  },
})

export let routeTab = ({ path }) => {
  let part = path.replace(/\/$/, '')
  return part === 'family-map' ? 'map' : part || 'tree'
}

export let paintTab = (tab) => {
  let nav = document.querySelector('.Ancestry_Nav')
  let selected
  for (let button of nav.querySelectorAll('.Ancestry_Tab')) {
    let current = button.dataset.tab === tab
    button.classList.toggle('Tabs_Tab-on', current)
    button.setAttribute('aria-pressed', String(current))
    if (current) selected = button
  }
  if (selected && nav.scrollWidth > nav.clientWidth) {
    selected.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
}

export let paintRoute = () => {
  let route = routes.current()
  let tab = route ? routeTab(route) : 'tree'
  paintTab(tabs.includes(tab) ? tab : 'tree')
}

export let recordPath = (tab, id) =>
  tab + (id ? '?id=' + encodeURIComponent(id) : '')
export let recordHref = (tab, id) => routes.href(recordPath(tab, id))
