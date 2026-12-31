## Products: the `product` component

A product is an ordinary entity: `doc` for its title and description, and
`product` for the rest. **`product` is one of the platform's own components**,
like `task` and `comment`, so every app already has it and no `vocab.json`
declares it. It is the platform's because the checkout endpoint reads
`price_cents` from this row, and the platform defines every component it charges
money against.

    product { price_cents, interval, sizes, stock, image }

`sizes` lists the variants you offer, comma separated; a page turns one of them
into the `options` of a cart line. `stock` is a count the app keeps itself:
nothing on the platform decrements it.

    { "entity": { "eid": "$tee" },
      "alias": { "name": "shirt:everyday-charcoal" },
      "doc": { "title": "Everyday Tee — Charcoal",
               "body": "Heavyweight cotton, boxy cut." },
      "product": { "price_cents": 2800, "sizes": "S, M, L, XL",
                   "stock": 24, "image": "tee-charcoal.svg" } }

`price_cents` is always a whole number of cents. `2800` is $28.00; a price
written as `28` sells the shirt for $0.28. The `alias` makes a seed file safe to
load twice (<https://yaks.app/docs/store.md>).

A page reads products from the store like any other rows:

    import { subscribe } from './api/client.js'

    subscribe('.product&?doc', draw)
