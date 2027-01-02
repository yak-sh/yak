/**
 * Picking a space instead of typing its address: every space the person can
 * reach (their own, those they are a member of, their friends'), in the
 * kit's `Select`, so the choices float over the page and are found by typing
 * a name, and a phone opens its own sheet. Each choice shows its space's logo
 * or first letter, its name and whose it is (@yaks/ux/select draws an option
 * carrying `data-logo` or `data-note` as an identity). The form sends the
 * picked space's eid, or its address where the caller asks for that, under
 * `name`; each option carries its space's name as `data-title`, for a field
 * the pick fills (@yaks/selling/payment-browser fills a fund's designation).
 *
 * ```ts
 * import { spacePick } from '@yaks/ui/space-pick'
 * import { renderToStaticMarkup } from 'react-dom/server'
 * import { assertStringIncludes } from '@std/assert'
 * let html = renderToStaticMarkup(spacePick({
 *   id: 'to',
 *   name: 'to',
 *   label: 'Space',
 *   spaces: [{ eid: 'e1', slug: 'given', title: 'Given Grace', note: 'Yours' }],
 * }))
 * assertStringIncludes(html, '<select')
 * assertStringIncludes(html, 'value="e1"')
 * assertStringIncludes(html, 'data-title="Given Grace"')
 * ```
 *
 * @module
 */
import { createElement as h, type ReactNode } from 'react'
import { type El, Form, Identity, Select } from './parts.ts'

/** A space a person can pick: its address, its name, a word on whose it
 * is, and where its logo is drawn from (@yaks/platform/routes `logoPath`), where the
 * person may see one. */
export type SpaceChoice = {
  eid: string
  slug: string
  title: string
  note?: string
  logo?: string
}

/** The spaces to pick from under `label`, sent as `name`; `empty` says what
 * to do where there are none. */
export let spacePick = ({
  id,
  name,
  label,
  spaces,
  by = 'eid',
  hint,
  empty = 'You have no other space to pick yet.',
}: {
  id: string
  name: string
  label: string
  spaces: SpaceChoice[]
  by?: 'eid' | 'slug'
  hint?: ReactNode
  empty?: ReactNode
}): El =>
  h(
    Form.Field,
    { 'data-space-pick': '' },
    h(Form.Label, { htmlFor: id }, label),
    spaces.length
      ? h(
        Select,
        { id, name, required: true, defaultValue: '' },
        h('option', { value: '', disabled: true }, 'Pick a space'),
        spaces.map((s) =>
          h('option', {
            key: s.eid,
            value: s[by],
            'data-title': s.title,
            'data-note': s.note,
            'data-logo': s.logo,
          }, s.title || s.slug)
        ),
      )
      : h(Form.Hint, null, empty),
    hint ? h(Form.Hint, null, hint) : null,
  )

/** A space's logo, or where it has none its first letter. */
export let spaceTile = (
  s: { slug: string; title: string; logo?: string },
  mod?: string,
): El =>
  s.logo
    ? h(Identity.Avatar, {
      as: 'img',
      mod: [mod, 'plain'],
      src: s.logo,
      width: 32,
      height: 32,
      alt: '',
      decoding: 'async',
    })
    : h(
      Identity.Avatar,
      { mod, 'aria-hidden': 'true' },
      (s.title || s.slug).charAt(0).toUpperCase(),
    )
