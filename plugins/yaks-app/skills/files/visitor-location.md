## Visitor location

Read the visitor's approximate country and continent from the page's navigation
timing entry. The values come from Cloudflare's IP geolocation and are available
without a permission prompt or an additional request.

```js
let navigation = performance.getEntriesByType('navigation')[0]
let metric = navigation?.serverTiming?.findLast(({ name }) =>
  name === 'yak-location'
)
let [country, continent] = (metric?.description ?? '-').split('-')
```

Each value is a two-letter code, such as `UG` for Uganda and `AF` for Africa.
Either value can be an empty string. Provide a default for visitors whose
location is unknown. The platform adds the location to each navigation response
after the shared edge cache is read, so every visitor can use the same cached
HTML.
