/** Clover. A linen ground, quiet cards and softly raised controls. */
import { native as buttons } from './Button.ts'
import { native as cards } from './Card.ts'
import { inks } from './inks.ts'
import { native as transcript } from './Transcript.ts'
import { beside, type Colors, type Skin, type Theme } from './theme.ts'

let at = beside(import.meta.url)

export let cloverLight: Colors = {
  bg: '#fcf6ea',
  surface: '#f3ead9',
  card: '#fffcf6',
  bubble: '#f6dec0',
  border: '#e6d9c5',
  border2: '#bdaa91',
  muted: '#755d49',
  ...inks('light', '#493323', '#3d703d'),
}

export let clover: Theme = {
  css: at('./clover.css'),
  colors: {
    bg: '#27221c',
    surface: '#302a23',
    card: '#3b3229',
    bubble: '#51412d',
    border: '#514639',
    border2: '#826e5c',
    muted: '#dac5ad',
    ...inks('dark', '#f8ebd9', '#b4d995'),
  },
}

let radius = 14
let control = 10

export let cloverSkin: Skin = {
  base: { over: at('./clover/base.css') },
  Surface: { over: at('./clover/Surface.css') },
  SideNav: { over: at('./clover/SideNav.css') },
  Toolbar: { over: at('./clover/Toolbar.css') },
  Sidecar: { over: at('./clover/Sidecar.css') },
  Check: { over: at('./clover/Check.css') },
  Tabs: {
    over: at('./clover/Tabs.css'),
    native: (c) => ({
      Tabs_Tab: { color: c.muted, borderRadius: control },
      'Tabs_Tab-on': { backgroundColor: c.card, color: c.accent },
    }),
  },
  Button: {
    over: at('./clover/Button.css'),
    native: (c) => ({
      ...buttons(c),
      Button: {
        color: c.text,
        backgroundColor: c.card,
        borderRadius: control,
        fontWeight: '700',
      },
      'Button-quiet': {
        color: c.accent,
        backgroundColor: 'transparent',
        paddingHorizontal: 6,
      },
      'Button-round': { borderRadius: 99 },
    }),
  },
  Field: {
    over: at('./clover/Field.css'),
    native: (c) => ({
      Field: {
        color: c.text,
        borderRadius: control,
        borderColor: c.border2,
        backgroundColor: c.card,
      },
      'Field-bare': { borderWidth: 0, backgroundColor: 'transparent' },
    }),
  },
  Select: {
    native: (c) => ({
      Select: {
        borderRadius: control,
        borderColor: c.border,
        backgroundColor: c.card,
      },
    }),
  },
  Card: {
    over: at('./clover/Card.css'),
    native: (c) => {
      let look = cards(c)
      return {
        ...look,
        Card: {
          ...look.Card,
          borderRadius: radius,
          borderWidth: 1,
          borderColor: c.border,
        },
      }
    },
  },
  Transcript: {
    over: at('./clover/Transcript.css'),
    native: (c) => {
      let look = transcript(c)
      return {
        ...look,
        Transcript_Bubble: {
          ...look.Transcript_Bubble,
          borderRadius: radius,
          borderBottomRightRadius: 5,
          paddingVertical: 11,
        },
      }
    },
  },
}
