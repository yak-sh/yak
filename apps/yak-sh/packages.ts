// Every @yaks package as JSR lists it: its name and the description its own
// package config publishes. The page reads it when a visitor opens the list,
// so the list is never a copy that falls behind the packages.
import { createElement as h, useState } from 'react'

/** JSR's list of the @yaks scope's packages, a page at a time. */
export const JSR = 'https://api.jsr.io/scopes/yaks/packages'

/** A package as the page lists it. */
export type Listed = { name: string; description: string }

type Page = {
  items: { name: string; description?: string; isArchived?: boolean }[]
  total: number
}

/** Every package JSR lists in the scope, by name, archived ones left out. */
export let listed = async (
  get: (url: string) => Promise<Response> = fetch,
): Promise<Listed[]> => {
  let all: Page['items'] = []
  for (let page = 1;; page++) {
    let res = await get(`${JSR}?limit=100&page=${page}`)
    if (!res.ok) throw new Error(`JSR answered ${res.status}`)
    let { items, total } = await res.json() as Page
    all.push(...items)
    if (!items.length || all.length >= total) break
  }
  return all.filter((p) => !p.isArchived)
    .map((p) => ({ name: p.name, description: p.description ?? '' }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

type Shown =
  | { state: 'closed' | 'reading' | 'failed' }
  | { state: 'read'; rows: Listed[] }

/** The packages, folded until a visitor opens them, and read from JSR then. */
export let Packages = (
  { get }: { get?: (url: string) => Promise<Response> },
) => {
  let [shown, show] = useState<Shown>({ state: 'closed' })
  let open = (ev: Event) => {
    if (!(ev.currentTarget as HTMLDetailsElement).open) return
    if (shown.state != 'closed' && shown.state != 'failed') return
    show({ state: 'reading' })
    listed(get).then(
      (rows) => show({ state: 'read', rows }),
      () => show({ state: 'failed' }),
    )
  }
  let count = shown.state == 'read' ? `All ${shown.rows.length}` : 'Every'
  return h('details', { className: 'Packages', onToggle: open }, [
    h(
      'summary',
      { className: 'Packages_Head' },
      `${count} @yaks packages, with what each does`,
    ),
    shown.state == 'read'
      ? h(
        'ul',
        { className: 'Packages_List' },
        shown.rows.map((p) =>
          h('li', { className: 'Packages_Row', key: p.name }, [
            h('a', {
              className: 'Packages_Name',
              href: `https://jsr.io/@yaks/${p.name}`,
            }, `@yaks/${p.name}`),
            h('span', { className: 'Packages_What' }, p.description),
          ])
        ),
      )
      : h(
        'p',
        { className: 'Packages_Note' },
        shown.state == 'failed'
          ? [
            'JSR did not answer. Every package is at ',
            h('a', { href: 'https://jsr.io/@yaks' }, 'jsr.io/@yaks'),
            '.',
          ]
          : 'Reading the list from JSR…',
      ),
  ])
}
