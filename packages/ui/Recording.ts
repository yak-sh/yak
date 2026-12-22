/**
 * A recording to listen to: the browser's own player, with no playback state
 * outside it. The caller names it with `src` and `aria-label`, and says
 * whether it shows `controls`.
 *
 * @module
 */

import type { Sheet } from './sheet.ts'
import { createElement as h } from 'react'
import { el, type Part } from './el.ts'
import type { Colors, Specimen } from './theme.ts'

/** An audio player. */
export let Recording: Part = el('audio', 'Recording')

/** What it is, in a line. */
export let description = 'A recording and the player to hear it with.'

/** A terminal has no player: only the colour of anything written beside it. */
export let sheet = (c: Colors): Sheet => ({ Recording: { fg: c.text } })

/** One with its controls, fetching nothing until it is played. */
export let specimens = (): Specimen[] => [
  ['Recording', h(Recording, { controls: true, preload: 'none' })],
]
