## Platform dependencies and vocabulary

A **platform dependency** is a package supplied by the running yaks.app release,
named with `"platform"` in `package.json`. A React game can use these
dependencies:

```json
{
  "dependencies": {
    "@yaks/client": "platform",
    "@yaks/game": "platform",
    "@yaks/graph": "platform",
    "@yaks/query": "platform",
    "@yaks/stage": "platform",
    "@yaks/sync": "platform",
    "@yaks/ui": "platform",
    "@yaks/ux": "platform",
    "@yaks/vocab": "platform",
    "@yaks/voxel": "platform",
    "react": "^19.3.0",
    "react-dom": "^19.3.0",
    "three": "^0.186.1"
  }
}
```

Write your page module as `main.tsx` when it contains JSX and load it with
`<script type="module" src="main.tsx"></script>`. Declaring `react` selects the
React JSX runtime. `app_deploy` compiles it; a platform dependency is not
installed from npm. Ordinary npm dependencies still use versions and
`package-lock.json`. Three.js is one shared module between the page and toolkit,
not a second engine instance inside each package. Import toolkit subpaths from
their package, such as `@yaks/game/controls` or `@yaks/voxel/three`; declare the
package root in `dependencies`.

A dependency also brings its **vocabulary**: the components and properties it
declares. The store composes a dependency's stored and relayed components with
the platform's and your `vocab.json`. Don't copy those components into
`vocab.json`: a duplicate declaration refuses the deploy. A dependency adds no
rules, tools or effects to the store just by being named. Removing a dependency
does not erase rows already stored under its vocabulary. The complete
composition and removal rules are in <https://yaks.app/docs/code.md>.

`@yaks/game` supplies the page-only `Controls` component; the pure rules,
`@yaks/stage` and `@yaks/voxel` add no stored components. `Controls` has
`sync: none`, so it does not enter the store's vocabulary. Compose the `docs`
export from `@yaks/game/vocab` into the **page** vocabulary before using
controls. Holdfast also composes `@yaks/ux/vocab` for page-only interface
choices. Its `main.ts` adds only definitions absent from the fetched
`./api/vocab.json`, so no component the server declares is declared twice.
