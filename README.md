# ChatGPT Message Time & Outline

A local Chrome Manifest V3 extension for `chatgpt.com` and `chat.openai.com`. It adds available timestamps above messages and a collapsible conversation outline.

## Install

1. Open `chrome://extensions` in Chrome.
2. Turn on **Developer mode**.
3. Select **Load unpacked** and choose this project folder.
4. After updating the extension, select its **Reload** button on `chrome://extensions`, then refresh any open ChatGPT conversation tabs.

## Use

On a conversation page, each message is labeled with its role and available timestamp. Use the outline on the right to jump to a message; it can be collapsed. Outline titles are generated from message text locally in the page.

The extension supports legacy `article` / `conversation-turn-*` message nodes and ChatGPT's newer virtualized conversation layout. For the newer layout, it maps `timestampTurns[].sentAtMs` values in React row data to message IDs by role. The legacy path reads `create_time` from message state. If message elements render before React state is ready, the extension retries a limited number of times. Times use the local time zone and are shown to the nearest second. If no matching timestamp is available, the extension displays “Timestamp unavailable.” The page markers and state structures are undocumented ChatGPT front-end implementation details and may change.

## Privacy and permissions

The extension has no background service worker, storage permissions, analytics, or network requests. It consists of an isolated-world content script and a MAIN-world bridge, and runs only on ChatGPT conversation pages. The bridge returns matching message IDs and timestamps. Message text is read only by the local content script to create outline titles. The project does not depend on a remote service or third-party library.
