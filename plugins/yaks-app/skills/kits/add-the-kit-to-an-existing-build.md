## Add the kit to an existing build

If you made the app with `blank: true` or already have an app, you can add the
kit without recreating the app. Add `"@yaks/ui": "platform"` to `dependencies`
in `package.json` without replacing the dependencies already there. If you
declare `react` or `react-dom`, use npm versions for them, not `"platform"`. In
each page module that uses the kit, load its styles before rendering:

```ts ignore
import { wearStock } from '@yaks/ui/stock'

await wearStock()
```

`wearStock` links the kit's stylesheet ahead of the page's own, so `theme.css`
and the app's CSS come after it. When yaks.app serves a page whose scripts
import `@yaks/ui/stock`, it links that stylesheet in the page's head already, so
the page's first paint has the kit's styles and `wearStock` finds the link in
place. A page that doesn't ask for the kit doesn't get it.
