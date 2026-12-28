/** @jsxImportSource react */
// New, on the right of a list page's title bar: what the list's package says
// people make there (`page.makes`), or, for a search, a board or a project's
// tasks, the kind its query asks for (../new.ts `made`). It opens the kind's
// own way to be made, else the entity builder with what the list filters on
// filled in. Nobody is named on a page that only reads, so it offers none.
import { useObserved } from '@yaks/ux'
import { Toolbar } from '@yaks/ui'
import type { Makes } from '@yaks/ui/SideNav'
import { localPath, pagePath } from '../hosting.ts'
import { owner } from '../live.ts'
import { newPath } from '../navigation.ts'
import { made, says } from '../new.ts'
import { vocab } from '../types.ts'
import { useFilteredQuery } from './Filter.tsx'
import { follow, route } from './nav.tsx'
import { makesOffers } from './offers.ts'
import { useDerived } from './read.ts'

// A kind's own way is a part of the page its package lists it on: on that
// page the button goes to the part, from any other it opens the page.
let toPart = (href: string) => (ev: MouseEvent) => {
  let { pathname, hash } = new URL(href, 'http://x')
  let part = localPath(new URL(route.peek(), 'http://x').pathname) == pathname
    ? globalThis.document?.getElementById(hash.slice(1))
    : undefined
  if (!part) return follow(pathname)(ev)
  ev.preventDefault()
  part.scrollIntoView?.()
}

export let Make = (
  { query, list, only }: {
    /** what finds the list's rows */
    query: string
    /** what the filter typed over the list is kept by (./Filter.tsx) */
    list: string
    /** what the list's package says it makes, where it says */
    only?: Makes
  },
) => {
  let line = useFilteredQuery(list, query)
  let person = useObserved(owner)
  let found = useDerived(
    () => made(vocab, line, only ? [only] : makesOffers()),
    [line, only],
  )
  if (!person || !found) return null
  let { href } = found.makes
  let to = href ?? newPath({ from: line })
  return (
    <Toolbar.New
      href={pagePath(to)}
      label={says(vocab, found.makes)}
      onClick={href ? toPart(href) : follow(to)}
    />
  )
}
