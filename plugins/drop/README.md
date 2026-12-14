# drop

A Claude Code mod that keeps a session's context by yak's own policy instead of
Claude's summary. Claude Code holds its conversation itself, so yak cannot leave
lines out of its requests the way it does for a native session. The mod asks yak
what leaves (`yak session drop`) and hands Claude Code back its messages without
those calls and their results:

1. A minute after the prompt cache expires, between turns. The next request pays
   for its whole context either way, so the drop costs nothing in cache.
2. When Claude Code compacts at its own threshold. What yak archived leaves
   first. Claude's summary is written only when what is left still fills half
   the window, and then only over what is left.
3. When `/drop` is typed.

What leaves is yak's decision (@yaks/session `drop`,
./../../packages/session/dropping.ts): lines the session marked `droppable{}`,
and, where the session or its persona wears `drops{}`, each call with its
results that came before the request its newest reply answered. A person's words
and the session's replies stay. A session yak does not know keeps everything.

## Install

A mod's compaction hook runs only as the organization's: where managed settings
exist or the login is Team or Enterprise, Claude Code's built-in guard passes a
person's mod by on `session.compact`. On this box the guard loads because
`/etc/claude-code/managed-settings.json` exists. The mod counts as the
organization's when managed settings enable it from a directory marketplace that
lists it by a relative path:

```json
{
  "extraKnownMarketplaces": {
    "yak": {
      "source": { "source": "directory", "path": "/home/yaks/code/tasks" }
    }
  },
  "enabledPlugins": { "drop@yak": true }
}
```

`claude --debug` then logs `hooks module drop@yak loaded (..., tier prepend)`. A
session started before the change loads the mod at its next start.

A session's compaction from the mod needs an interactive session: in `claude -p`
the engine refuses it, and the context stays as it is.
