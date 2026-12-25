/**
 * An app alone in the window (`windowPath`): its live address filling the
 * screen under a slim bar back to the space's Dashboard. A home-screen
 * yaks.app opens its Dashboard's apps here. Its window keeps to yaks.app's
 * address, so an app at the space's own host would open in a sheet over it;
 * framed here, it stays in the window. The app draws its own side-car, the
 * only one on the screen.
 *
 * @module
 */
import { createElement as h } from 'react'
import { Button, type El, Icon, Toolbar } from '@yaks/ui/parts'
// @ts-types="@yaks/ui/lucide"
import ArrowLeft from 'lucide/dist/esm/icons/arrow-left.mjs'

/** What the framed app may ask its window for, as it could standing alone. */
export let ALLOWED: string = [
  'autoplay',
  'camera',
  'clipboard-read',
  'clipboard-write',
  'display-capture',
  'fullscreen',
  'geolocation',
  'microphone',
  'screen-wake-lock',
  'web-share',
].join('; ')

/** The app at `src` alone in the window, with a way `back` to the space's
 * Dashboard. */
export let appWindow = (
  at: { src: string; back: string; title: string },
): El[] => [
  h(
    Toolbar,
    { key: 'bar', mod: 'compact', className: 'AppWindow_Bar' },
    h(
      Button,
      { href: at.back, className: 'AppWindow_Back' },
      h(Icon, { of: ArrowLeft }),
      'Dashboard',
    ),
  ),
  h('iframe', {
    key: 'app',
    className: 'AppWindow_Frame',
    src: at.src,
    title: at.title,
    allow: ALLOWED,
  }),
]
