## The clip page (`clip.html`)

The page the bookmarklet opens. It calls the route, shows what was saved, and
has a box for pasting an address by hand. Save it as `clip.html` beside
`index.html`. `/clip` is the worker's route and `clip.html` is a file, so they
are two different addresses, and the worker's routes are matched before the
app's files are looked at.

    <!doctype html>
    <meta charset="utf-8" />
    <title>Clip a page</title>
    <p id="say">…</p>
    <div id="what"></div>
    <form id="by-hand" hidden>
      <input name="url" type="url" placeholder="paste an address" size="40" />
      <button>Clip it</button>
    </form>
    <p><a href="./">Back to everything saved</a></p>
    <script type="module">
      let say = (words) => document.getElementById('say').textContent = words
      let what = document.getElementById('what')
      let form = document.getElementById('by-hand')

      let clip = async (from, told) => {
        say('Reading it…')
        let r = await fetch('./clip?url=' + encodeURIComponent(from) +
          '&title=' + encodeURIComponent(told ?? ''))
        let got = await r.json()
        if (got.error) return say(got.error)
        say(got.thin
          ? 'That site would not let us read it, so the link is saved.'
          : 'Saved.')
        what.innerHTML = ''
        let h = document.createElement('h2')
        h.textContent = got.title
        what.append(h)
        if (got.image) {
          let img = document.createElement('img')
          img.src = './api/blob/' + got.image
          img.width = 320
          what.append(img)
        }
      }

      let asked = new URLSearchParams(location.search)
      if (asked.get('url')) {
        await clip(asked.get('url'), asked.get('title'))
      } else {
        say('Paste an address, or use the Clip button on your bookmarks bar.')
      }
      form.hidden = false
      form.addEventListener('submit', (e) => {
        e.preventDefault()
        clip(new FormData(form).get('url'))
      })
    </script>

(Have the route return `image` beside `eid` and `title` if you want the picture
drawn here.)
