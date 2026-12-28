/** What a phone installs a space's Dashboard from, at the space's own address
 * (@yaks/dashboard/space-home). @module */
import type { Space } from '@yaks/platform/directory-types'
import { type Host, url } from '@yaks/platform/host'
import { logoPath, OPERATOR_ICON } from '@yaks/platform/routes'
import { PLATFORM_BACKGROUND, PLATFORM_DARK_BACKGROUND } from './woven.ts'

/** The space's logo, or the platform's icon where it has none. */
export let spaceIcon = (
  space: Pick<Space, 'slug' | 'logo'>,
  env: Host,
): string => url(env, logoPath(space, 'icon') ?? OPERATOR_ICON)

export let spaceManifest = (
  space: Pick<Space, 'slug' | 'title' | 'logo'>,
  env: Host,
): Response =>
  Response.json({
    id: '/',
    name: space.title || space.slug,
    short_name: space.title || space.slug,
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: PLATFORM_BACKGROUND,
    theme_color: PLATFORM_BACKGROUND,
    color_scheme_dark: {
      background_color: PLATFORM_DARK_BACKGROUND,
      theme_color: PLATFORM_DARK_BACKGROUND,
    },
    icons: [{
      src: spaceIcon(space, env),
      type: 'image/png',
      sizes: '512x512',
    }],
  }, {
    headers: {
      'content-type': 'application/manifest+json',
      'cache-control': 'private, no-cache',
    },
  })
