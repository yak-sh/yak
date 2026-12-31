## What a deploy refuses

`app_files` writes the file without reading it; `app_deploy` reads it.
`app_deploy` checks every tool entry before installing anything and **reports
every problem in one message**, so an agent can fix them all at once instead of
one per deploy:

    vocab.json: bad: screen — a tool says tool, description, title, revision,
    service, input, required, positional, apply, query, worker, check, view,
    model, floor, discoverable, readOnly; bad: $who names no input and no entity
    here — declare it in bad.input

When the deploy refuses, nothing is installed, and the app's existing commands
keep working unchanged. It checks:

- the command name and every argument name (`a-z`, `0-9`, `_`, starting with a
  letter)
- a `description` that says what the command does, or a `title` used as its
  description when `description` is omitted
- an `input` whose every argument is a JSON Schema, and a `required` naming only
  its inputs
- exactly one action; `query` a string, `apply` an object or a list of them
- every `$var` names a declared input, or an entity the template creates
- every component an `apply` names is one the platform provides or this app's
  `vocab.json` declares — the refusal names the component that is not declared
  and tells you to declare it in `vocab.json` or use one of the platform's own
- `view` is a page in this app's own files: relative, no `..`, ending `.html`

The `view` check reads the app's files, not `vocab.json`, so a missing page is
caught at deploy, and the message says what to do:

    vocab.json: gone.html — a view names a page in this app's own files;
    deploy the page beside index.html

Components are installed before commands, so a command may write a component
declared in the same deploy.
