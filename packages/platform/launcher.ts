/**
 * `@yaks/platform/launcher` — the `yak` a sandbox runs: a tiny,
 * dependency-free launcher Deno reloads from the live platform, which
 * downloads the immutable CLI workspace only when its content changes
 * (./launch.ts).
 *
 * A container installs it each time it starts ({@link INSTALL}), once its
 * kept files are back, and starts {@link WARM} beside it so the first `yak`
 * a command runs finds the CLI already fetched.
 *
 * ```ts
 * import { INSTALL, LAUNCHER } from '@yaks/platform/launcher'
 * import { assert } from '@std/assert'
 * assert(INSTALL.includes(LAUNCHER))
 * ```
 *
 * @module
 */

/** Where the launcher lives in a container. */
export let LAUNCHER_PATH = '/usr/local/bin/yak'

/** The launcher: `$YAKS_HOST` is the platform the container talks to. */
export let LAUNCHER = `#!/bin/sh
exec deno run --quiet --no-config --reload --allow-net --allow-env --allow-read --allow-write --allow-run=deno "$YAKS_HOST/_cli/launch.ts" "$@"
`

/** One shell command that writes the launcher and makes it executable. One
 * already there is left untouched, so a wake alone changes no kept file. */
export let INSTALL = `cat > /tmp/yak-launcher <<'LAUNCHER'
${LAUNCHER}LAUNCHER
[ -x ${LAUNCHER_PATH} ] && cmp -s /tmp/yak-launcher ${LAUNCHER_PATH} ||
install -m 755 /tmp/yak-launcher ${LAUNCHER_PATH}`

/** What fetches the CLI ahead of the first command that needs it, at the
 * lowest CPU priority: it starts as the container does, beside the first
 * commands, and Deno fetching and compiling the CLI would otherwise take the
 * CPU the container's control server answers them with. */
export let WARM = 'nice -n 19 yak --help >/dev/null'
