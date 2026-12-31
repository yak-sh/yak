## Content editors and ministry roles

1. Have the site builder put editable pages, events and image records in the
   app's store, give each record a ministry area and provide controls for
   editing those records. The built-in Edit mode edits outlined wording in
   [`copy.json`](../copy/SKILL.md), which is part of the app's release files.
2. As a space owner, ask the space's Operator to define a **Content editor** app
   role with read and write abilities for the website's content records. For a
   **Kids ministry editor** role, give it write abilities only for records in
   the Kids area. For example, with an `area` property on each record, the write
   queries could be `.ministry_page.area=kids`, `.ministry_event.area=kids` and
   `.ministry_image.area=kids`. The role uses `level: 'editor'` and the app's
   own record and property names.
3. In **People**, choose the website under **Invite to**. Select **Content
   editor** or the ministry role and clear the built-in **Editor** checkbox. For
   someone already listed under the website, choose **Roles** beside their name
   to change their app roles. Keep the built-in Editor unchecked when their
   changes should be limited to the records selected by their custom roles.
4. After accepting the invitation, the person opens the website to make changes
   in its editing controls. The app's store checks each write against their
   roles. For outlined wording, use the pencil and choose **Send for review**.
   The app role's reviewer can release that wording from Updates. An owner or
   editor with build access can save outlined wording and deploy code directly.
