## Page metadata: JSON-LD, Open Graph and the title

Almost every page carries a machine-readable description of itself, and there
are three levels of it. Use the best one the page offers.

**1. JSON-LD** — a `<script type="application/ld+json">` block holding
schema.org objects. This is the most structured level: a recipe arrives with its
ingredients in a list, an article with its author and date, a product with its
price. Most publishing software emits it by default.

**2. Open Graph and meta tags** — `og:title`, `og:description`, `og:image`,
`og:site_name`, `article:published_time`, and plain `<meta name=description>`.
Nearly universal, because it is what a link preview in a chat app reads. It
gives you a title, a sentence and a picture, and nothing structured.

**3. The `<title>` and the text on the page.** The fallback. You always have the
address and usually the title, and that alone is worth saving: a link with a
title is more useful than a bare link.

Handle all three. A clipper that only reads JSON-LD works on the sites that have
it and silently does nothing on the rest, which the person reports as "it's
broken".
