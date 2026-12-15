/** Address files a kit sheet points at alongside the site and its mounted
 * copies. The build collects the originals once, including filter fragments. */
import { relative } from 'node:path'
import { fileURLToPath } from 'node:url'

let repo = fileURLToPath(new URL('../../', import.meta.url))
let files = /url\("(file:\/\/[^"#]+)(#[^"]*)?"\)/g

export let kitAssets = (pointed?: Map<string, URL>) => (css: string): string =>
  css.replace(files, (_, file, fragment = '') => {
    let at = `_ui/${relative(repo, fileURLToPath(file))}`
    pointed?.set(at, new URL(file))
    return `url("${at}${fragment}")`
  })
