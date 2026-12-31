## Sandboxes for a linked machine

On the Plus and Pro plans, a machine linked to the space
([Backend Code](https://yaks.app/docs/code.md)) can run its own agents' work in
the space's sandboxes. `yak machine link <space>` keeps the link's token in the
machine's vault as `YAK_LINK`; name the provider in its `yak.json`:

    "sandboxes": {
      "defaultProvider": "space",
      "providers": {
        "space": {
          "use": "@yaks/sandbox/space",
          "with": { "link": { "secret": "YAK_LINK" } }
        }
      }
    }

By default, the machine can have two awake at a time on the Plus plan and three
on the Pro plan, in addition to sandboxes for members. A platform administrator
can override the monthly compute allowance and set the linked machine’s
concurrency, command timeout and instance size for a space. The instance size
applies to new sandboxes; existing sandboxes keep their files and instance size.
All the time they are awake, a command still running included, counts toward the
space's monthly compute time. Machines on yaks.app share a limited number of
sandboxes, so a request can be told to try again shortly. They start with no
`$YAKS_TOKEN`, and a disposed one keeps its files until it is restored.

Each command's environment has a sentinel for every connection the machine is
given, under the connection's binding. In a sandbox of the larger instance size
(`standard-4`), a request to `github.com` with a sentinel in its `Authorization`
header, Basic auth included, goes out with the key in its place, so `git push`
works without the sandbox holding the key. A sentinel in the address is answered
403, and one in the body is sent unchanged. Other hosts receive the sentinel
itself, which is useless to them.
