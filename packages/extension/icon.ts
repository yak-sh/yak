// The extension's icons, drawn at build time from the host's own mark (the
// configuration's `icon`), so the toolbar wears the same picture as the
// host's favicon and app icon.

import sharp from 'sharp'

/** The mark as a PNG `size` pixels square: cropped to what it draws, centred
 * on a clear square so it fills the toolbar's box, and resampled with Lanczos
 * so its edges stay sharp at 16 px. */
export let png = async (
  mark: Uint8Array,
  size: number,
): Promise<Uint8Array> => {
  let drawn = await sharp(mark).trim().toBuffer()
  return new Uint8Array(
    await sharp(drawn)
      .resize(size, size, {
        fit: 'contain',
        background: CLEAR,
        kernel: 'lanczos3',
      })
      .png()
      .toBuffer(),
  )
}

let CLEAR = { r: 0, g: 0, b: 0, alpha: 0 }
