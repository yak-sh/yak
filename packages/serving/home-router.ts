import { covers } from './files.ts'
import { APP_GUIDE_ASSETS, OURS } from '@yaks/platform/routes'

// A glob is read as an app's declared routes are (@yaks/serving/files
// `covers`): `*` is any run of characters, slashes included.
export { covers }

/**
 * The paths no `first` glob may name, and which the home app's router is never
 * asked about first (apps.ts `claims`). On a space's hostname the kernel
 * answers some of them itself (D-34197 rung 1): the store doors, `/_yaks` and
 * the webhooks under it, the style guide's assets, and a POST to `/deploy`.
 * `/login`, `/connect` and `/mcp` are the kernel's at the apex only; on a
 * space's hostname they reach the home app like any path no app claims.
 * `/api/*` is here beside `/<app>/api/*` because the home app is served at the
 * bare hostname, where its own store door is `/api/…` with no slug in front of
 * it (apps.ts `served`) — one door, two addresses.
 */
export let PLATFORM_PATHS: string[] = [
  '/login',
  '/login/*',
  '/connect',
  '/deploy',
  '/mcp',
  '/api/*',
  '/*/api/*',
  ...APP_GUIDE_ASSETS,
  OURS,
  `${OURS}/*`,
]

/** Whether the platform answers this path rather than any app. */
export let platformPath = (path: string): boolean =>
  PLATFORM_PATHS.some((p) => covers(p, path))

/** Whether the space's home Worker receives the address ahead of its app. */
export let covered = (
  home: { first: string[] } | null,
  path: string,
): boolean =>
  !platformPath(path) && !!home?.first.some((glob) => covers(glob, path))
