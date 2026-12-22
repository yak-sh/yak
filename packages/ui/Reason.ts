/**
 * Why a person is asked to do something, above the control that does it: what
 * it is for, who should do it, the access it asks for and what happens if it
 * is skipped, each a small muted `Key` over its `Value`. A part nobody said is
 * left out. Where several apps ask, each line names its app, and a line they
 * all say is said once.
 *
 * @module
 */
import type { Sheet } from './sheet.ts'
import { createElement as h, type ReactNode } from 'react'
import { block, type Part } from './el.ts'
import type { Colors, Specimen } from './theme.ts'

/** Why one app asks: what it does with it, who should do it, and what happens
 * if they skip it. */
export type Because = {
  app?: string
  does?: string
  who?: string
  skipped?: string
}

let Parts: Part & Record<'Item' | 'Key' | 'Value' | 'Line' | 'Access', Part> =
  block('dl', 'Reason', {
    Item: 'div',
    Key: 'dt',
    Value: 'dd',
    Line: 'div',
    Access: 'ul',
  })

let item = (key: string, value: ReactNode) =>
  h(
    Parts.Item,
    { key },
    h(Parts.Key, null, key),
    h(Parts.Value, null, value),
  )

// One question's answers: a line for each app, named where they differ.
let answers = (of: Because[], part: 'does' | 'who' | 'skipped') => {
  let said = of.filter((r) => r[part])
  let same = new Set(said.map((r) => r[part])).size == 1
  return (same ? said.slice(0, 1) : said).map((r, i) =>
    h(
      Parts.Line,
      { key: i },
      !same && r.app && !r[part]!.includes(r.app) ? `${r.app}: ` : null,
      r[part],
    )
  )
}

let asked = (key: string, lines: ReactNode[]) =>
  lines.length ? item(key, lines) : null

/** Why each app in `of` asks, and the `access` it asks for. */
export let Reason = (
  { of, access = [] }: { of: Because[]; access?: string[] },
): ReactNode =>
  h(
    Parts,
    null,
    asked('What it’s for', answers(of, 'does')),
    asked('Who should do this', answers(of, 'who')),
    access.length
      ? item(
        'Access it asks for',
        h(Parts.Access, null, access.map((a) => h('li', { key: a }, a))),
      )
      : null,
    asked('If you skip it', answers(of, 'skipped')),
  )

/** What it is, in a line. */
export let description =
  'Why a person is asked to do something: what it is for, who should do it, the access it asks for and what happens if it is skipped.'

/** A key is muted, so the answer under it reads first. */
export let sheet = (c: Colors): Sheet => ({
  Reason: { col: true, gap: true },
  Reason_Item: { col: true },
  Reason_Key: { fg: c.muted },
  Reason_Value: { col: true },
  Reason_Access: { col: true },
})

/** A website asking for a Facebook Page, as the specimens show it. */
export let facebook: { of: Because[]; access: string[] } = {
  of: [{
    app: 'Grove Website',
    does:
      'Copies new posts from the Grove Church Facebook Page to the website’s News page.',
    who: 'Someone who manages the Grove Church Page, signed in to Facebook.',
    skipped: 'The News page shows only stories written on the website.',
  }],
  access: [
    'See which Pages the account manages',
    'Read the Page’s posts, photos, videos, events and follower details',
  ],
}

/** One app asking; two asking for the same thing; and one that said only what
 * it is for. */
export let specimens = (): Specimen[] => [
  ['Reason', h(Reason, facebook)],
  [
    'Reason, two apps asking',
    h(Reason, {
      of: [
        {
          app: 'Trips',
          does: 'Draws the map on each trip.',
          who: 'Someone who can sign in to the Google Cloud account.',
          skipped: 'Trips are listed without a map.',
        },
        {
          app: 'Visitor Center',
          does: 'Shows how to get to the front gate.',
          who: 'Someone who can sign in to the Google Cloud account.',
          skipped: 'The address is shown as text.',
        },
      ],
      access: ['An API key, sent only to maps.googleapis.com'],
    }),
  ],
  [
    'Reason, only what it’s for',
    h(Reason, { of: [{ does: 'Keeps donors from getting two receipts.' }] }),
  ],
]
