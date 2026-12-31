---
name: sandbox
description: 'Sandbox (yaks.app). The sandbox: a private Linux container in the space where an agent runs commands and keeps files while it works, through sandbox_write, sandbox_shell, sandbox_wait, sandbox_stop, sandbox_read and sandbox_ship. Its uses (native tools, Python libraries, compiling to WebAssembly, building a site), the installed document tools and toolchains, installing more, how long its files last, copying files into an app with sandbox_ship, its network, how many may be awake and the monthly compute time, and the yak CLI and $YAKS_TOKEN it is signed in with.'
---

# Sandbox

The **sandbox** is a private Linux container in the space where an agent runs
commands and keeps files while it works. `sandbox_write` puts a file in,
`sandbox_shell` runs a command, `sandbox_read` reads a file out, and
`sandbox_ship` copies files into an app. The directory connectors do not expose
`sandbox_shell` or `sandbox_exec`.

## Sections

The rest of this page is in the files beside this one, a file for each section.
Read the ones your task needs. They are listed in the page's order: a section
that one of them calls above, below or next is in this list.

- [Uses](uses.md)
- [Installed tools](installed-tools.md)
- [Browser checks](browser-checks.md)
- [Document files](document-files.md)
- [Files](files.md)
- [Copying files into an app with sandbox_ship](copying-files-into-an-app-with-sandboxship.md)
- [Network](network.md)
- [Limits](limits.md)
- [Sandboxes for a linked machine](sandboxes-for-a-linked-machine.md)
- [The yak CLI and $YAKS_TOKEN](the-yak-cli-and-yakstoken.md)
