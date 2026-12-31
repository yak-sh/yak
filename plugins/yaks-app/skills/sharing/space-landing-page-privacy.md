## Space landing page privacy

The space landing page lists only the apps the visitor can open. It does not
show a count of hidden apps. If no apps are publicly listed, the platform's
landing page returns `X-Robots-Tag: noindex` and the space does not advertise or
serve a sitemap at the space address. The landing page hides the space name by
default in this case. A space owner can show just the space name in **Settings**
or with `space_set(public_name: true)`. This does not list private apps or
change indexing. Sign-in pages and link previews follow the same rule: while the
landing page hides the name, they show the space's address or no name.

Private app artwork, including generated install icons and splash images, uses
the app's read access. A page's own link to an icon file in the release follows
the other release files: a stranger loads it only where `assets.public` lists
it, the app's worker serves it, or the app publishes that release. The sign-in
page and the install manifest can use generic platform icons without disclosing
the app's artwork.
