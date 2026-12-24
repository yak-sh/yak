import { isCode } from './release-code.js'
import { BUILT, changed, type Files } from '@yaks/platform/versions'

export type Update = {
  styles: boolean
  scripts: string[]
  edits: { path: string; sha: string | null }[]
}

/** The browser can use the next document to pick up its copy and asset URLs.
 * Code and serving configuration require an explicit browser opt-in. */
export let updateOf = (before: Files, after: Files): Update => {
  let { added, changed: edited, removed } = changed(before, after)
  let files = [...added, ...edited, ...removed].filter((path) =>
    path != BUILT + '.compile.json' && path != 'package-lock.json'
  )
  return {
    edits: files.filter((path) => !isCode(path) && !/\.html?$/i.test(path))
      .map((path) => ({ path, sha: after[path] ?? null })),
    styles: files.length > 0 && files.every((path) => /\.css$/i.test(path)),
    scripts: [
      ...new Set(
        files.filter(isCode).map((path) =>
          path.startsWith(BUILT) ? path.slice(BUILT.length) : path
        ),
      ),
    ],
  }
}
