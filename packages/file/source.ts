// A path is relative to its owner's root. A service gets an absolute path
// only when it needs the bytes, after checking the stored file version again.
import { Refused } from '@yaks/graph/errors'
import {
  isAbsolute,
  isNotADirectory,
  isNotFound,
  realPath,
  relative,
  resolve,
  stat,
} from './io.ts'

export type FileVersion = { path: string; sizeBytes: number; mtimeMs: number }
export type LocalFile = FileVersion & { absolute: string }

let inside = (root: string, target: string) => {
  let path = relative(root, target)
  if (!path || /^\.\.(?:[/\\]|$)/.test(path) || isAbsolute(path)) {
    throw new Refused('path must be inside the source directory')
  }
  return path
}

/** Resolve a relative path or reopen a previously recorded version. Keep
 * the submitted filename, even for a symlink to another file in the root. */
export let source = async (
  root: string,
  version: string | FileVersion,
): Promise<LocalFile> => {
  let path = typeof version == 'string' ? version : version.path
  if (isAbsolute(path) || path.includes('\0')) {
    throw new Refused('path must be relative to the source directory')
  }
  let target = resolve(root, path)
  path = inside(root, target)
  try {
    let absolute = await realPath(target)
    inside(await realPath(root), absolute)
    let info = await stat(absolute)
    if (info.isFile) {
      let sizeBytes = info.size, mtimeMs = Math.trunc(info.mtimeMs)
      if (
        typeof version != 'string' &&
        (version.sizeBytes != sizeBytes || version.mtimeMs != mtimeMs)
      ) {
        throw new Refused('source changed after submission')
      }
      return { path, absolute, sizeBytes, mtimeMs }
    }
  } catch (error) {
    if (
      !isNotFound(error) && !isNotADirectory(error) &&
      Object(error).code != 'ELOOP'
    ) throw error
  }
  throw new Refused(`${path} is not a file`)
}
