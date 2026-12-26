# Changelog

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
