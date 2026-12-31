## The app’s style guide

On a page that asks for the kit and has `data-yak-kit` on its `<html>`, buttons,
fields, dialogs and popovers, plain or from @yaks/ui, wear the kit's styles. The
app's own CSS comes after the kit's, so keep its controls the kit's and give the
app its look in the theme.

A look of the app's own, skeuomorphic or plain, is its theme. Set the tokens in
`theme.css` and check `style-guide` in light and dark:

- colors by role: `--bg`, `--surface`, `--card`, `--text`, `--muted`,
  `--accent`, `--border`, `--border2`
- type and shape: `--font`, `--size`, `--small`, `--radius`, `--shadow`, `--gap`
- buttons: `--button-fill` and `--button-padding`; the primary button
  (`mod="go"`) is filled with `--accent`, its words white or black, whichever
  reads on it
- control height: `--control-height`, which every button, field and select
  stands at, and `--control-small`; a row of smaller controls sets
  `--control-height: var(--control-small)`; on a touch screen both are 44px

The app's own pieces, which are not controls (a flash card, a game board, a
ledger page), take whatever look its CSS gives them.

The guide renders the kit’s `specimens()`. For an app component, export
`description` and `specimens()` beside the component. In the guide’s page
module, render them with the same gallery:

```tsx ignore
import { createRoot } from 'react-dom/client'
import { SpecimenGallery } from '@yaks/ui/guide'
import * as PhotoPicker from './photo-picker.tsx'

createRoot(document.querySelector('#app-specimens')!).render(
  <SpecimenGallery entries={{ PhotoPicker }} />,
)
```
