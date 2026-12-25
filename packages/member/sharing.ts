/**
 * What an invite hands a browser's share sheet, and whether that browser can
 * take it. The sheet itself is opened in ./invite-binding.ts.
 *
 * @module
 */

/** What a browser shares with, where it can. */
export type Sharer = Partial<Pick<Navigator, 'share' | 'canShare'>> | undefined

let TEXT = 'Come build apps with me on yaks.app.'

/** The words and address an invite shares. */
export let message = (
  url: string,
  text: string = TEXT,
): { text: string; url: string } => ({ text, url })

/** Whether this browser can share exactly this. A frame can have
 * navigator.share but lack permission to use it. */
export let shares = (sharer: Sharer, url: string, text?: string): boolean =>
  !!sharer?.share && (sharer.canShare?.(message(url, text)) ?? true)
