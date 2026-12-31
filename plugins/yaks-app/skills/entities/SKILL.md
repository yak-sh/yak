---
name: entities
description: "Cross-App Data (yaks.app). Sharing data between apps: two of the person's apps writing components on the same entity (one eid) without copying it; which app a component lives in and its home app in a space; type conflicts; components across spaces; how a page reads a sibling app with store(); and how graph_query with no app named combines several stores into one bundle per entity."
---

# Cross-App Data

Two of the person's apps can write components on the same entity without either
app copying the other's data. This page covers which app a component lives in,
what a deploy reports when a component already has a home, what happens across
spaces, how a page reads a sibling app, and how `graph_query` combines one
bundle out of several stores.

## Sections

The rest of this page is in the files beside this one, a file for each section.
Read the ones your task needs. They are listed in the page's order: a section
that one of them calls above, below or next is in this list.

- [Shared entity ids (eids)](shared-entity-ids-eids.md)
- [Which app a component lives in](which-app-a-component-lives-in.md)
- [A component's home app](a-components-home-app.md)
- [Type conflicts between apps](type-conflicts-between-apps.md)
- [Components across spaces](components-across-spaces.md)
- [Reading a sibling app from a page](reading-a-sibling-app-from-a-page.md)
- [graph_query with no app named](graphquery-with-no-app-named.md)
- [Example: a reading list and a lending app](example-a-reading-list-and-a-lending-app.md)
