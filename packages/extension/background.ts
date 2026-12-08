/// <reference types="chrome" />
// The extension's service worker: the toolbar button opens the side panel,
// in the window it is pressed in. Everything else is the panel's, and lives
// only while it is open.

chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })
  .catch(reportError)
