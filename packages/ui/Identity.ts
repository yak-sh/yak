/** An image or initial, a name and a short description. @module */
import type { Sheet } from './sheet.ts'
import { createElement as h, type FunctionComponent } from 'react'
import { block, el, type Part, type Props } from './el.ts'
import type { Colors, Native, Specimen } from './theme.ts'

type AvatarProps = Props & { person?: string; picture?: string }

const TONES = ['tone-0', 'tone-1', 'tone-2', 'tone-3', 'tone-4', 'tone-5']

let avatar: Part = el('span', 'Identity_Avatar')

let tone = (person: string): string => {
  let hash = 0
  for (let char of person) hash = Math.imul(hash, 31) + char.codePointAt(0)!
  return TONES[(hash >>> 0) % TONES.length]
}

let Avatar: FunctionComponent<AvatarProps> = (
  { person, picture, mod, children, ...props },
) => {
  let face = {
    ...props,
    mod: [mod].flat().concat(person && tone(person), picture && 'photo'),
  }
  return !picture ? h(avatar, { ...face, children }) : h(
    avatar,
    face,
    children,
    h('img', {
      className: 'Identity_Photo',
      src: picture,
      alt: '',
      decoding: 'async',
    }),
  )
}

/** An image or initial, a name and a short description. */
export let Identity:
  & Part
  & { Avatar: typeof Avatar }
  & Record<
    'Image' | 'Text' | 'Name' | 'Note' | 'Action' | 'Mark' | 'Add',
    Part
  > = Object.assign(
    block('div', 'Identity', {
      Image: 'img',
      Text: 'span',
      Name: 'b',
      Note: 'small',
      Action: 'span',
      Mark: 'span',
      Add: 'a',
    }),
    { Avatar },
  )
/** What this part presents. */
export let description = 'An image or initial, a name and a short description.'
/** The same parts in a terminal. */
export let sheet = (c: Colors): Sheet => ({
  Identity: { row: true, spaced: true },
  Identity_Text: { col: true },
  Identity_Name: { bold: true },
  Identity_Note: { fg: c.muted },
})
/** The same on a phone: the avatar, then the name over its note. */
export let native = (c: Colors): Native => ({
  Identity: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  Identity_Avatar: {
    display: 'flex',
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: c.accent,
    color: c.bg,
    fontWeight: '800',
    lineHeight: 32,
    textAlign: 'center',
  },
  'Identity_Avatar-small': {
    width: 24,
    height: 24,
    borderRadius: 6,
    fontSize: 13,
    lineHeight: 24,
  },
  'Identity_Avatar-plain': { backgroundColor: 'transparent', color: c.text },
  Identity_Photo: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: '100%',
    height: '100%',
    borderRadius: 0,
  },
  Identity_Text: { display: 'flex', flex: 1, gap: 1 },
  Identity_Name: {
    display: 'flex',
    color: c.text,
    fontSize: 16,
    fontWeight: '700',
  },
  Identity_Note: { display: 'flex', color: c.muted, fontSize: 13 },
})

/** A complete example. */
export let specimens = (): Specimen[] => [
  [
    'Identity, variants',
    h(
      Identity,
      {},
      h(Identity.Avatar, {
        mod: 'large',
        person: 'ada',
        picture:
          'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 64 64%22%3E%3Cpath fill=%22%23495d89%22 d=%22M0 0h64v64H0z%22/%3E%3Ccircle fill=%22%23ead5b6%22 cx=%2232%22 cy=%2225%22 r=%2213%22/%3E%3Ccircle fill=%22%23ead5b6%22 cx=%2232%22 cy=%2265%22 r=%2225%22/%3E%3C/svg%3E',
      }, 'A'),
      h(Identity.Image, {
        alt: '',
        src:
          'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E',
      }),
      h(
        Identity.Text,
        {},
        h(Identity.Name, {}, 'Ada'),
        h(Identity.Note, {}, 'Personal'),
      ),
      h(Identity.Action, {}, '⌄'),
      h(Identity.Mark, {}, '✓'),
      h(Identity.Add, { href: '#' }, 'Add'),
    ),
  ],
  [
    'Identity',
    h(
      Identity,
      {},
      h(Identity.Avatar, { person: 'ada' }, 'A'),
      h(
        Identity.Text,
        {},
        h(Identity.Name, {}, 'Ada'),
        h(Identity.Note, {}, 'Your workspace'),
      ),
    ),
  ],
  [
    'Avatar tones, Avatar-small',
    h(
      'div',
      { style: { display: 'flex', flexWrap: 'wrap', gap: '.5rem' } },
      TONES.map((mod, i) =>
        h(Identity.Avatar, { key: mod, mod }, String.fromCharCode(65 + i))
      ),
      h(Identity.Avatar, { mod: 'plain' }, '+'),
      h(Identity.Avatar, { mod: 'small', person: 'ada' }, 'A'),
    ),
  ],
]
