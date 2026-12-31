## Shell jobs

A **shell job** is a command that runs in a Linux container each time a
builder's query matches. Use one when an app's data needs a native program, such
as a compiler, a converter or a solver. The job runs without a deploy or an
agent, and its results are written back as rows.

A builder ([AI Models](../models/SKILL.md)) runs a shell job when its `to` is
the `builder_shell` tool, `c1321a47-e418-824f-9035-ba2affc7c7cc`, and the same
row carries `shell_job`:

- `command` (required) runs once for each match, in a **job directory** made for
  that run. To run it once for each distinct value instead, so that the same
  source in two rows, or one changed and changed back, is compiled once, set
  [`builder.per`](../models/builders-model-output-for-each-stored-row.md#builders-model-output-for-each-stored-row).
- `setup` installs the tools the command needs. It runs before the command, in
  `/workspace`, once for each distinct `setup` text.
- `files` are written into the job directory. Each key is a relative path and
  each value is a template: `$name` is the query's variable, and `$$` is a
  literal dollar sign.
- `timeout` is how many seconds the command may run: 60 by default, 240 at most.
- `bytes` is the largest `outputs.json` the command may write: 1 MiB by default,
  8 MiB (8388608) at most.

The container belongs to the app and its jobs share it. It has the same
[installed tools](../sandbox/installed-tools.md#installed-tools) as an agent's
sandbox.

### Input and output files

Before the command runs, the job directory holds `input.json`, the match: the
matched rows' ids in `entities` and the query's variables in `vars`. A query's
values reach the command only through `input.json` and `files`. They are never
inserted into the command line.

The command writes `outputs.json` into the job directory, in the shape a
`worker.js` command answers:

    { "outputs": [{ "slot": "js", "inputs": ["<matched-row-eid>"],
                    "components": { "elm_js": { "code": "…" } } }] }

Each `slot` is unique in the file, and `inputs` lists only ids from the match.

A nonzero exit fails the build, and `outputs.json` is not read. A command whose
errors are results, such as a compiler's diagnostics, writes them to
`outputs.json` and exits 0.

### Example: compiling Elm

This app compiles each `elm_module` row with Elm 0.19.1 whenever its source
changes. Its `vocab.json`:

```json
{
  "$defs": {
    "elm_module": {
      "component": true,
      "description": "An Elm module named Main, its source in doc.body"
    },
    "elm_js": {
      "component": true,
      "description": "The JavaScript compiled from a module",
      "properties": { "code": { "type": "string" } }
    },
    "elm_diagnostics": {
      "component": true,
      "description": "What the compiler said about a module",
      "properties": {
        "ok": { "type": "boolean" },
        "report": {
          "type": "string",
          "description": "Elm's JSON error report, empty when it compiled"
        }
      }
    }
  }
}
```

The builder row, in `seed.yml`:

```yaml
- entity: { eid: $elm }
  doc: { title: Compile Elm }
  builder:
    query: $m .elm_module, doc.body=$source
    to: c1321a47-e418-824f-9035-ba2affc7c7cc
    immediate: true
  shell_job:
    timeout: 120
    setup: |
      dir=$(mktemp -d)
      curl -fsSL -o "$dir/elm.gz" https://github.com/elm/compiler/releases/download/0.19.1/binary-for-linux-64-bit.gz
      echo "e44af52bb27f725a973478e589d990a6428e115fe1bb14f03833134d6c0f155c  $dir/elm.gz" | sha256sum -c -
      gunzip "$dir/elm.gz"
      chmod +x "$dir/elm"
      mkdir -p /workspace/bin
      mv "$dir/elm" /workspace/bin/elm-0.19.1
    command: python3 build.py
    files:
      src/Main.elm: $source
      elm.json: |
        {
          "type": "application",
          "source-directories": ["src"],
          "elm-version": "0.19.1",
          "dependencies": {
            "direct": {
              "elm/browser": "1.0.2",
              "elm/core": "1.0.5",
              "elm/html": "1.0.0"
            },
            "indirect": {
              "elm/json": "1.1.3",
              "elm/time": "1.0.0",
              "elm/url": "1.0.0",
              "elm/virtual-dom": "1.0.3"
            }
          },
          "test-dependencies": { "direct": {}, "indirect": {} }
        }
      build.py: |
        import json, os, subprocess

        module = json.load(open('input.json'))['entities'][0]
        elm = subprocess.run(
            ['/workspace/bin/elm-0.19.1', 'make', 'src/Main.elm',
             '--output=elm.js', '--report=json'],
            env={**os.environ, 'ELM_HOME': '/workspace/.elm'},
            capture_output=True, text=True)
        ok = elm.returncode == 0
        if not ok:
            json.loads(elm.stderr)  # not a compile report: fail the build

        def output(slot, components):
            return {'slot': slot, 'inputs': [module], 'components': components}

        outputs = [output('diagnostics', {
            'elm_diagnostics': {'ok': ok, 'report': '' if ok else elm.stderr}})]
        if ok:
            outputs.append(output('js', {'elm_js': {'code': open('elm.js').read()}}))
        json.dump({'outputs': outputs}, open('outputs.json', 'w'))
```

The `sha256sum` line pins the toolchain: a download with any other bytes fails
the setup. Elm downloads the packages in `elm.json` on the first compile and
keeps them in `ELM_HOME`.

The page writes a module, and the store compiles it:

    await apply({
      entity: { eid: '$main' },
      elm_module: {},
      doc: {
        title: 'Main',
        body: 'module Main exposing (main)\n' +
          'import Html exposing (text)\n' +
          'main = text "Hello"\n',
      },
    })

### Results and failures

- `.built.build.build.for=<module-eid>&.built.current=true&*` reads one module's
  outputs, and `.elm_js&.built.current=true&*` reads every module's JavaScript.
- `.build.for=<module-eid>&*` reads the build itself, with `failed{reason}` when
  it failed.

`built.current` holds only while the output's inputs still match. When the
source changes, the earlier outputs stop being current at once and the new ones
become current when the job finishes. Every earlier output is kept, so a page
can go on showing the last JavaScript. A slot the command leaves out, such as
`js` when a module does not compile, has no current output.

A build fails, with the cause in `failed{reason}`, when:

- the command exits nonzero or passes its `timeout`. The reason ends with the
  last 20 lines the command printed;
- `setup` fails or runs longer than 240 seconds. The reason starts with
  `Setup:`;
- `outputs.json` is missing, is over `bytes`, is not JSON, or is not in the
  shape above;
- the space has no compute time left this month, or already has as many
  sandboxes awake as its plan allows;
- the platform's containers were all busy for 30 minutes. Until then the build
  waits, tries again on its own and spends no compute time.

A failed build is not tried again until its inputs change. To run it again
sooner, call `store_builder_build` with `rebuild: true`, and `only` naming the
row. A job that a restart or deploy cuts off is asked again on its own, and its
build fails if it keeps being cut off.

When a matched row changes during its job, the newer job stops the older job's
command.

### Setup and retained files

`setup` stops at its first failing line (`set -e`). `command` does not, so begin
a command of several lines with `set -e` if it should. A `setup` that failed
runs again with the next job. Two jobs that start together can both run it, so
write it to be safe to run twice, as the `mktemp` and `mv` above do.

The container sleeps after an idle minute, and its changed files are restored
when it wakes, so `setup` does not repeat. Files in `/tmp` and package managers'
caches are not kept ([Files](../sandbox/files.md#files)).

Changing `shell_job` leaves existing outputs in place, and so does a new version
of the platform's sandbox image. `.build.outdated=true` finds the builds made
under the earlier one, and `store_builder_build` with `outdated: true` rebuilds
them.

### Permissions, network and compute time

Only an app editor may write `builder` or `shell_job`. Any row the query matches
runs the job, including a row a visitor wrote, so match only rows whose writers
may spend the space's compute time.

The container's network is open to the whole internet. A command, or a package
it runs, can send the values its query matched to any host. The platform puts no
token in the container's environment, so none goes with them. Bind only the
values the command needs.

A job spends the space's monthly compute time, from opening the container until
the job ends, `setup` included. Jobs running at the same time each count their
own seconds. The app's container also counts as one of the sandboxes the space
may have awake ([Limits](../sandbox/limits.md#limits)). A shell job makes no
model call of its own.
