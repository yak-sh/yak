/** Linen. A warm sheet in light, the same room at night in dark. */
import { inks } from './inks.ts'
import { beside, type Colors, type Theme } from './theme.ts'

let at = beside(import.meta.url)

export let linenLight: Colors = {
  bg: '#fdf7ee',
  surface: '#f7efe3',
  card: '#fffbf5',
  bubble: '#f8e0c8',
  border: '#efe3d2',
  border2: '#c9b7a6',
  muted: '#785b47',
  ...inks('light', '#523828'),
}

export let linen: Theme = {
  css: at('./linen.css'),
  colors: {
    bg: '#2b231f',
    surface: '#392d27',
    card: '#372c26',
    bubble: '#4e3b32',
    border: '#4d3d34',
    border2: '#756255',
    muted: '#c9b19c',
    ...inks('dark', '#f1e6d8'),
  },
}
