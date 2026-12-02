// JPEG quantization tables are in the headers before the first scan. A
// coarse luminance table is a compression hint, even for a large frame.
export let coarseJpeg = (bytes) => {
  if (bytes[0] !== 255 || bytes[1] !== 216) return false
  for (let at = 2; at + 4 <= bytes.length;) {
    if (bytes[at] !== 255) return false
    let marker = bytes[at + 1]
    if (marker === 255) {
      at++
      continue
    }
    if (marker === 218 || marker === 217) return false
    let length = bytes[at + 2] * 256 + bytes[at + 3]
    let end = at + 2 + length
    if (length < 2 || end > bytes.length) return false
    if (marker === 219 && length >= 67 && bytes[at + 4] === 0) {
      let table = bytes.subarray(at + 5, at + 69)
      return table.reduce((sum, step) => sum + step, 0) >= 64 * 75
    }
    at = end
  }
  return false
}

export let lowResolution = (image, bytes, coarse = false) =>
  coarse || Boolean(
    image?.w && image?.h && (
      Math.max(image.w, image.h) < 1200 ||
      Math.min(image.w, image.h) < 600 ||
      (bytes > 0 && bytes < image.w * image.h * .065)
    ),
  )
