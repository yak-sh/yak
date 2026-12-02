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
  for (let button of document.querySelectorAll('.Ancestry_Tab')) {
    let current = button.dataset.tab === tab
    if (button.classList.contains('Tabs_Tab')) {
      button.classList.toggle('Tabs_Tab-on', current)
      button.setAttribute('aria-pressed', String(current))
    } else {
      button.classList.toggle('active', current)
      if (current) button.setAttribute('aria-current', 'page')
      else button.removeAttribute('aria-current')
    }
    if (current) {
      let nav = button.closest('.Ancestry_Nav')
      if (nav.scrollWidth > nav.clientWidth) {
        button.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      }
    }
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
