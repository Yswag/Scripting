# Save It

[繁體中文](README.md)

Save Telegram message links to Saved Messages or a chat you choose on iPhone. Runs as a Scripting app script.

## Features

- Supports public channels, private channels (`t.me/c/…`), forum topics, albums (full album or `?single`), and channel comments (`?comment=…`)
- Live post preview with thumbnail, caption, and media metadata
- Clipboard link detection with one-tap paste
- Three save methods
  - **Forward**: fastest, keeps a "forwarded from" label, blocked on protected channels
  - **Reference**: fastest, no source label, blocked on protected channels
  - **Re-upload**: resends from your account, works on protected channels, shows upload progress, and can be cancelled mid-transfer
- Save to Saved Messages, any group or channel you can post in, or a forum topic
- Optional custom API credentials (`api_id` / `api_hash`)
- Traditional Chinese, Simplified Chinese, and English (follows system language), with dark mode

## Usage

1. Open Save It in Scripting
2. First launch installs required packages automatically (network required)
3. Sign in with your Telegram phone number (and two-step password if enabled)
4. Paste a message link and tap Save

## Privacy

- Connects directly to Telegram's servers via MTProto with no third-party relay
- Stores your login session and media DC keys in the iOS Keychain
- Requests clipboard access only when you first tap Paste

## Structure

| Path | Contents |
| --- | --- |
| `telegram/` | MTProto connection, sign-in, link parsing, previews, forward, reference, and re-upload |
| `ui/` | SwiftUI views, state (`store.ts`), and error mapping (`errors.ts`) |
| `ui/i18n/` | Locale detection and dictionaries (`zh-Hant.ts`, `zh-Hans.ts`, `en.ts`) |

When adding or changing UI copy, add the key to `ui/i18n/messages.ts` and update all three dictionaries; missing entries fail type-checking.
