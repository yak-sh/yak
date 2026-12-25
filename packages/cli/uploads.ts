import { openAsBlob } from 'node:fs'
import { basename } from '@yaks/file/io'
import { postFile } from '@yaks/blob/files'
import { CallError } from '@yaks/tools/errors'

type Send = (request: Request) => Response | Promise<Response>

/** The caller owns the path. The server sees its name and a stream. */
export let upload = async (
  path: string,
  at: URL,
  send: Send,
  headers?: HeadersInit,
  open: (path: string) => Promise<Blob> = openAsBlob,
): Promise<string> => {
  let file = await open(path).catch((e) => {
    throw new CallError('file', `Cannot open ${path}: ${e.message}`)
  })
  let receipt = await postFile(send, at, {
    name: basename(path),
    body: { stream: file.stream(), size: file.size },
  }, headers)
  return receipt.url
}
