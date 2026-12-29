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

/** Refreshes the home app's blog through its editor-authenticated app API. */
export let refreshBlog = async (config: {
  base: string
  copy: Copy
  ask: Ask
  png: Files['png']
}): Promise<void> => {
  let blog = {
    base: config.base,
    name: 'yaks.app',
    description: 'News, how-to guides, app breakdowns and engineering stories.',
    sheet: '/style.css',
    image: '/og.png',
    mark: '/mascot/idle-rest-128.webp',
  }
  await refresh(
    blog,
    await postedRows(config.ask),
    publicFiles(config.ask, config.png),
    blogPage,
    (draw) => worded(config.copy, draw),
  )
}
