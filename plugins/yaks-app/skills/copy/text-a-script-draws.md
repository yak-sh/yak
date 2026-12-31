## Text a script draws

A script can read the default file from `./copy.json`. In a multilingual app,
read `./api/copy?lang=<tag>` using the document's language to get the matching
copy with default fallback. Resolve the endpoint from the app's mount. Mark the
text the script draws with `data-copy` so it can be edited on the page.

```js ignore
let copy = await (await fetch('./copy.json')).json()
let text = (key) =>
  copy[key] ?? key.split('.').reduce((o, part) => o?.[part], copy)

let empty = document.createElement('p')
empty.dataset.copy = 'list.empty'
empty.textContent = text('list.empty')
list.append(empty)
```

Fetch it beside the page's other first reads, not after them
(<https://yaks.app/docs/speed.md>). A message built from data, such as "3 items
left", is a snippet with a slot, `"list.left": "%{count} items left"`, with the
number placed where the slot is.

Read saved data from the app's store. See
[Building an installable app](https://yaks.app/docs/sharing.md#building-an-installable-app)
for what belongs in the store and what ships with a copy.
