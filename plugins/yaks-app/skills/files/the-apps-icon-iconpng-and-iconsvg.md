## The app's icon: `icon.png` and `icon.svg`

Give the app one square image beside `index.html`, such as `icon.svg`,
`icon.png`, `icon.jpg` or `icon.webp`. yaks.app serves a favicon, a 180×180
Apple touch icon, and 192×192 and 512×512 PNG manifest icons, including a padded
maskable icon, from that image. For a private app, only readers can access its
artwork. Signed-out visitors receive generic install icons. The app uses the
yaks.app mark until it has an icon.

Use `app_files` with `op: 'fetch'` to save a picture from a URL. When writing an
SVG, give it the SVG namespace and a viewBox, and draw any lettering as paths so
it renders without fonts.

The platform adds the install links to the served page. The home screen icon is
independent of images in the app's header. For a public app with a release
manifest, the platform carries over its settings and supplies the icon entries.
The page can supply theme colours with `<meta name="theme-color">` or the
`--theme-color` CSS custom property.

An installed app can also show a splash while opening. Android uses the
manifest. On iOS the platform serves startup images for the app's icon and
background, including a dark version when the app specifies a dark background.
An app can supply its own `apple-touch-startup-image` links.
