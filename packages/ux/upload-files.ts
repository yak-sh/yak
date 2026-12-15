import { caught } from '@yaks/client/caught'
import type { UploadInput } from '@yaks/client/uploads'

export type Selection = { files: UploadInput[]; unread: string[] }

// Keep what the directory reader has already returned if a later page fails.
// Each child can fail independently, including a directory inside another.
let read = async (
  entry: FileSystemEntry,
  selection: Selection,
  parent = '',
): Promise<void> => {
  let path = parent + entry.name
  try {
    if (entry.isFile) {
      let file = await new Promise<File>((ok, no) =>
        (entry as FileSystemFileEntry).file(ok, no)
      )
      selection.files.push({ file, path })
      return
    }
    let reader = (entry as FileSystemDirectoryEntry).createReader()
    for (;;) {
      let batch = await new Promise<FileSystemEntry[]>((ok, no) =>
        reader.readEntries(ok, no)
      )
      if (!batch.length) return
      for (let child of batch) await read(child, selection, path + '/')
    }
  } catch (error) {
    selection.unread.push(path)
    caught(error, 'reading a dropped file or folder')
  }
}

// Only the drop event can read the transfer, so take every handle before
// walking any directory. Hosts without entries supply a plain file list.
export let dropped = async (data: DataTransfer): Promise<Selection> => {
  let files = Array.from(data.files)
  let items = Array.from(data.items ?? []).filter((item) => item.kind == 'file')
    .map((item) => item.webkitGetAsEntry?.() ?? item.getAsFile())
  let selection: Selection = { files: [], unread: [] }
  for (let item of items) {
    if (!item) continue
    if ('isFile' in item) await read(item, selection)
    else selection.files.push(item)
  }
  if (!selection.files.length && !selection.unread.length) {
    selection.files = files
  }
  return selection
}
