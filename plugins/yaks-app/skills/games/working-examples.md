## Working examples

- [Holdfast](https://try.yaks.app/holdfast/) is cooperative tower defense. Its
  app source is `apps/holdfast`: `rules.ts` decides play, `main.ts` connects the
  graph and browser, `ui.ts` draws the interface, and `look.ts` draws and picks
  the battlefield.
- [Mossvale](https://try.yaks.app/vale/) is a shared voxel adventure. Its app
  source is `apps/vale`. Its heroes, creatures, world and saved progress belong
  to that app, not to the toolkit.

Back to the map: <https://yaks.app/docs.md>. First read
<https://yaks.app/docs/storage.md> for `sync`, `durable`, `pace` and `save`:
which values other players see, which survive a disconnect, and which the store
keeps. App files and compilation are in <https://yaks.app/docs/code.md>; the
page's graph API is in <https://yaks.app/docs/store.md>.
