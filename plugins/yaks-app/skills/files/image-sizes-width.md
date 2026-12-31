## Image sizes: `?width=`

Upload the original, and ask for the size the page draws. Adding `?width=` to an
upload's address answers a smaller copy of the image, made on the server from
the stored original, which is never changed:

    <img src="./api/blob/9f2a…?width=640"
         srcset="./api/blob/9f2a…?width=640 640w,
                 ./api/blob/9f2a…?width=1280 1280w"
         sizes="(max-width: 700px) 100vw, 640px" loading="lazy" />

- The widths are 240, 360, 480, 640, 960, 1280, 1600 and 2048. Any other width
  is `400 image_width`.
- The copy fits inside a square of that many pixels, keeps its proportions and
  is never larger than the original. It is a WebP.
- It works for png, jpeg, gif, webp and avif. Any other file is
  `415 image_type`. For a video, it is a frame of the video at that width.
- `&crop=left,top,width,height` cuts a region out of the image before it is
  sized: each number a fraction of the image's width or height, so
  `?width=480&crop=0.5,0,0.5,1` is its right half, 480 pixels wide. A crop
  outside the image is `400 image_crop`. Images over 20 MB, and videos, have no
  crops.
- It is read with the upload's own permissions.
- `?download` answers the original's bytes as a download, under the name it was
  uploaded with: `<a href="./api/blob/9f2a…?download">`. For many at once, see
  [`./api/blob/zip`](many-files-as-one-download-apiblobzip.md#many-files-as-one-download-apiblobzip).

So a gallery shows a 640-pixel copy of a 12-megapixel photo, a slideshow the
1600 or 2048 one, and the original stays whole for whoever downloads or prints
it.
