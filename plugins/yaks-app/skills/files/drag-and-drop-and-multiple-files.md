## Drag-and-drop and multiple files

Files arrive from a file input or from a drag-and-drop. Both give you a
`FileList`:

    let took = async (files) => {                 // one at a time
      for (let file of files) await add(file)
    }
    drop.addEventListener('dragover', (e) => e.preventDefault())
    drop.addEventListener('drop', (e) => {
      e.preventDefault()
      took(e.dataTransfer.files)
    })

`dragover` must call `preventDefault` or the browser opens the file instead of
passing it to the page, and uploading one at a time keeps a dropped folder of
twenty photos from making twenty requests at once.
