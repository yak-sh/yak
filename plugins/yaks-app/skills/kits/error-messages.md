## Error messages

Use `ErrorNotice` from `@yaks/ui` for a page that fails to load. For a failed
action, keep an `ErrorNotice.Slot` beside the control or inside its dialog. The
slot uses the width of its containing row. Place it below the action, or use
`mod="above"` before the first control to float above it. Use `mod="reserved"`
in a full-width row when adjacent controls need to stay clear of the notice,
such as a dialog's footer.

Name what failed and the next step, for example “The invitation could not be
sent. Check the address and try again.” Send technical details to logging and
pass user-facing copy to the notice. A DOM view can update the mounted notice
with `showError(scope, message)` and clear it on retry with `showError(scope)`.
Keep unsaved input available for the retry.

Static HTML apps can import `actionError(control, message)`,
`clearError(control)`, and `pageError(status, message)` from
`./api/_client-error.js`. The module draws the same kit notice and loads the
styles it needs.
