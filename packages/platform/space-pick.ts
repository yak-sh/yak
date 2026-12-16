/**
 * Picking a space instead of typing its address: every space the person can
 * reach (their own, those they are a member of, their friends'), each its
 * logo or first letter and its name, as radios a form sends, under a field
 * that finds one by name (@yaks/ux/search `searchLists`). The form sends the
 * picked space's eid, or its address where the caller asks for that, under
 * `name`; each radio carries its space's name as `data-title`, for a field
 * the pick fills (./payment-browser.ts fills a fund's designation).
 *
 * ```ts
 * import { spacePick } from '@yaks/platform/space-pick'
 * import { renderToStaticMarkup } from 'react-dom/server'
 * import { assertStringIncludes } from '@std/assert'
 * let html = renderToStaticMarkup(spacePick({
 *   id: 'to',
 *   name: 'to',
 *   label: 'Space',
 *   spaces: [{ eid: 'e1', slug: 'loved', title: 'Loved First', note: 'Yours' }],
 * }))
 * assertStringIncludes(html, 'value="e1"')
 * assertStringIncludes(html, 'data-title="Loved First"')
 * ```
 *
 * @module
 */
import { createElement as h, type ReactNode } from 'react'
import { Choices, Field, Form, Identity } from '@yaks/ui/parts'

/** A space a person can pick: its address, its name, a word on whose it
 * is, and where its logo is drawn from (./routes.ts `logoPath`), where the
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
}) =>
  h(
    Form.Field,
    { 'data-space-pick': '' },
    h(Form.Label, { htmlFor: `${id}-find` }, label),
    spaces.length
      ? h(
        'div',
        { 'data-search-items': '.Choices_Item' },
        h(Field, {
          id: `${id}-find`,
          type: 'search',
          placeholder: 'Find a space by name',
          autoComplete: 'off',
          'aria-controls': id,
        }),
        h(
          Choices,
          null,
          h(
            Choices.List,
            { id, role: 'radiogroup', 'aria-label': label },
            spaces.map((s, i) =>
              h(
                Choices.Item,
                { key: s.eid, as: 'label', 'data-search-text': s.title },
                h('input', {
                  type: 'radio',
                  name,
                  value: s[by],
                  required: i == 0,
                  'data-title': s.title,
                }),
                spaceTile(s, 'small'),
                h(Choices.Text, null, s.title || s.slug),
                s.note ? h(Choices.Note, null, s.note) : null,
              )
            ),
          ),
        ),
        h(Form.Hint, {
          'data-search-empty': '',
          role: 'status',
          hidden: true,
        }, 'No space has that name.'),
      )
      : h(Form.Hint, null, empty),
    hint ? h(Form.Hint, null, hint) : null,
  )

/** A space's logo, or where it has none its first letter. */
export let spaceTile = (
  s: { slug: string; title: string; logo?: string },
  mod?: string,
) =>
  s.logo
    ? h(Identity.Avatar, {
      as: 'img',
      mod,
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
