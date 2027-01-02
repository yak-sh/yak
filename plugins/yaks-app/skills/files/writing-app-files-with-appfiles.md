## Writing app files with `app_files`

The app's own files — `index.html`, the css and js beside it, `vocab.json` — are
written with `app_files`. **Writing a file needs no `op`**: give it a `path` and
a `content`, or a list of them as `files: [{path, content}, …]`. The files stay
in a private draft until `app_deploy` releases them. A refused deploy leaves the
previous files, vocabulary and worker serving together.

Use app files for code, configuration and interface assets such as icons. Keep
photos, PDFs, archives and other source data in uploads at
[`./api/blob`](http-endpoints-for-uploads-apiblob.md#http-endpoints-for-uploads-apiblob),
including files the builder brings in. Store structured records as app rows.
When a record needs an original file, use
[MCP uploads](uploading-through-mcp.md#uploading-through-mcp) and save its file
reference in the row.

### Drafts

A change to a live app is a draft of that app, whether it fixes one line or
redesigns every page. The live app keeps serving while the draft is written and
checked, the person sees it at its own link beside the live app, and
`app_deploy` releases it. When you ask the Operator to change a live app, it
shows you the draft. You can release the draft yourself or ask the Operator to
release it. A new app is only for a new thing, never for a new version of one
that exists.

- Every write returns its draft id. Use `draft: '<id>'` to choose among several
  open drafts. With `draft` omitted, the tool selects this conversation's only
  current draft, or the app's only current draft. After the first release, read
  and history prefer this conversation's most recently edited current draft. If
  the choice is ambiguous, the tool lists draft ids, authors, ages, changed
  paths and calls to inspect them. With no current draft, a read sees the live
  files and a write opens a draft.
- A release of a draft leaves behind every draft opened before it and not
  written to since, such as the Options it did not take. A Save or a version put
  back leaves every draft as it was. Such a draft stays open, and `op: 'list'`
  marks it, but only a call that names it uses it: one that omits `draft` sees
  the live files, and the app's page shows live.
- Use `draft: 'new'` to open a separate draft over the live files.
  `drafts: [{files}, …]` writes two to four drafts for Options. Each entry's
  files are laid over the call's shared `files`. One entry is a plain write.
- `app_files(app, op: 'list', draft)` names the paths the selected draft
  changed, marks the ones it deleted, and names apart any it wrote that are the
  same as live again. It says when a release since the draft opened changed one
  of its paths too, and lists every other open draft: who holds it, which paths,
  since when. Nothing is locked.
- `app_deploy` releases one draft: the one named, else this conversation's, else
  your one open draft. Paths it did not change stay as live has them, and the
  other drafts stay open.
- `app_files(app, op: 'discard', draft)` closes a draft unreleased. What it
  wrote stays in each file's history for `op: 'restore'`.

### Working beside other agents

Several agents can change one app at the same time, each in its own draft. A
**task** says what each one is doing. An agent's change to an app belongs to the
task its conversation holds.

1. Start a task before the first change, with the person's request in their own
   words:

       task_new {
         space: 'ada',
         title: 'Add a map to the farm page',
         status: 'wip',
         request: 'Can the farm page show where we are?'
       }

   To take a task that is already filed, use `task_update` with its id and
   `status: 'wip'`.
2. Read `app_files(app, op: 'list')`, or `app_list` naming the app. Both list
   the agents working on the app: the agent, the person it works for, its task,
   its last change and when. Choose work that does not overlap theirs, and tell
   the person if it does.
3. Make the change and release it with `app_deploy`. The release's commit is
   kept on the task.

A change made without a task is saved, and a task is made for it. Until that
task has a title and the person's request, each change's answer ends with one
line that asks for them and gives the task's id. A release is never held back
for them: `app_deploy` releases the draft, and its answer ends with the same
line. The first line of `message` becomes the title of a task that has none.

An agent is listed as working until it releases, or until an hour after its last
change. Finished work is listed for 24 hours. Nothing is locked. A person's own
edits need no task.

### Options

Build one app: the one you judge best for the person, whole, released as its
first version. Offer options only when they ask for them, or when what they
asked for could be apps that work differently and nothing tells you which they
mean.

Options differ in kind: each takes a different approach to the person's problem,
with a different structure, workflow or main screen. Two looks of one app
(another palette, typeface or arrangement of the same screens, other words) are
one option. Give each option a line saying what is different about it, and drop
any whose line describes another's app with a different look.

1. Make two or three drafts in one `app_files` call, each entry in `drafts`
   holding all of its own files, since files the options share would make them
   one app.
2. Ask one decision with `decision_new`: a choice for each draft, its label the
   option's name, its description the line of what is different, its `shows` the
   draft's id. The person sees each draft's preview above its button.
3. Release the chosen draft with `app_deploy` and discard the rest.
4. Save what was chosen and the reason they gave with `store_memory_save`.
