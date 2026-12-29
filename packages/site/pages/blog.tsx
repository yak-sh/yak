/** The home site's frame for published blog files. @module */
/** @jsxImportSource react */
import type { ReactElement, ReactNode } from 'react'
import { type Ask, postedRows, publicFiles } from '@yaks/blog/http'
import { type Files, refresh } from '@yaks/blog/publish'
import type { Copy } from '@yaks/copy'
import { worded } from './copy.ts'
import { StaticPage } from './frame.tsx'

/** A blog page drawn inside the home site's copy scope. */
export let blogPage = ({ head, children }: {
  head: ReactNode
  children: ReactNode
}): ReactElement => <StaticPage head={head}>{children}</StaticPage>

/** Draws a hosted blog through a public file door lent by the caller. */
export let refreshBlog = async (config: {
  base: string
  name?: string
  home?: boolean
  sheet?: string
  copy: Copy
  ask: Ask
  png: Files['png']
  picture: Files['picture']
}): Promise<void> => {
  let blog = {
    base: config.base,
    name: config.name ?? 'yaks.app',
    description: config.home === false
      ? `Posts from ${config.name ?? 'this blog'}.`
      : 'News, how-to guides, app breakdowns and engineering stories.',
    sheet: config.sheet,
    ...config.home !== false
      ? {
        image: '/og.png',
        mark: '/mascot/idle-rest-128.webp',
      }
      : {},
  }
  await refresh(
    blog,
    await postedRows(config.ask),
    publicFiles(config.ask, { png: config.png, picture: config.picture }),
    config.home === false ? undefined : blogPage,
    (draw) => worded(config.copy, draw),
  )
}
