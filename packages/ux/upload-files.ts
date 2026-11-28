import type { UploadInput } from '@yaks/client/uploads'

let children = async (
  entry: FileSystemDirectoryEntry,
): Promise<FileSystemEntry[]> => {
  let reader = entry.createReader()
  let all: FileSystemEntry[] = []
  for (;;) {
    let batch = await new Promise<FileSystemEntry[]>((ok, no) =>
      reader.readEntries(ok, no)
    )
    if (!batch.length) return all
    all.push(...batch)
  }
}

let read = async (
  entry: FileSystemEntry,
  parent = '',
): Promise<UploadInput[]> => {
  let path = parent + entry.name
  if (entry.isFile) {
    let file = await new Promise<File>((ok, no) =>
      (entry as FileSystemFileEntry).file(ok, no)
    )
    return [{ file, path }]
  }
  let files: UploadInput[] = []
  for (let child of await children(entry as FileSystemDirectoryEntry)) {
    files.push(...await read(child, path + '/'))
  }
  return files
}

// A drop's transfer is only readable during the event. Grab the file handles
// before walking any directory, and keep the file list for hosts without entries.
export let dropped = async (data: DataTransfer): Promise<UploadInput[]> => {
  let files = Array.from(data.files)
  let items = Array.from(data.items ?? []).filter((item) => item.kind == 'file')
    .map((item) => item.webkitGetAsEntry?.() ?? item.getAsFile())
  if (!items.length) return files
  let all: UploadInput[] = []
  for (let item of items) {
    if (!item) continue
    if ('isFile' in item) all.push(...await read(item))
    else all.push(item)
  }
  return all.length ? all : files
}
