## The platform's `@yaks/` packages

The `@yaks/` packages yaks.app is built from are also listed in `package.json`,
with `"platform"` in place of a version:

    {"dependencies": {"@yaks/client": "platform", "@yaks/canvas": "platform"}}

Only `@yaks/` toolkit packages use `"platform"`. For `react`, `react-dom`,
`preact`, and other npm packages, use an npm version or range instead.

A `"platform"` dependency is never fetched from npm. The compile gives the page
the copy that the current release of yaks.app runs, so the page and the store it
talks to always use the same version.

For data on a page, follow
[Live data and collaboration](https://yaks.app/docs/store.md#live-data-and-collaboration).

The package's components are added to the app's store as well. From the deploy
that names a `"platform"` dependency, the store keeps and relays every component
the dependency declares, the same as the app's own components: a page saves
`@yaks/canvas`'s `card` without `vocab.json` declaring `card` again. A component
the package keeps only on the page (`"sync": "none"`) stays on the page, a
package that declares no components adds none, and a component every app's store
already has is unchanged.

- If `vocab.json` declares a component that a `"platform"` dependency also
  declares, the deploy is refused with an error naming the component and both
  declarations: rename yours, or remove the dependency. The deploy is also
  refused when two dependencies declare the same component.
- When a deploy or a rollback no longer names a dependency, its components are
  kept while any data is stored in them, so saved data stays readable. If its
  components hold no data, they are removed with the dependency.

For a working game that uses these dependencies, including page-only controls,
shared Three.js and the components its store keeps, see Multiplayer Games:
<https://yaks.app/docs/games.md>.
