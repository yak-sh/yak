/** Pencil, yaks.app's skin. Its Surface entry sets the shared paint: drawn
 * edges, hatched elevation and inset wells. Those tokens reach every kit,
 * including parts this skin does not name. Entries below supply layout and
 * component-specific details. */
import { native as buttons } from './Button.ts'
import { native as cards } from './Card.ts'
import { beside, type Colors, type Skin } from './theme.ts'

let at = beside(import.meta.url)

let edge = (c: Colors) => ({
  borderRadius: 4,
  borderColor: c.text,
  borderWidth: 1.5,
})

let well = (c: Colors) => ({
  ...edge(c),
  color: c.text,
  backgroundColor: c.surface,
  boxShadow: 'inset 0 2px 3px #24190f33',
})

export let pencil: Skin = {
  Surface: { over: at('./pencil/Surface.css') },
  base: { css: at('./pencil/base.css'), over: at('./paper/grain.css') },
  Tabs: {
    css: at('./pencil/Tabs.css'),
    native: (c) => ({
      Tabs_Tab: { color: c.muted, borderRadius: 4 },
      'Tabs_Tab-on': { ...edge(c), backgroundColor: c.card, color: c.accent },
    }),
  },
  SideNav: { over: at('./pencil/SideNav.css') },
  Body: { over: at('./pencil/Body.css') },
  Field: {
    css: at('./pencil/Field.css'),
    native: (c) => ({
      Field: well(c),
      'Field-bare': {
        borderWidth: 0,
        backgroundColor: 'transparent',
        boxShadow: 'none',
      },
    }),
  },
  Select: { native: (c) => ({ Select: well(c) }) },
  At: { css: at('./pencil/At.css') },
  Check: { css: at('./pencil/Check.css') },
  Form: { css: at('./pencil/Form.css') },
  Drop: { css: at('./pencil/Drop.css') },
  Menu: { over: at('./pencil/Menu.css') },
  More: { over: at('./pencil/More.css') },
  Button: {
    css: at('./pencil/Button.css'),
    native: (c) => ({
      ...buttons(c),
      Button: {
        ...edge(c),
        color: c.text,
        backgroundColor: c.card,
        fontWeight: '800',
        boxShadow: `2px 2px 0 ${c.text}`,
      },
      'Button-quiet': {
        color: c.accent,
        backgroundColor: 'transparent',
        borderWidth: 0,
        boxShadow: 'none',
        textDecorationLine: 'underline',
      },
      'Button-round': { borderRadius: 99 },
    }),
  },
  Chip: { css: at('./pencil/Chip.css') },
  Chips: { css: at('./pencil/Chips.css') },
  Address: { over: at('./pencil/Address.css') },
  Copy: { css: at('./pencil/Copy.css') },
  Card: {
    css: at('./pencil/Card.css'),
    native: (c) => {
      let look = cards(c)
      return {
        ...look,
        Card: { ...look.Card, ...edge(c) },
        Card_Frame: { ...look.Card_Frame, ...edge(c) },
      }
    },
  },
  Report: { over: at('./pencil/Report.css') },
  Empty: { css: at('./pencil/Empty.css') },
  Rows: { over: at('./pencil/Rows.css') },
  State: { over: at('./pencil/State.css') },
  Chart: { over: at('./pencil/Chart.css') },
  Loading: { css: at('./pencil/Loading.css') },
}
