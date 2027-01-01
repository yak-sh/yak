---
# A line of the Operator's glossary (@yaks/persona `## Topics`): the first
# paragraph is its cover, and the rest opens with read_open. `contains` is what
# it opens into, and `pages` the guide pages workers/yak/gen.ts lists under it.
topic: { name: app }
doc:
  title: App
requires: [draft, form]
contains: [work, building, options, icon]
pages: [
  culture,
  design,
  kits,
  toolkit,
  copy,
  store,
  components,
  querying,
  entities,
  storage,
  speed,
  code,
  tools,
  notes,
  files,
  errors,
  stats,
  sharing,
  mail,
  texts,
  wakes,
  models,
  sandbox,
  selling,
  maps,
  photos,
  games,
  voice,
  clipping,
  library,
]
---

Something a _Space_ made or installed, at its own address, with its own data.

An app starts private unless another access is chosen, and `app_set` changes it
at once, with no release:

- **private**: the space's members and the app's guests.
- **public**: anyone with the link reads it; only members write.
- **open**: anyone with the link also writes, and changes only what they added.

`commands` says what an app holds and does, with the notes kept on it.
