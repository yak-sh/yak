## Input controls and the HUD

`@yaks/game/controls` maps keyboard, pointer, touch and gamepad input to actions
you name. **`Controls`** is the page-only component holding keys, gestures,
pending actions and preferences on an entity the app chooses. `listen` gets that
bundle through `get` and writes its replacement through `onChange`.

This browser attachment assumes the page has composed `@yaks/game/vocab`, opened
`front`, chosen `controlsId`, and mounted `canvas`; it cannot run without those
browser resources:

```ts ignore
import { listen } from '@yaks/game/controls'

let hands = listen(
  canvas,
  canvas,
  () => ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName ?? ''),
  {
    touchStick: false,
    axes: {},
    turns: {},
    keys: { Enter: 'build', Space: 'wave' },
    tap: { 0: 'select' },
    gamepad: { buttons: { 0: 'build', 3: 'wave' } },
    cursor: (x, y) => [x, y],
    get: () => front.ent(controlsId) ?? { entity: { eid: controlsId } },
    onChange: (bundle) => {
      void front.mutate([bundle])
    },
  },
)
// In the frame: hands.read(dt) gives actions, orbit, zoom and pick.
// On unmount: hands.dispose().
```

`touchStick: false` lets a point-and-build game use the whole battlefield for
taps and orbit drags. A walking game can use the default left-hand stick.
Project `read(dt).pick` through the look's picking function; controls know no
world coordinates. Visible buttons should call the same app actions as keys and
gamepads, so the canvas is not the only way to play.

`@yaks/game/hud` supplies display-only `Grid`, `Party`, `Stats` and `Stick`,
plus their `kit` of CSS and terminal sheets. Holdfast's `ui.ts` renders `Stats`
from the run's derived gold, lives and wave values; its `main.ts` links the
stylesheet URLs from `kit`. It uses general buttons and panels from `@yaks/ui`
and controlled disclosure from `@yaks/ux`. The HUD never charges gold, owns a
selected tower or runs the simulation. Read values from the graph and send
actions back through the app.

This React view displays the gold value from the run snapshot using `@yaks/ui`.
The app supplies `root` and `gold`.

```tsx ignore
import { createRoot } from 'react-dom/client'
import { Badge } from '@yaks/ui/parts'
import { kits, themes } from '@yaks/ui/ui'
import { wear } from '@yaks/ui/wear'

await wear({ kits, theme: themes.gouache })
createRoot(root).render(<Badge>{gold} gold</Badge>)
```

Preact apps can use [the @yaks/preact plugin](https://jsr.io/@yaks/preact).
Declare `preact` as an npm dependency. The compiler uses Preact's JSX runtime
and resolves the kits' React imports through `preact/compat`.
