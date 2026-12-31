## How an installed app runs, and the sandbox

An installed app runs like the space's own apps when the space has reason to
trust its release:

- yaks.app reviewed the release's code (the review an app gets before the
  gallery lists it), however it is installed;
- somebody in the space made the release; or
- it came from the same space, or from one of yaks.app's own.

Such a copy is served at `<space>.yaks.app/<app>/` on the space's origin, with
the browser's own `localStorage`, `sessionStorage`, IndexedDB and the sign-in
cookie, and its vocabulary is shared with the space's other apps the way theirs
is, except that a component it declares differently from theirs
[stays its own](https://yaks.app/docs/entities.md#type-conflicts-between-apps).
Like them, it can read and change everything in the space the person using it
can: the space is the trust boundary.

Any other copy, such as one installed by a link to a stranger's app nobody
reviewed, is installed in the sandbox, and the install's answer says so.

**The sandbox.** An owner of the space can let a sandboxed copy out with
`app_set(app, sandboxed: false)`, and isolate any installed app with
`sandboxed: true`. Every response the app serves then carries
`Content-Security-Policy: sandbox allow-scripts allow-forms allow-popups`, so
the browser runs it in an origin of its own. What changes:

- **Its API calls are authorized by a token, never the cookie.** The page's
  `<base href>` is `/<app>/~<token>/`, so relative paths work (`./app.js`,
  `import './api/client.js'`) and an absolute `/<app>/app.js` does not load.
- **Browser storage is provided by the platform.** `localStorage` keeps each
  signed-in person's keys in the app's store, up to a megabyte; `sessionStorage`
  lasts as long as the page. IndexedDB, `document.cookie` and service workers
  are refused, and so is the camera (and in Chrome, notifications).
- **Web Workers start from a `data:` or `blob:` address.** `new Worker(...)`
  runs the app's own scripts: a module worker's `location` is a `data:` address,
  a classic one's a `blob:` address. In a module worker, resolve files against
  `import.meta.url`, not `location`.
- **It has no access to the rest of the space.** Another app's address treats it
  as a stranger, its `/api/files/` endpoint refuses it, and from its next
  release (`app_deploy`) its vocabulary is installed in its own store only, and
  no other app uses it.
