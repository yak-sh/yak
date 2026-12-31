## Skin selection

An app can offer several skins and load just the one each person picks. Give
each skin its own stylesheet. For a page that uses a shared kit sheet, put the
skin link after the kit and before the app's layout. List the skin URLs in
`data-skins`. The browser fetches only the URL in `href`.

```html
<link rel="stylesheet" href="dawn.css"
  data-skins='{"dawn":"dawn.css","dusk":"dusk.css"}'>
```

For a saved preference, render the link with the chosen URL in `href` on the
first response. A static page can omit `href` until it reads the preference. Use
`skinChoice` to fall back to the first option if a preference is missing or a
skin has been retired.

```ts ignore
import { skinChoice, wearSkin } from '@yaks/ui/skins'

let choices = [{ name: 'dawn' }, { name: 'dusk' }] as const
let applySkin = (saved?: string) => wearSkin(skinChoice(choices, saved).name)
```

Call `applySkin` when the preference changes. The existing link updates in
place, so a person can keep typing without a page reload.

For an agent that answers visitors and can save records, see
[Embedded Operator Chat](../chat/SKILL.md).
