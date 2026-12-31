## Network

The sandbox has full internet access. `git clone` from GitHub, a scaffolder that
downloads its template (`npm create astro`), any registry and any API all work.

To run a command each time an app's data changes, use a
[shell job](https://yaks.app/docs/code#shell-jobs). It runs in a container of
the app's own, with the same installed tools and the same open network, and is
not signed in as you.
