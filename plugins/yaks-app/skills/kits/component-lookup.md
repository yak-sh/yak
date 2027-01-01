## Component lookup

The [style guide](https://yaks.app/ui) shows the shared parts and their
variants. Import parts from `@yaks/ui` and build the app's own layout from them.
The
[@yaks/ui manifest](https://github.com/yak-sh/yak/blob/main/packages/ui/package.json)
and
[@yaks/ux manifest](https://github.com/yak-sh/yak/blob/main/packages/ux/package.json)
list the module paths under `exports`. The
[@yaks/ui/parts entry point](https://github.com/yak-sh/yak/blob/main/packages/ui/parts.ts)
lists named parts. For example, use
`import { ErrorNotice } from '@yaks/ui/parts'`.

| Building                 | Use                                                                                                                                                                          |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A screen's layout        | `Shell` for places in a sidebar beside the page, `Panes` for a list beside what's picked, `AppShell` for a canvas with panels. Each fills the window.                        |
| Anchored popover         | `Float` positions a panel at a trigger. `Popover` supplies the summary trigger and panel's appearance.                                                                       |
| Action menu              | `Menu` and `Menu.Item`. For server-rendered menus, `menus()` binds a `data-menu-trigger` to the menu.                                                                        |
| Autocomplete or combobox | `Combobox` for an input and its floating suggestions. Use `Combobox.List` for a field you already render, or `TokenPicker` from `@yaks/ux/token-picker` for multiple values. |
| Dialog                   | `Modal` for a native dialog holding a card, or `Layer` for a side or bottom sheet.                                                                                           |
| Card or section          | Give `Card` a `title`, `subtitle` and `actions` made of `Card.Action` buttons. Use `Section` for a section of the page.                                                      |
| Header                   | `AppShell.Bar` for the app toolbar, `Head` for an entity.                                                                                                                    |
| Button                   | `Button` or `IconButton` with a label.                                                                                                                                       |
| Tabs                     | `Tabs` for a row of tabs, `TabSet` when it also holds panels.                                                                                                                |
| Feedback                 | `Notice` beside the action. Use `Toast` when the action disappears. `Dock.Toast` is the dock's message preview.                                                              |
| Markdown text            | `markdown(text)` from `@yaks/ui/prose`, as an Operator's replies are drawn.                                                                                                  |

The parts are how a screen looks. What it does comes from `@yaks/ux`, so an app
never writes its own scrolling, draft keeping or Enter handling:

| A screen needs                                                     | Use                                                                                  |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| a form kept as a draft until the store saves it, saying why not    | `Submit` with `Fields` (the visitors' book below)                                    |
| a native form that shows progress while the next page loads        | `@yaks/ux/sending`, with a `SENT` template if needed                                 |
| a chat or log that stays at the newest line and draws earlier ones | `Conversation` from `@yaks/ux/conversation`                                          |
| a box to write in whose words survive a reload and a failed send   | `Conversation.Box`, given the page's `drafts()`                                      |
| a list that says loading, empty or could not load                  | `Answer` over `useAnswered(app, filter)`                                             |
| an edit shown at once, put back with the store's words if refused  | `useStoreEdit(app, eid)`                                                             |
| a fold that remembers being open                                   | `Disclosure`                                                                         |
| rows put in order by dragging                                      | `Order`                                                                              |
| a table sorted by a column                                         | `Sort` from `@yaks/ux/sort` over `Table`                                             |
| keyboard search across pages                                       | `jump` and `palette` from the search modules below                                   |
| a modal with its own address, closed by Back                       | `navigable` from `@yaks/ui/navigable`                                                |
| several values picked by typing                                    | `TokenPicker` from `@yaks/ux/token-picker`                                           |
| a list filtered by conditions and words, and put in order          | `Refine` from `@yaks/ux/refine-form`                                                 |
| files dropped, picked or pasted, uploaded with resume              | [`bindUploads`](../files/uploading-files-from-a-page.md#uploading-files-from-a-page) |
| a value pasted, chosen as a file or dropped, as text or the file   | `DropField` from `@yaks/ux/drop-field`                                               |
| a person signed in where they are, by a code sent to them          | `SignIn`, given the `door` it calls                                                  |

The
[@yaks/ux behavior lookup](https://github.com/yak-sh/yak/blob/main/packages/ux/README.md#behavior-lookup)
lists the rest.

Import `SENT` from `@yaks/ux` to mark a `template` with the form action’s
pathname. On submit, `@yaks/ux/sending` replaces the template’s siblings with
its contents while the browser sends the form. Use it for progress, not to say
the server has accepted the submission.
