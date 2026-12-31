## Moving an existing app's copy

An app written before `copy.json` keeps working as it is, and nothing moves it.
When its owner asks for its words to be editable on the page, move them:

1. Read the app back, `app_files(app, op: 'read')`.
2. For each page, give each piece of text a key named for its page and section,
   write it into `copy.json`, and mark its element with `data-copy`, removing
   the text from the element. A link or a bold word inside a sentence becomes a
   slot.
3. Mark attributes that hold words (`alt`, `placeholder`, `title`, `aria-label`,
   the page's `<title>` and description), and change each script that draws text
   to read `./copy.json`.
4. Check the draft with `app_preview` at both widths: every page shows the same
   words it showed before.
5. `app_deploy`.
