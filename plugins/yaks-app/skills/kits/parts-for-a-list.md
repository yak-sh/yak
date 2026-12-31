## Parts for a list

Place `Search` on the right of the page’s `Toolbar`, after `Toolbar.Text` and
before tabs and actions. On narrow screens the field expands from a search icon
when focused. For a list with `id="apps"`, use
`<Search label="Search apps" controls="apps" items="li" />` and call
`searchLists(document)` from `@yaks/ux/search` once to filter as you type.

For
[search across pages](https://github.com/yak-sh/yak/blob/main/packages/ux/README.md#search-across-pages),
give `jump` from `@yaks/ux/jump` a source from each page or plugin. Use `list()`
for links you can filter locally and `find(query, signal)` for full-text search.
Each source should return only destinations the person can open. Pass
`jump(sources)` to `palette` from `@yaks/ux/palette` as its second argument,
after `document`.

Keep quotes intact in `find` so a search for `"all updates"` matches that
phrase. Set `fullText` on a result to show it below the shortcuts. A shortcut
can provide `run()` to open a pane in place. Give it a stable `href` so the
palette can recognize it when another source offers the same destination.

A list read from the store is drawn through `Answer` from `@yaks/ux`, given
`useAnswered(app, filter)`: it says `Loading…` until the store answers, draws
`Empty` with what `empty` holds when it answered nothing, and an `ErrorNotice`
with the store's reason when it refused, so the page draws only the rows. Rows
already on screen stay while the next answer comes.

Use one `Rows.Item` per entry in `Rows`. Inside `Rows.Main`, put the title in
`Rows.Name` and a short description in `Rows.Meta`. Each truncates to one line.
Put longer text in `Rows.Detail` so readers can see the full message, as in the
visitors' book above.

For an expandable row, use `Disclosure` with `mod: 'row'` and put `Rows.Name`
with `mod: 'line'` directly in its summary. Opening the row shows the full
title, wrapped to fit.

Use `menuOf(id)` on the row and `MoreMenu` from `@yaks/ux/context-menu` with the
same menu `id`. In a React entity renderer the menu inherits the entity. When
drawing several rows together, pass each menu its own `entity: { eid, title }`.
The [Operator panel](../store/SKILL.md) offers an Ask action in the menu and
attaches the selected entity to the question.

Place `Rows.Mark` before `Rows.Main` for an icon. Follow `Rows.Main` with
`Rows.Status` and `Rows.Actions` to align status and controls across the list. A
`Rows.Open` link inside `Rows.Name` opens the entry from anywhere on the row
while the controls keep their own actions.

For a list of choices, use `Tile` with `Tile.Title` and `Tile.Sub`, and set
`mod: 'on'` on the selected tile. Use `Empty` for an empty-state heading and a
line saying how to start. Progress toward a number is `Meter`; a series over
days is `sparkline` or `columns` from `@yaks/ui/chart`; a table whose columns
sort is `Sort` from `@yaks/ux` over `Table`. Every part is listed with its
pieces and variants in the @yaks/ui README at <https://jsr.io/@yaks/ui>.
