# @yaks/dom

A just-enough in-memory DOM for Preact to render against outside a browser.
Elements are plain objects. A change to the tree marks it **dirty**, and the
next microtask calls the **painter**: the code that reads the tree and draws it
on a screen. A painter only reads the tree, so the same app is one tree for each
of them:

- [@yaks/tui](../tui) paints it to a terminal.
- [@yaks/native](../native) paints it as native nodes a host, such as an iOS
  app, draws with its own widgets.

## Installing and painting

`install()` sets `globalThis.document` to this document and returns the render
`root` and `free`, which restores the earlier globals, so a process that also
holds a browser document keeps its own. `onPaint` registers the painter. Many
changes in one turn cause one paint.

```ts
import { install, onPaint, TElement, TText } from '@yaks/dom'
import { equal } from '@yaks/testing'

let { root, free } = install()
let screen = ''
let paints = 0
onPaint(() => {
  screen = root.textContent ?? ''
  paints++
})

let title = new TElement('h1')
title.appendChild(new TText('hello'))
root.appendChild(title)
await Promise.resolve()
equal([screen, paints], ['hello', 1])

onPaint(() => {})
free()
```

A change that moves no node, such as a scroll or a resize, asks for a paint with
`touch()`.

Preact renders into `root` through [@yaks/react](../react). This package depends
on neither, so this example is not run here:

```ts ignore
import { createElement as h } from 'react'
import { render } from '@yaks/react/draw'
import { install, onPaint } from '@yaks/dom'

let { root } = install()
onPaint(() => console.log(root.textContent))
render(h('p', null, 'hello'), root)
```

## Events

`click()` does what a browser does with it. A check box or radio flips and fires
`input` and `change`, a submit button submits its form, and a `summary` opens or
closes its `details`. `dispatchEvent` delivers any other event through capture,
target and bubble.

```ts
import { TElement } from '@yaks/dom'
import { equal } from '@yaks/testing'

let box = new TElement('input')
box.setAttribute('type', 'checkbox')
let changed = false
box.addEventListener('change', () => changed = true)
box.click()
equal([box.checked, changed], [true, true])

let form = new TElement('form')
let button = new TElement('button')
button.setAttribute('type', 'submit')
form.appendChild(button)
let submitted = false
form.addEventListener('submit', () => submitted = true)
button.click()
equal(submitted, true)
```

## Links and layout

A painter has no location to load, so `onNavigate` says how a pressed link is
followed. `place` records which element painted each segment of each line, and
`getBoundingClientRect` and `checkVisibility` measure an element by that record,
in character cells.

```ts
import { onNavigate, place, TElement } from '@yaks/dom'
import { equal } from '@yaks/testing'

let link = new TElement('a')
link.setAttribute('href', '/next')
let followed = ''
onNavigate((href) => followed = href)
link.click()
equal(followed, '/next')

place([[{ text: '> ' }, { text: 'next', owner: link }]])
let { left, right, top } = link.getBoundingClientRect()
equal([left, right, top], [2, 6, 0])

onNavigate(() => {})
place([])
```

## Limits

It implements what Preact and the painters use, not the browser's DOM. There is
no HTML parser, style or layout engine, and selectors are a single tag,
attribute, class, id or `*`, or a comma-separated list of those.
