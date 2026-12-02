# Church website

A church's website on yaks.app, published to the gallery as `church-website`
from https://yourname.yaks.app/church-website/ so the next church starts from
it. NOTES.md, which ships with it, says what each part is and which rows hold
it; an installed copy starts with the forms and empty page words in seed.json,
and the office page (office.html) is where its people set the rest.

`lib.js` holds the logic the pages share (details, page words, repeat rules,
banners, sign-ups), `sermons.ts` reading a YouTube channel's feed, `site.ts` and
`calendar.ts` the public pages, `office.js` the office, and `worker.ts`
robots.txt, sitemap.xml and the sermon sync. Run
`deno task test apps/church-website`.
