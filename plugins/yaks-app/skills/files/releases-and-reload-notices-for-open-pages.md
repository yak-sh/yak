## Releases and reload notices for open pages

`app_deploy` makes the draft a new release. Use the optional `message` to
describe what you changed and why in the person's terms, including what they can
now do or see. If you omit it, the release summarizes the file changes. Before
changing an existing app, read its recent release notes in `app_files` with
`op: 'read'` or `op: 'list'`. `app_versions` shows the version history, and the
app's Git history uses each note as its commit message. Sign in with
`yak auth yaks.app` to set up the Git credential helper for your yaks.app
spaces. Then clone the space with Git.

```sh
yak auth yaks.app
git clone https://jeff.yaks.app/.git
```

Replace `jeff` with your space slug. Each app is under `apps/<slug>/`. For one
app's history, clone `https://<space>.yaks.app/<slug>.git`. The helper hands Git
a short-lived grant for the space when you clone, fetch or push.

Owner and editor seats can push from either clone. In a space clone, push to
`main`.

```sh
git push origin HEAD:main
```

Each space commit releases the apps whose files it changes and uses its full
commit message as their release note. If an app fails to release, Git reports
the app and cause. Pull before retrying a non-fast-forward push.

Erasing an app for good from the trash rewrites the space's history without it,
from the first commit that held it. A commit that changed only the erased app
stays in the history with its author and date, and its message becomes "Changed
an app since erased". In a clone made before, the next `git fetch` reports
`main` as a forced update, and `git pull` reports that the branches have
diverged. Keep any commits of your own on another branch, then run
`git reset --hard origin/main` to take the rewritten history. A clone made
before the erasure keeps everything it had already fetched, the erased app's
files included, and the platform cannot remove them from it. A push that would
bring any of it back, such as a merge of the old `main` or a commit holding the
erased app's folder, is refused with the commit it names; move your own commits
onto the rewritten history and push again. An app in the trash keeps its history
until it is erased.

In an individual app clone, use `git push origin HEAD:draft`. This stages the
commit for `app_deploy`, which releases the draft and advances the app’s `main`
branch. Once that draft is released or discarded, pushing the same commit again
opens a new draft of it, unless the app is already serving that commit.

    app_deploy(app: 'church', base: 19, message: `Adds a Christmas services
    page and links it from the home page's menu.

    The church asked for one page listing the Christmas Eve and Christmas Day
    services; it reads the service rows, so new ones show up without a deploy.
    The menu now has five entries, so it wraps to two lines on a phone.`)

Use `app_deploy` or `yak admin push` for a single app release. Pass `if_live` to
`app_deploy` when the release must not proceed if the live version changes. Use
`0` before the first deploy. `confirm: true` can override a stale `base`, but
cannot override `if_live`.

For `yak admin push`, update a checkout that is behind `origin/main` for the
app's source before pushing. Use `app_rollback` to restore a retained release. A
commit that touches several apps goes through native Git push to the space
repository.

An already-open page keeps its release's file URLs, but its data is live: a
newer release may change the contract that page uses. The platform checks for a
new release when one is pushed through the app's own socket, when that socket
opens or reconnects, when the page becomes visible again, and on a persisted
`pageshow` (returning from the browser's back-forward cache). The return checks
run at most once a minute. A page with no socket that never hides does not learn
of a release until one of those moments.

The reload level is derived by **comparing the page's version with the newest
version**, not just from the last deploy:

- Identical file manifests mean **no notice**, even after a rollback or an
  explicit required mark.
- Dropping or retyping a declared component, tool or property, or crossing any
  release marked `reload: 'required'`, means **required**.
- Other file changes, including additive vocabulary changes, mean **optional**.

A deployer can raise the level for a contract the vocabulary does not describe:

    app_deploy(app: 'recipes', reload: 'required',
      message: 'Reload open pages so they use the new recipe fields.')

Use this when, for example, a worker route or the meaning of a value sent to a
peer changes incompatibly. The only explicit value is `'required'`. Leaving
`reload` out means **derive from the releases**, not "force optional"; a
deployer cannot lower a required change. `app_rollback` compares the page with
the kept version now live, including backward moves; dropping words or crossing
a required mark requires reload. `app_update` carries required marks from the
source releases it crosses. The identical-files rule still takes precedence.
Neither operation rolls back saved data; plan any store migration with the
release.

### Updates in an open page

A stylesheet update loads the new sheets before swapping them in. Changes to
HTML, `copy.json` and the assets they reference update the document in place,
keeping focus, scroll, open dialogs and typed values. Draft previews apply these
edits as each write arrives.

A script change shows a reload notice by default. To opt a same-origin module
into running again on an open page, declare it in the HTML:

```html
<script type="module" src="./theme.js" data-yak-hot></script>
```

Use this for an entry that can run again safely, such as a module that sets a
class from the current theme. The declaration must be present on both versions
of the page. Changed inline scripts, other script entries, and required releases
still need a reload.

The platform emits a cancelable **`yak-release` event on `window`** when it
learns of a changed release. Its `detail` includes `{version, reload}`. An
optional notice says **"A new version of this app is out"**, with Reload and
Dismiss. A required notice says **"This app has changed. Reload to keep using
it"**, with Reload. Reload saves the current tab's typed values before
reloading. Save or clear passwords and selected files before reloading.

### Custom reload notice

Call `event.preventDefault()` **synchronously in the listener** to suppress the
platform notice, then draw your own. Canceling hands the update to your app.
Keep a required notice visible, and let only an optional notice be dismissed.
Use `event.reload()` for the Reload action to preserve the open tab's drafts.

For example, put this notice in normal page flow, beside (not over) your form:

```html
<aside id="release-notice" hidden aria-live="polite">
  <p id="release-message"></p>
  <button id="release-reload" type="button">Reload</button>
  <button id="release-dismiss" type="button">Dismiss</button>
</aside>
```

Run this script after those elements exist. The form and its unsaved values are
untouched; reload happens only on the button click. For a required change, help
the person copy unfinished work before clicking it.

```js ignore
let notice = document.querySelector('#release-notice')
let message = document.querySelector('#release-message')
let reload = document.querySelector('#release-reload')
let dismiss = document.querySelector('#release-dismiss')

window.addEventListener('yak-release', (event) => {
  event.preventDefault()
  let { reload: level } = event.detail
  message.textContent = level == 'required'
    ? 'This app has changed. Copy unfinished work, then reload to keep using it'
    : 'A new version of this app is out'
  dismiss.hidden = level == 'required'
  dismiss.onclick = () => {
    notice.hidden = true
  }
  reload.onclick = () => {
    event.reload ? event.reload() : window.location.reload()
  }
  notice.hidden = false
})
```

This event is for the app's own releases, not for platform releases or a
borrowed app's releases. The script is supplied by the platform; there is no
client library upgrade or app rebuild needed to receive it.
