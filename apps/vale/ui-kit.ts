/** Vale's display-only parts and their carried stylesheet addresses, which
 * the game, the guide and the style guide draw with. */
import { beside, type Composition, type Kit, kits as base } from '@yaks/ui'
import * as orb from './kit/ValeOrb.ts'
import * as compass from './kit/ValeCompass.ts'
import { kit as game } from '@yaks/game/hud'
import { skin, theme } from './skin.ts'

let here = beside(import.meta.url)

export { ValeOrb } from './kit/ValeOrb.ts'
export { ValeCompass } from './kit/ValeCompass.ts'
export { Grid, Stats, Stick } from '@yaks/game/hud'

export let kit: Kit = {
  ValeOrb: {
    ...orb,
    Component: orb.ValeOrb,
    css: here('./kit/ValeOrb.css'),
  },
  ValeCompass: {
    ...compass,
    Component: compass.ValeCompass,
    css: here('./kit/ValeCompass.css'),
  },
}
export let kits = { game, vale: kit }
export let composition: Composition = {
  kits: { ...base, ...kits },
  theme,
  skin,
}
