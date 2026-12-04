/**
 * A mounted app for a test: a fake terminal of a fixed size, the ANSI backend
 * writing into an array instead of a tty, and keys delivered the way the real
 * loop delivers them — raw bytes through `decode` into the focus stack. `send`
 * returns the number of screen lines that keystroke repainted, which is what
 * lets a test assert that a keystroke is cheap rather than just hoping it is.
 *
 * @module
 */

import { type ComponentType, createElement as h } from 'react'
import { act } from '@yaks/react/testing'
import { draw as show } from '@yaks/react/draw'
import { install, onPaint, place } from '@yaks/dom'
import { decode } from './input.ts'
import { clearMouse, routeMouse } from './mouse.ts'
import { ansiBackend, type Line, screenful } from './paint.ts'
import type { Sheet } from '@yaks/ui/sheet'
import { clear, measured, press, size } from './screen.ts'

/** Mount an app on a fake terminal, its classes dressed by `sheet`; `free()`
 * restores the document. */
export let mount = async (
  App: ComponentType,
  columns = 60,
  rows = 12,
  sheet: Sheet = {},
): Promise<{
  out: string[]
  text: () => string
  send: (bytes: string) => Promise<number>
  resize: (width: number, height: number) => Promise<void>
  free: () => void
}> => {
  let screen = install()
  let out: string[] = []
  let wrote = 0
  let lines: Line[] = []
  let backend = ansiBackend({
    sheet,
    size: () => ({ columns, rows }),
    write: (s) => void out.push(s),
  })
  size.value = { columns, rows }
  let draw = () => {
    let r = backend.draw(screen.root)
    wrote += r.written
    lines = r.lines ?? []
    measured(r.metrics)
    place(lines, r.hidden)
  }
  onPaint(draw)
  let hide = show(h(App, {}), screen.root as unknown as Element)
  // Preact renders, runs effects and the tree repaints on microtasks; a few
  // turns settle the measure/re-render loop a scroll region makes on its
  // first paint.
  let settle = async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve()
  }
  await settle()
  return {
    out,
    // The whole layout, unclipped: a test reads what the tree says even where
    // the terminal is too narrow to show all of it.
    text: () =>
      screenful(screen.root, columns, rows, sheet).lines
        .map((l) => l.map((s) => s.text).join('').trimEnd())
        .join('\n'),
    send: async (bytes: string) => {
      wrote = 0
      for (let key of decode(bytes)) {
        await act(() => {
          if (key.name == 'mouse') routeMouse(key, lines)
          else press(key)
        })
      }
      await settle()
      return wrote
    },
    resize: async (width, height) => {
      columns = width
      rows = height
      size.value = { columns, rows }
      draw()
      await settle()
    },
    free: () => {
      hide()
      onPaint(() => {})
      clearMouse()
      clear()
      screen.free()
    },
  }
}
