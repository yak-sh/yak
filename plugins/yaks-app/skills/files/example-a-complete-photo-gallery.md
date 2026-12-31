## Example: a complete photo gallery

The whole page: pick files, upload the originals, check for an existing row
before writing one, then render the gallery at the size it draws, with each
image's space reserved.

    <!doctype html>
    <meta charset="utf-8" />
    <title>The wall</title>
    <input type="file" id="pick" accept="image/*" multiple />
    <p id="say"></p>
    <div id="wall"></div>
    <script type="module">
      import { apply, me, query, subscribe, upload }
        from './api/client.js'

      let pick = document.getElementById('pick')
      let wall = document.getElementById('wall')
      let say = (words) => document.getElementById('say').textContent = words
      let add = async (file) => {
        try {
          say(`sending ${file.name}…`)
          let sent = await upload(file)
          // Identical bytes are stored once; our photo rows are not.
          // Check before writing one, or the photo is shown twice.
          let [seen] = await query(`.photo.blob=${sent.eid}`)
          if (!seen) {
            await apply({ photo: { caption: file.name, blob: sent.eid } })
          }
          say('')
        } catch (e) {
          e.signIn ? location = e.signIn : say(e.message)
        }
      }

      pick.addEventListener('change', async () => {
        for (let file of pick.files) await add(file)
        pick.value = ''
      })

      // The photos and each image's size, in one subscription, redrawn on
      // every change — including one made on another device while this
      // page is open.
      subscribe('.photo|.image', (rows) => {
        let size = new Map(rows.filter((r) => r.image)
          .map((r) => [r.entity.eid, r.image]))
        wall.replaceChildren(...rows.filter((r) => r.photo).map((p) => {
          let img = document.createElement('img')
          img.src = `./api/blob/${p.photo.blob}?width=640`
          img.alt = p.photo.caption || ''
          img.loading = 'lazy'
          let box = size.get(p.photo.blob)
          if (box) { img.width = box.w; img.height = box.h }
          return img
        }))
      })

      // Show the input only to someone this app accepts a write from,
      // checked after the subscription starts rather than before it.
      let who = await me()
      if (!who.writes) {
        pick.remove()
        say(who.signIn ? 'Sign in to add a photo.' : 'Look only.')
      }
    </script>

The important line is the check before the write: when two visitors send the
identical image, the platform stores one blob and one `attachment` row, but a
`photo` row the app declares is a separate row, and two of them show as two
pictures in the gallery. The photos and their sizes come from one subscription,
so the page loads its data in one round trip and a photo added later arrives
with its size ([Performance](../speed/SKILL.md)).
