# Print service fixture previews

`deno run -A bin/print-previews.ts <config.json>` deploys both app source
directories to dedicated fixture apps and uploads a private licensed font to
each. Each app runs `@yaks/print` with its own fixture printer and simulated
checkout. CrayonBloom also uses fixture stories and artwork. The script leaves
payment accounts, Lulu credentials, domains and model keys unconfigured and
publishes the PrintBound integration as unlisted.

Create two private apps under agent fixture accounts with `yak command app_new`
and retain their returned IDs. Sign in to those accounts locally with
`yak auth yaks.app --as
<fixture>@bot.yak.sh`. Give the setup command a local
configuration file:

```json
{
  "font": "/path/to/licensed/CrimsonText-Regular.ttf",
  "assets": "/path/to/curated-public-assets",
  "printer": {
    "at": "printer-fixtures/printbound",
    "id": "<PrintBound app UUID>",
    "as": "printer-fixtures"
  },
  "coloring": {
    "at": "coloring-fixtures/crayonbloom",
    "id": "<CrayonBloom app UUID>",
    "as": "coloring-fixtures"
  }
}
```

The assets directory holds the paths in `apps/crayonbloom/public-assets.json`:
original theme PNGs and their printable PDFs. Their bytes stay outside git. Omit
`assets` when the app already holds these files; source pushes preserve uploaded
images and PDFs. The setup uses each selected account's own person as the
fixture font's customer. A connection without a website session can name that
person explicitly with `buyer` in its target.

Use each app's `/studio` route to test document preparation, quotes and
receipts. Preparation uses the deployed PDF renderer. The fixture printer stores
simulated order progress in the app's store.
