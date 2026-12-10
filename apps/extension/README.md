# SpaceApp Chrome extension (unpacked)

Sends the page (title, URL and the selected text) to Nous or to an agent pane, and lists what needs you (read only).

1. SpaceApp: Settings > Account > API tokens, create a token with "Allow sending prompts to agent panes" on.
2. Chrome: `chrome://extensions`, Developer mode, Load unpacked, pick this folder.
3. Open the extension, Settings: your SpaceApp address and the token. Chrome asks for access to that one address.

Permissions: `activeTab` + `scripting` (the selection of the page you opened it on), `storage` (address and token), and the one
SpaceApp origin. It never reads cookies. A packed release and the Chrome Web Store listing are operator decisions.
