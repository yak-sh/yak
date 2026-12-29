/** A picture drawn again, at most 1600 pixels on its long side: a camera's
 * original carries where it was taken, and a drawing carries only what it
 * shows. @module */
export let redrawn = async (file: File, max = 1600): Promise<Blob> => {
  let picture = await createImageBitmap(file)
  let scale = Math.min(1, max / Math.max(picture.width, picture.height))
  let canvas = new OffscreenCanvas(
    Math.max(1, Math.round(picture.width * scale)),
    Math.max(1, Math.round(picture.height * scale)),
  )
  let pen = canvas.getContext('2d')!
  // A JPEG has no clear pixels; they would come out black.
  pen.fillStyle = '#fff'
  pen.fillRect(0, 0, canvas.width, canvas.height)
  pen.drawImage(picture, 0, 0, canvas.width, canvas.height)
  picture.close()
  return await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 })
}
