/**
 * A whole split into its shares, as one bar: each `Share` as wide as its part
 * of the whole, set as `share` (0 to 1), in order, one beside the next so
 * neighbours tell apart. Given an `href`, a share is a link to its part, and
 * its `label` names it and shows in its tooltip. `Share-pending` is a share with a change
 * waiting, `Share-gone` one a change takes out. In a browser the shares grow
 * in from the start, one a beat after another.
 *
 * `<Shares><Shares.Share share={0.4} href='#a' label='A, 400 tokens' /></Shares>`
 *
 * @module
 */

import type { Sheet } from './sheet.ts'
import { createElement as h, type FunctionComponent } from 'react'
import { block, type Part, type Props } from './el.ts'
import type { Colors, Specimen } from './theme.ts'

let Base = block('div', 'Shares', { Share: 'a' })
let Bit = Base.Share

/** One share: its part of the whole, `share`, as its width. */
let Share: FunctionComponent<
  Props & { share?: number; i?: number; label?: string; title?: string }
> = (
  { share = 0, i = 0, label, title, style, ...rest },
) =>
  h(Bit, {
    'aria-label': label ?? title,
    'data-tip': label ?? title,
    ...rest,
    style: {
      ...style as Record<string, unknown>,
      '--share': String(Math.max(0, share)),
      '--i': String(i),
    },
  })

/** A whole split into its shares. */
export let Shares: Part & { Share: typeof Share } = Object.assign(Base, {
  Share,
})

/** What it is, in a line. */
export let description =
  'A whole split into its shares as one bar, each as wide as its part, and a link to it.'

/** A terminal has no widths to draw a share by: it says none. */
export let sheet = (c: Colors): Sheet => ({
  Shares: { hidden: true },
  'Shares_Share-pending': { fg: c.accent },
})

/** A persona's parts by what each costs, one with an edit waiting and one
 * proposed out. */
export let specimens = (): Specimen[] => [
  [
    'Shares, a persona by its parts',
    h(
      Shares,
      { 'aria-label': 'what each part costs' },
      ...[
        [0.3, 'its own words'],
        [0.12, 'M-58'],
        [0.08, 'M-4522', 'gone'],
        [0.25, 'M-31946', 'pending'],
        [0.15, 'M-17'],
        [0.1, 'Reads'],
      ].map(([share, label, mod], i) =>
        h(Share, {
          key: i,
          i,
          share: share as number,
          label: label as string,
          href: '#',
          mod: mod as string | undefined,
        })
      ),
    ),
  ],
]
