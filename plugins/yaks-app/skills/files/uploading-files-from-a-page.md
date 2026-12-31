## Uploading files from a page

Use the client’s upload queue for files a person adds to an app. The kit drop
zone accepts a folder, a drop, or a picker selection and shows each file’s
progress. Add `@yaks/ui` and `@yaks/ux` as platform dependencies and load the
[kit styles](../kits/the-apps-style-guide.md#the-apps-style-guide).

Put `<div id="uploads"></div>` on the page and run this from its TypeScript
module:

```ts ignore
import { bindUploads } from '@yaks/ux/upload'
import { kits, themes } from '@yaks/ui/ui'
import { wear } from '@yaks/ui/wear'

let { uploads } = await import(new URL('api/client.js', document.baseURI).href)
await wear({ kits, theme: themes.linen })
bindUploads(document.querySelector<HTMLElement>('#uploads')!, await uploads())
```

Call `uploads()` when the page opens. The queue keeps each chosen file in
IndexedDB in this browser, scoped to the app and account, until the server
confirms it. Every file goes up in parts, and a file continues with the parts
the server still needs. The queue keeps trying on its own: after a dropped
connection, a request the connection stopped answering, a locked phone, or a
closed tab. Files left unsent go on as soon as any page of the app opens again,
whether or not that page shows its uploads. A file chosen with no connection is
kept and goes when the connection returns. When the space is out of room, files
wait and are tried again every five minutes, saying why. Only a refusal (a file
the app does not take, or a person who may not upload) stops a file, and the
file is kept with a Retry button. The drop zone says how many files are in and
how many are still going. Keep the page open until it has saved the selected
files to the queue.

When you are signed in, the app store keeps your pending filenames and sizes. If
the browser clears its cache, or you open the app on another device, the drop
zone names the files to pick again. Pick the same file or folder to resume its
existing upload. Cancelling deletes the pending row. Completing the upload turns
it into an attachment. Both release the cached file. Guest queues use the
browser cache.

An app with its own picker can call `let queue = await uploads()` and then
`await queue.add(input.files)`. `queue.watch()` returns the current queue rows
and a subscription for changes. Each `upload{path, name, bytes, mime, status}`
records the file; `upload_parts{size, sent}` shows accepted parts, and
`upload_result{blob, attachment, url, mime, bytes, w, h}` holds the completed
upload. These rows live in the page's graph. The blob door writes
`attachment{blob, mime, name}` in the app's store, so other pages and workflows
can read it with an ordinary store query. A photo app can watch `.attachment&*`
to display new photos or use an attachment as workflow input.
