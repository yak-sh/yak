## Packages

A **kit** is a set of ready-made interface parts. yaks.app supplies two, as
platform dependencies (named `"platform"` in `package.json` instead of a
version):

- **@yaks/ui**: the parts a screen is drawn from, each a React component with
  its own stylesheet: `AppShell`, `IconButton`, `Card`, `Form`, `Button`,
  `Notice`, `Rows`, `Tile`, `Empty`, `Stamp`, `Meter`, `Tabs`, `Table` and more,
  and `@yaks/ui/chart` for sparklines and columns.
- **@yaks/ux**: behaviour over those parts, in the table above. A **draft** is
  what a person has typed, kept in the store until it is saved, so a
  half-written entry survives a reload, a second tab and another device, and a
  failed save keeps it and says why.
