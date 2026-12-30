# Changelog

## 1.0.4 — 2026-12-30

- Fixed: with two keys, unlocking with the second could erase the last copy of the first one. A key is now saved on the key page, and checked, before another key takes its place in the settings.

## 1.0.3 — 2026-12-30

- Fixed: locking left the text of an open editor on screen. It is now hidden, and the draft comes back when you unlock in the same window.
- Fixed: a draft was lost when the vault locked before it was saved, or when saving failed. The editor now stays open until the text is written.
- Fixed: “Encrypt block and children” silently skipped readable text next to encrypted text. That text is now encrypted too, and you are told when a block cannot be fully encrypted.
- Fixed: changing the passphrase replaced a whole block that contained a copy of the key and other text. Only the key is replaced now.
- Fixed: encrypting or decrypting could overwrite an edit that arrived in the meantime.

## 1.0.2 — 2026-12-26

- Fixed: “Encrypt selected blocks” in the multi-select menu did nothing, because Roam clears the selection before the command runs.

## 1.0.1 — 2026-12-25

- New key design: blocks are encrypted with one random key per graph, and your passphrase locks that key. Changing the passphrase is now a single write and no longer rewrites every block.
- The locked key is kept in the extension settings and on the page “Cipher Blocks Key”, so a reinstall no longer depends on the settings.
- Fixed: Edit on the second encrypted text of a block changed the first one.
- Fixed: Edit did not work on blocks whose custom uid is not 9 characters long.
- Fixed: “Encrypt selected blocks” now warns about old text and closes the block editor first, like the other commands.
- Fixed: opening a dialog while another was open left the first command waiting forever.
- Blocks encrypted with 1.0.0 (`cipher:v1`) are not opened by this version. Decrypt them with 1.0.0 before updating.

## 1.0.0 — 2026-12-01

First release.

- Encrypt individual blocks with a passphrase: AES-256-GCM, PBKDF2-SHA256 (600,000 iterations), a fresh IV per block.
- Decrypted text renders in place — main window, sidebar, ((references)), embeds — and locks when you're idle.
- “New encrypted block” writes a secret without ever storing it in plain text.
