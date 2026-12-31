---
name: toolkit
description: "The Toolkit (yaks.app). Everything a yaks app builds with, whichever starter it began from or none: every part of the UI kit (@yaks/ui and @yaks/ux), every @yaks package an app imports as a \"platform\" dependency in package.json, with what each one is, and the platform's features (live data, sign-in, files and uploads, models, mail, phone numbers and texts, payments, schedules, maps, games, voice) with the guide page for each. Read from the packages' own manifests, so it lists what there is today."
---

# The Toolkit

Start from the [yaks app standard](https://yaks.app/docs/culture.md). In the
connector, use `guide` with `page: 'culture'`.
[All guides](https://yaks.app/docs.md).

Every yaks app builds with all of this, whether it began from the UI kit starter
`app_new` stages, from `app_new` with `blank: true`, or from files of its own. A
package here is a dependency an app names as `"platform"` in the `package.json`
beside its `index.html`, in place of a version, and imports from any page module
or worker:

```json
{ "dependencies": { "@yaks/ui": "platform", "@yaks/maps": "platform" } }
```

`app_deploy` compiles it against the packages this platform serves today. The
kit's parts are imported by name, `import { Button, Card } from '@yaks/ui'`;
[UI Kits](https://yaks.app/docs/kits.md) says how a page wears them and which
part draws which control.

Use `app_test` to run [app tests](https://yaks.app/docs/code#app-tests) from a
draft or the live files. `app_versions` lists an app's releases; `app_list`
shows the apps you can reach.

To inspect an app's store, a space owner calls `store_inspect`.
`admin_store_inspect` is for platform admins and takes the same arguments, and
`recovery`, which reads the bookmark of the store's present state.
`admin_directory_restore`, also theirs, puts the platform's directory back to
one.

<!-- Everything below is the packages' and pages' own words, written by gen.ts. -->

## Sections

The rest of this page is in the files beside this one, a file for each section.
Read the ones your task needs. They are listed in the page's order: a section
that one of them calls above, below or next is in this list.

- [The kit](the-kit.md)
- [Packages](packages.md)
- [Packages (part 2)](packages-part-2.md)
- [The platform](the-platform.md)
