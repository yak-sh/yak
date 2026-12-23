import { refuse } from '@yaks/tools/arguments'

/** Original UTF-8 text, without replacing invalid bytes or dropping a BOM. */
export let attachmentText = (bytes: Uint8Array): string => {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      bytes,
    )
  } catch (error) {
    if (!(error instanceof TypeError)) throw error
    throw refuse('arguments', 'This attachment is not valid UTF-8 text.')
  }
}
