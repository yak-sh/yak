## Highlight a section or control

Give the target a stable name in its renderer. A link ending in
`#highlight=watching` can then open the page and point to that section.

```html
<section data-screen="watching" data-screen-label="Watching"
  data-screen-purpose="Scheduled work and changes the Operator watches for.">
  <h2>Watching</h2>
</section>
```

The Operator can read the label and purpose with the section's displayed
contents. To point to a row, use its entity ID in `data-eid`. Keep private
content inside an element marked `data-private`.

Pages with the Operator panel already follow highlight links. Elsewhere, call
`bindHighlights(document)` from `@yaks/ux/highlight` once at startup. From the
same module, `highlight(document, 'watching', 'Open a row for details')` scrolls
to the section, outlines it and returns its URL. The note stays out of the link.
Click or press Escape to dismiss it.
