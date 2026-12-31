## Slots

A slot is a named part of a snippet that an element fills. The marked element's
child with `data-copy-slot="<name>"` takes the place of `%{name}`, and that
child can name a snippet of its own:

```html
<p data-copy="cost.limits">
  <a href="/pricing" data-copy-slot="plans" data-copy="cost.plans"></a>
</p>
```

With the `copy.json` above, this is served as

```html
<p
  data-copy="cost.limits">Tax is included. Going over a limit never deletes your apps or data. <a href="/pricing" data-copy-slot="plans" data-copy="cost.plans">Compare plans and limits</a>.</p>
```

The sentence stays one snippet, so whoever edits it can move the link within it,
and the link keeps its address and its own snippet. A slot with no child to fill
it is shown as its `%{name}`, so a missing part shows by name rather than as a
gap.

Use a slot for anything inside a sentence that is not plain text: a link, a
`<strong>`, a number the page computes (`<span data-copy-slot="count">`).
