## Unsupported filters

An app's store refuses one part of the wider platform grammar, with a message
that names it, rather than doing something else:

    .doc&work=build       → work lanes are not served by this store

`.kind=` knows the platform's own components only (`.kind=task`,
`.kind=comment`); a component the app declares is not a kind to it, and
`.kind=recipe` is refused. Ask for the component instead: `.recipe`.
