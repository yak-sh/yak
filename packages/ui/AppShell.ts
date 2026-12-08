import type { Sheet } from './sheet.ts'
import { createElement as h } from 'react'
import { Surface } from './Surface.ts'
import { block, type Part } from './el.ts'
import type { Colors, Specimen } from './theme.ts'

/** A full-screen workspace with optional panels, floating controls and status. */
export let AppShell:
  & Part
  & Record<
    'Bar' | 'Label' | 'Body' | 'Main' | 'Canvas' | 'Float' | 'Panel' | 'Status',
    Part
  > = block('div', 'AppShell', {
    Bar: Surface.Head,
    Label: 'span',
    Body: 'div',
    Main: 'main',
    Canvas: 'section',
    Float: 'div',
    Panel: 'aside',
    Status: Surface.Foot,
  })

export let description =
  'A full-screen workspace with a toolbar, panels, canvas and status.'

export let sheet = (c: Colors): Sheet => ({
  AppShell: { col: true, grow: true },
  AppShell_Bar: { row: true, spaced: true, bg: c.surface },
  AppShell_Label: { bold: true, fg: c.heading },
  AppShell_Body: { row: true, grow: true },
  AppShell_Main: { col: true, grow: true },
  AppShell_Canvas: { col: true, grow: true },
  AppShell_Float: { row: true, spaced: true },
  AppShell_Panel: { col: true, width: 24, border: 'AppShell_Edge' },
  AppShell_Status: { row: true, fg: c.muted },
  AppShell_Edge: { fg: c.border2 },
})

export let specimens = (): Specimen[] => [
  [
    'AppShell',
    h(
      AppShell,
      { style: { height: '14rem' } },
      h(AppShell.Bar, {}, h(AppShell.Label, {}, 'Drawing')),
      h(
        AppShell.Body,
        {},
        h(AppShell.Panel, {}, 'Layers'),
        h(
          AppShell.Canvas,
          { 'aria-label': 'Drawing' },
          h(AppShell.Float, {}, 'Select'),
          h(AppShell.Float, { mod: 'top-end' }, 'Share'),
          h(AppShell.Float, { mod: 'bottom-start' }, 'Zoom'),
          h(AppShell.Float, { mod: 'bottom-end' }, 'Help'),
        ),
        h(AppShell.Panel, { mod: 'end' }, 'Inspector'),
      ),
      h(AppShell.Status, {}, '100%'),
    ),
  ],
  [
    'AppShell, inside a host',
    h(
      'div',
      { style: { height: '6rem' } },
      h(
        AppShell,
        { mod: 'fill' },
        h(AppShell.Main, { as: 'div', mod: 'canvas' }, 'Contents'),
      ),
    ),
  ],
]
