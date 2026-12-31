## Shared page parts

Write a footer, header, navigation, or other repeated markup once as an HTML
fragment under `_partials/`. For example, put a footer in
`_partials/footer.html` and include it wherever it belongs on a page.

```html
<template data-include="footer"></template>
```

The platform replaces the template with that fragment from the same release or
draft as the page. The fragment can contain `data-copy` marks, which are filled
from the same language as the rest of the page. Relative URLs in the fragment
use the including page's base URL. Use letters, numbers, hyphens and underscores
in the name. A missing fragment leaves the template in place. Includes are
expanded once, on the server, in HTML from files and app workers.
