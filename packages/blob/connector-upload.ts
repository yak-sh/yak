import type { Signer } from './signer.ts'
export {
  type ChatFile,
  downloadChatFile,
  fromChat,
  uploadMime,
  uploadName,
} from './chat.ts'

export let UPLOAD_PATH = '/api/upload'
export let UPLOAD_LIMIT = 100 * 1024 * 1024
export let UPLOAD_LIFETIME = 10 * 60_000

export type BinaryFile = {
  name: string
  mime: string
  sha: string
  bytes: number
}

export type UploadTicket = {
  space: string
  app: string
  person: string
  actor?: string
  instrument?: string
  until: number
  file: BinaryFile
  path?: string
}

let label = 'yaks.app/connector-upload'

export let signUpload = (
  signer: Signer,
  ticket: UploadTicket,
): Promise<string> => signer.signed(label, ticket)

export let openUpload = async (
  signer: Signer,
  token: string,
  now: number,
): Promise<UploadTicket | null> => {
  if (token.length > 4096) return null
  let ticket = await signer.opened<UploadTicket>(label, token)
  return ticket && ticket.until > now ? ticket : null
}
