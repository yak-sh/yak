import { Card } from '@yaks/ui/parts'
import { h } from 'preact'
import { Proof } from './site/parts.ts'

export let previewPath = (key: string) =>
  'preview?book=' + encodeURIComponent(key)

export let seen = (page: { role: string; number: number }) =>
  page.role === 'cover' ? 'Cover' : `Page ${page.number}`

type Leaf = Parameters<typeof seen>[0]

let picture = (at: string, page: Leaf, index: number, first = false) =>
  h(
    Proof.Page,
    {},
    h(Proof.Image, {
      src: `${at}&page=${index}`,
      alt: seen(page),
      loading: first ? 'eager' : 'lazy',
      decoding: 'async',
    }),
    h(Proof.Caption, {}, seen(page)),
  )

export let Preview = (
  { document, at }: { document: { pages: Leaf[] }; at: string },
) => {
  let leaves = document.pages
  let first = Math.max(0, leaves.findIndex((page) => page.role === 'cover'))
  return h(
    Card,
    {},
    h(Card.Head, {}, h(Card.Title, {}, 'Book preview')),
    h(
      Proof,
      {},
      leaves[first] && picture(at, leaves[first], first, true),
      leaves.length > 1 && h(
        'details',
        {},
        h('summary', { class: 'Proof_More' }, 'View every page'),
        h(
          Proof.Pages,
          { tabIndex: 0, role: 'region', 'aria-label': 'Book pages' },
          leaves.map((page, index) =>
            index !== first && picture(at, page, index)
          ),
        ),
      ),
    ),
  )
}
