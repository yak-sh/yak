---
name: storage
description: "Realtime Sync and Persistence (yaks.app). Choose which component values stay in one page, reach the store, or are relayed to other pages. Learn sync, durable, pace and save through Mossvale's saved positions and Holdfast's timed creatures, including disconnects, local drafts and the difference between relay and storage."
---

# Realtime Sync and Persistence

A multiplayer app has values that belong in different places: a player's earned
items, their moving position, and the panel open on their screen. Choose for
each **component**, the named set of properties an entity carries, rather than
for the whole entity. A hero can have a stored `player` component and a relayed
`motion` component on the same entity.

Back to the map: <https://yaks.app/docs.md>. Declaring components and their
properties: <https://yaks.app/docs/components.md>. Reading and writing them from
a page: <https://yaks.app/docs/store.md>.

## Sections

The rest of this page is in the files beside this one, a file for each section.
Read the ones your task needs. They are listed in the page's order: a section
that one of them calls above, below or next is in this list.

- [Who receives a write: sync](who-receives-a-write-sync.md): A row this browser
  keeps: local
- [How long a value is kept: durable](how-long-a-value-is-kept-durable.md):
  Keeping typed input: drafts
- [Write rate limits: pace](write-rate-limits-pace.md)
- [Saving snapshots of relayed values: save](saving-snapshots-of-relayed-values-save.md)
- [Taking over relayed values from another page](taking-over-relayed-values-from-another-page.md)
