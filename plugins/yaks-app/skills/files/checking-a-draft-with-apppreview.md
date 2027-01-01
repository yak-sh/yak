## Checking a draft with `app_preview`

Build and check the app through the connector before releasing it. No local
checkout, shell or computer is needed:

1. Write the files with `app_files`, or copy them from the sandbox with
   `sandbox_ship`.
2. Call `app_preview(app: 'recipes', width: 390, height: 844)` for a phone, then
   `app_preview(app: 'recipes', width: 2560, height: 1300)` for a wide monitor.
3. Read the screenshot, console messages, JavaScript errors, HTTP status, the
   layout lines (whether the page fits the window's width, what reaches past its
   edge when it scrolls sideways, and which boxes their text spills out of) and
   WCAG 2.1 AA accessibility report. Fix the reported problems before deploying
   and preview again. Each problem names its rule, element and one-line fix.
4. Release with `app_deploy` and share the released app's URL.

A preview shows the draft's copy of each file it changed beside the live copy of
every other file, as releasing it would. When a release since the draft opened
changed one of the draft's files too, `app_preview` names those files. An error
in that preview may come from the draft's older copy calling code the release
changed, so bring the live changes into the draft before releasing it.

Opening a draft preview after the platform compiler toolkit changes rebuilds the
preview on demand, even if the draft was not edited. The preview link and its
data branch stay the same.

A preview link opened while its draft is still building shows a page that says
so and tries again until the preview is ready. Files that need the new build
wait for it. A compiled script whose URL already names its content can load
while the next build runs, as long as the preview link still allows access.

`app_preview` never returns that page as the app. If it meets it, when it opens
the draft or because a file changed while it was looking, it starts again from
its first step, for up to 30 seconds after it first met it. Steps that write to
the draft's data can then run twice. A draft still building after that gets a
refusal that says so, with no screenshot or page check: preview it again once
nothing is changing its files.

`app_preview` waits and retries browser allocation when the browser service is
rate-limited. If the browser still cannot open within the preview's time limit,
the preview returns `browser_timeout`; retry the preview.

A new app is released this way as soon as its first draft works: its first
version serves at `https://<space>.yaks.app/<app>/`, private to the space when
`app_new` made it `access: 'private'`. A change to an app that is already live,
and each of the Options, is shown to the person at its draft's link.

Pass an open draft id as `draft` to choose a draft. Omit it to preview this
conversation's only current draft or the app's only current draft. Use
`released: true` to preview the live app. Wait for `app_deploy` to report
success before previewing a new release. During deployment the previous release
may still serve. A released or discarded draft id is closed. When no draft is
open, an `app_files` write without `draft` opens a new one.

`path: 'about/'` opens another page. `wait` is milliseconds after
DOMContentLoaded to capture asynchronous rendering and diagnostics, from 0 to
3000. Left out, the capture comes once the page has loaded nothing for 200 ms,
within 1000 ms, or within 5000 ms while a request for its data is still out.
`screenshot: false` omits the PNG. With `steps`, the browser still runs the
steps and returns page diagnostics. With no steps, it returns only the preview
URL and skips the browser. `width` and `height` are 240 to 2560 CSS pixels
(default 1280 by 900).

`for` takes who the app is for, in the person's own words. A model shown only
the words the app's pages show, and those words, names each line a visitor would
find odd, and the preview returns those lines with the rest: rewrite them.
`keep: true` on a preview of the release saves its screenshot as the picture of
the current release.

Use `steps`, up to six of them, to interact with the page before capturing it.
For example, `steps: [{type: 'Basil', into: '#name'}, {press: 'Enter'}]` fills
and submits a field. The steps run against the draft's isolated rows. With
`released: true`, a private app opens with your sign-in, and the steps can
change live rows. Use `{history: 'back'}` and `{history: 'forward'}` to check
view navigation.

The accessibility report uses a vendored axe-core checker, including WCAG 2.0
and 2.1 A and AA rules. `accessibility.problems` lists every affected element;
`accessibility.review` lists elements needing manual review. The chat reply
shows up to 30 problems and five review items, with remaining counts. Findings
never refuse a preview or release. Automated checks do not prove conformance;
check keyboard use, reading order and content as well.

The URL is the draft's short link, `https://<space>.yaks.app/<app>/~<code>/`:
`draft` names it, else this conversation's own, else your one open draft. Anyone
holding it opens the preview with no sign-in, on a TV or another device, so keep
it to whom it is for. The link does not expire, and `app_preview` gives the same
one each time. It opens until the draft is discarded or
`app_preview(app: 'recipes', draft, revoke: true)` ends it; leave out `draft` to
end every preview link of the app. Once the draft is released it shows what was
released with read-only access to shared live rows, even in a private app.
Preview links do not sign in as anyone or show personal rows, including through
the preview worker’s store bindings. Each draft has a link and a branch of the
app's store of its own, so several drafts preview side by side. The preview
reads the app's shared rows as they stood when the draft was first previewed, in
the draft's vocabulary, and what its pages write stays on the draft's branch.
Files its pages upload, whole or in parts, keep their rows on that branch too,
as do whole-file uploads through `env.STORE` or `env.APP` in the draft worker.
See [Backend Code](../code/SKILL.md) for the worker bindings.

Shared previews open without a yaks.app session and have no feedback pill. On
the published app, signed-in visitors can choose **Send feedback** to start a
private conversation with the app's Operator. See
[Feedback from a page](../errors/feedback-from-a-page.md#feedback-from-a-page).

Releasing the draft releases its files, vocabulary and worker; the rows its
pages wrote stay on the branch, out of the live app, and the answer says how
many. They merge only when asked for: `app_deploy` with `rows: 'all'` merges
them as it releases, and `app_deploy` naming the released draft with
`rows: 'all'` merges the rows it left, releasing nothing. Until then the branch
stays, and `app_files` `op: 'discard'` naming the draft drops it and them. A
release of code and copy leaves the people's own rows as they are, with nothing
written to try the draft out among them.

A merge takes each property against its value when the draft was first
previewed: one only the preview changed takes the preview's value, and one the
live app changed meanwhile keeps the live value, so nobody's live writes are
lost. A property both changed is asked of the person who merged it, in their
Updates, with its value then, the draft's and the live app's; nothing else the
preview wrote merges until each is answered, and a live change made after they
were asked is asked about again rather than written over. Once merged, the
branch is dropped. Discarding an unreleased draft drops its branch and what its
pages wrote. A draft that changes a word in a way `app_deploy` would refuse is
refused in its preview the same way. An app no release has seeded yet takes its
draft's seed files on the branch, as its first release would, and a seeded app
takes a changed seed there as its next release would: new fixed-eid rows, and
new values where nobody has changed the row since. A draft whose
`wrangler.jsonc` binds `d1_databases`, `r2_buckets`, `vectorize`,
`durable_objects` or `migrations` is refused a preview, since those run only in
a release: release it with `app_deploy` and preview with `released: true`.
