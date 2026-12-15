/**
 * A place to drop files on, which a press also opens the chooser from: a
 * `Drop.Zone` holding the form's own `File` input (unseen, kept in the tab
 * order, so the zone wears its focus) and what it `Say`s, its `Choose` the
 * words that read as the press, then a `Hint` of what it takes. Under it the
 * `Chosen`, an `Item` a file: its `Picture` where it is one,
 * its `Name`, its `Size` and a button that takes it back; `Item-unread` is
 * one of a kind that is not read, with a `Note` that says so. `Said` is what
 * was left out, past the input's ceilings. `Progress` shows bytes sent.
 * `Zone-over` is a zone with files held over it. `FileDrop` draws the whole
 * of one, a file field: the kit's Field of `type: 'file'` is one. What lists
 * the chosen files, takes a drop and shows a form's progress is
 * ./drop-browser.ts.
 *
 * `Drop-gather` is a part that takes a drop or a paste anywhere on it (a chat
 * app's message box), whose caller draws what it holds (@yaks/ui
 * `Attachments-held`); `Drop-over` is one with files held over it. Taking
 * the drop and listing what is chosen are the caller's.
 *
 * @module
 */

import type { Sheet } from './sheet.ts'
import { createElement as h, type FunctionComponent, useEffect } from 'react'
import { block, type Part, type Props } from './el.ts'
import type { Colors, Specimen } from './theme.ts'
import { Button } from './Button.ts'
import { Field } from './Field.ts'
import { Logo } from './Logo.ts'
import { drops, type Page } from './drop-browser.ts'

/** A place to drop files on, and what is chosen. */
export let Drop:
  & Part
  & Record<
    | 'Zone'
    | 'File'
    | 'Say'
    | 'Choose'
    | 'Hint'
    | 'Chosen'
    | 'Item'
    | 'Picture'
    | 'Name'
    | 'Size'
    | 'Note'
    | 'Progress'
    | 'Said',
    Part
  > = block('div', 'Drop', {
    Zone: 'label',
    File: 'input',
    Say: 'span',
    Choose: 'span',
    Hint: 'span',
    Chosen: 'ul',
    Item: 'li',
    Picture: 'img',
    Name: 'span',
    Size: 'span',
    Note: 'span',
    Progress: 'progress',
    Said: 'p',
  })

/** What a file field takes besides its input's own props: `hint` says
 * what it takes, `size` is the most bytes of one file, and `sends` sends its
 * form as soon as one is chosen. */
export type FileDropProps = Props & {
  hint?: string
  size?: number
  sends?: boolean
}

/** A file field: a zone to drop files on or press to choose them, holding
 * the input `props` describe, and under it what was left out and what is
 * chosen. Drawn in a browser, it listens for its drops itself. */
export let FileDrop: FunctionComponent<FileDropProps> = (
  { hint, size, sends, className, class: named, mod, ...input },
) => {
  useEffect(() => drops(globalThis as unknown as Page), [])
  return h(
    Drop,
    { className, class: named, mod },
    h(
      Drop.Zone,
      {},
      h(Drop.File, {
        ...input,
        type: 'file',
        'data-size': size,
        'data-sends': sends ? '' : undefined,
      }),
      h(
        Drop.Say,
        {},
        h(Drop.Choose, {}, input.multiple ? 'Choose files' : 'Choose a file'),
        input.multiple ? ' or drop them here' : ' or drop it here',
      ),
      hint ? h(Drop.Hint, {}, hint) : null,
    ),
    // What is left out is said only past a ceiling the input names.
    size || input['data-count'] ? h(Drop.Said, { role: 'status' }) : null,
    h(Drop.Chosen, { 'aria-live': 'polite' }),
  )
}

/** What it is, in a line. */
export let description =
  'A place to drop files on or press to choose them, and what is chosen.'

/** The zone is a block of its own, raised while files are held over it, its
 * press in the accent; each file is a line, what describes it muted. */
export let sheet = (c: Colors): Sheet => ({
  Drop_Zone: { block: true },
  'Drop_Zone-over': { bg: c.card },
  Drop_File: { hidden: true },
  Drop_Choose: { fg: c.accent, underline: true },
  Drop_Hint: { fg: c.muted, block: true },
  Drop_Item: { block: true, spaced: true },
  Drop_Name: { fg: c.text, bold: true },
  Drop_Size: { fg: c.muted },
  Drop_Note: { fg: c.muted, block: true },
  Drop_Said: { fg: c.muted },
})

let { Zone, Chosen, Item } = Drop

// A small picture, drawn here, so the guide loads nothing.
let PICTURE = 'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4">' +
      '<rect width="4" height="4" fill="#c9a26b"/>' +
      '<circle cx="2" cy="2" r="1" fill="#6b4f2c"/></svg>',
  )

let zone = (mod?: string) =>
  h(
    Zone,
    { mod },
    h(Drop.File, { type: 'file', multiple: true }),
    h(Drop.Say, {}, h(Drop.Choose, {}, 'Choose files'), ' or drop them here'),
    h(Drop.Hint, {}, 'PDFs and pictures, up to 10 MB each'),
  )

let item = (
  name: string,
  size: string,
  { picture = false, unread = '' } = {},
) =>
  h(
    Item,
    { mod: unread && 'unread' },
    picture ? h(Drop.Picture, { src: PICTURE, alt: '' }) : null,
    h(Drop.Name, {}, name),
    h(Drop.Size, {}, size),
    unread ? h(Drop.Note, {}, unread) : null,
    h(Button, { type: 'button', 'aria-label': `Remove ${name}` }, 'Remove'),
  )

/** A zone and what was chosen through it, one held over, and a gathering
 * part, one held over. */
export let specimens = (): Specimen[] => [
  [
    'Drop, Zone, File, Say, Choose, Hint, Chosen, Item, Picture, Name, Size, ' +
    'Said, Item-unread, Note',
    h(
      Drop,
      {},
      zone(),
      h(Drop.Said, { role: 'status' }, 'Left out: film.mov, past 10 MB.'),
      h(
        Chosen,
        {},
        item('kitchen.jpg', '1.2 MB', { picture: true }),
        item('recipes.zip', '48 KB', {
          unread: "This kind of file isn't read. It is kept as it is.",
        }),
      ),
    ),
  ],
  [
    'Drop, Progress',
    h(
      Chosen,
      {},
      h(
        Item,
        {},
        h(Drop.Name, {}, 'my-book.pdf'),
        h(Drop.Size, {}, '48 MB'),
        h(Drop.Progress, { max: 1, value: .4, 'aria-label': 'Sending' }),
        h(
          Button,
          { type: 'button', 'aria-label': 'Remove my-book.pdf' },
          'Remove',
        ),
      ),
    ),
  ],
  [
    'Drop, Item-failed',
    h(
      Chosen,
      {},
      h(
        Item,
        { mod: 'failed' },
        h(Drop.Name, {}, 'my-book.pdf'),
        h(Drop.Size, {}, '48 MB'),
        h(Drop.Note, {}, 'The upload failed. Try again.'),
      ),
    ),
  ],
  [
    'Drop, Zone-folder',
    h(
      Zone,
      { mod: 'folder' },
      h(Drop.File, { type: 'file', multiple: true }),
      h(Drop.Choose, {}, 'Choose a folder'),
    ),
  ],
  ['Drop, Zone-over', h(Drop, {}, zone('over'))],
  [
    'Drop, Zone-icon',
    h(
      Zone,
      { mod: 'icon' },
      h(Drop.File, { type: 'file', accept: 'image/*', 'aria-label': 'Icon' }),
      h(Logo.Mark, { src: PICTURE, className: 'Drop_Icon' }),
    ),
  ],
  [
    'Drop-gather',
    h(
      Drop,
      { mod: 'gather' },
      h(Field, { lines: true, value: '', placeholder: 'Say something…' }),
    ),
  ],
  [
    'Drop-gather, Drop-over',
    h(
      Drop,
      { mod: ['gather', 'over'] },
      h(Field, { lines: true, value: '', placeholder: 'Say something…' }),
    ),
  ],
]
