## Lists

A list whose items the person may add to, remove or reorder is a JSON array of
snippets in `copy.json`, and the element holding the items names it with
`data-copy-list`. Its child elements are its items, each one plain text:

```json
{
  "always": {
    "title": "Free on every plan",
    "items": ["Members and invitations", "Visitors to your apps"]
  }
}
```

```html
<ul class="Plan_List" data-copy-list="always.items">
  <li class="Plan_Item"></li>
</ul>
```

The platform draws an item for each snippet in the list, each one as the first
item is written: its tag and attributes. Write one item and leave the rest to
the file. An item holds no slots and no element of its own; a list whose items
need a link or a bold word keeps each item a snippet of its own, as above.
