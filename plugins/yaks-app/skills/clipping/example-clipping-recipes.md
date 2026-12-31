## Example: clipping recipes

A recipe page's JSON-LD is a schema.org `Recipe`, and the useful fields are
`name`, `recipeIngredient`, `recipeInstructions`, `recipeYield`, `totalTime` and
`image`. The app declares what it will filter on:

    { "$defs": {
        "recipe": { "properties": {
          "serves":  { "type": "number" },
          "minutes": { "type": "number" },
          "image":   { "type": "string" } } },
        "source": { "properties": {
          "url": { "type": "string", "format": "uri" },
          "at":  { "type": "string", "format": "date-time" } } } } }

The ingredients and the method go in `doc.body`, as markdown. That follows the
guide's rule: a property for what you filter, sort or draw as a field, and the
body for the text a person reads. Here it has a concrete benefit: `search()`
reads `doc` and nothing else, so ingredients in the body let a search such as
"what can I do with a lemon" find the recipe, and the same list in a property of
its own would not be searched.

    let minutes = (iso) => {
      let m = /^P(?:.*?T)?(?:(\d+)H)?(?:(\d+)M)?/.exec(String(iso ?? ''))
      return m ? Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0) : 0
    }

    // recipeInstructions is a string, a list of strings, a list of
    // HowToStep, or HowToSections holding those. This flattens all four into
    // one list of steps.
    let steps = (v) => {
      if (typeof v == 'string') {
        return v.split('\n').map((s) => s.trim()).filter(Boolean)
      }
      return [].concat(v ?? []).flatMap((s) =>
        typeof s == 'string' ? [s.trim()]
        : typed(s, 'HowToSection') ? steps(s.itemListElement)
        : [str(s)]
      ).filter(Boolean)
    }

    let cooking = (ld) => {
      let r = things(ld).find((n) => typed(n, 'Recipe'))
      if (!r) return null
      let bits = [].concat(r.recipeIngredient ?? []).map(str).filter(Boolean)
      let how = steps(r.recipeInstructions)
      return {
        title: str(r.name),
        serves: parseInt(str(r.recipeYield), 10) || null,
        minutes: minutes(r.totalTime ?? r.cookTime) || null,
        picture: src(r.image),
        body: [
          ...(bits.length ? ['## Ingredients', '', ...bits.map((b) => `- ${b}`),
            ''] : []),
          ...(how.length ? ['## Method', '',
            ...how.map((s, i) => `${i + 1}. ${s}`)] : []),
        ].join('\n'),
      }
    }

**Storing the picture.** The site's copy can move, expire or go behind a login,
so fetch the bytes and upload them to the app's own store. The blob endpoint
accepts them from a worker exactly as it accepts them from a page:

    let kept = async (env, at) => {
      if (!at) return ''
      let got = await fetch(at)
      if (!got.ok) return ''
      let bytes = await got.arrayBuffer()
      if (bytes.byteLength > 20_000_000) return ''   // this app's own limit
      let saved = await env.STORE.fetch('/blob', {
        method: 'POST',
        headers: {
          'content-type': got.headers.get('content-type') ?? 'image/jpeg',
          'x-yak-name': encodeURIComponent(
            new URL(at).pathname.split('/').pop() || 'picture'),
        },
        body: bytes,
      })
      return saved.ok ? (await saved.json()).eid : ''
    }

`kept` returns the eid of the uploaded bytes, which is what `recipe.image`
holds: the same `text` property a photo an app uploaded would use, displayed
with `./api/blob/<eid>`. Each fetch here is a subrequest, and the limit is 50
per request: the page, the picture, the upload and the write make four.

The 20 MB check is this example's own choice, not the endpoint's: `POST /blob`
sets no size limit of its own. It refuses an upload with `413` only when the
bytes are larger than the `maxLength` the app declares for `blob` in its
`vocab.json` (code `too_large`), or when the space's storage for photos and
files is full (code `space_full`). `kept` returns an empty string for either
refusal, as for any other, and the recipe is saved without its picture.

Then the middle of the route gains two lines. Where the generic worker built
`title` and `body` from the meta tags, a recipe page overrides them:

    let dish = cooking(page.ld)
    let title = dish?.title || str(ld.name) || m['og:title'] ||
      page.title || told || from
    let body = dish?.body || str(ld.description) || m['og:description'] || ''
    let image = await kept(env, dish?.picture || m['og:image'] || '')

    // …and the bundle carries the recipe when there was one:
    entities: [{
      entity: { eid },
      doc: { title, body },
      ...(dish ? { recipe: {
        serves: dish.serves, minutes: dish.minutes, image } } : {}),
      source: { url: from, at: new Date().toISOString() },
    }]

A page with no `Recipe` in it is still saved, as a `doc` with a `source` that
search finds and the person can edit later. Aim for that behaviour in any
clipper you write: never refuse to save something because you did not recognise
it.
