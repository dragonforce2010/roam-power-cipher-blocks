# Roam Power Cipher Blocks

**Some blocks aren't for everyone. Lock them with a passphrase: you read them as usual, while collaborators, Roam's AI and search only see ciphertext. AES-256, all in your browser.**

![Roam Power Cipher Blocks](https://raw.githubusercontent.com/dragonforce2010/roam-power-cipher-blocks/main/docs/media/market.gif)

- 🔐 **Lock one block, not the whole graph.** Everything else stays searchable.
- 👀 **Unlocked, it reads like a normal note.** In references and the sidebar too.
- ⏱️ **Walk away safely.** It locks itself when you are idle.

▶ **[Watch the demo on YouTube](https://youtu.be/GZc7smSSXdU)** · [All 10 Roam Power plugins in 50 seconds](https://youtu.be/i9vgICCSAX0)

[简体中文说明](https://github.com/dragonforce2010/roam-power-cipher-blocks/blob/main/README.zh-CN.md)

## The details

- **Per block, not per graph.** Keep the health note, the salary number or the client detail private while the rest of the graph stays searchable and AI-ready.
- **Real cryptography.** AES-256-GCM with one random 256-bit key per graph and a fresh IV per block, plus tamper detection. The key itself is locked with your passphrase (PBKDF2-SHA256, 600,000 iterations).
- **Survives a reinstall.** The key, locked with your passphrase, is kept in the extension settings and on the page “Cipher Blocks Key” in your graph. Your passphrase opens your blocks even after the settings are wiped.
- **Change the passphrase safely.** Only the key is locked again, in one block write. Your encrypted blocks are not touched, so an interruption cannot leave them half-changed.
- **Reads like normal notes when unlocked.** Decrypted text renders in place — main window, sidebar, ((references)), embeds — and auto-locks when you're idle.
- **Honest about limits.** It warns that Roam's block history may still hold text you encrypt later, and offers “New encrypted block” so secrets are never stored in plain text.

## Install

1. In Roam, open **Roam Depot** from the left sidebar.
2. Search for **Roam Power Cipher Blocks** and click **Install**.
3. Settings live under **Settings → Roam Power Cipher Blocks**.

## Using it

1. Run **Cipher Blocks: New encrypted block** (or right-click a bullet → **Encrypt block**). The first time, set a passphrase (8+ characters).
2. Unlocked, encrypted blocks show their text with a violet edge; hover for **Edit** and **Lock**.
3. Click the lock in the top bar to lock now. Locking removes every decrypted word from the page; an open editor keeps your draft until you unlock.

![Roam Power Cipher Blocks](https://raw.githubusercontent.com/dragonforce2010/roam-power-cipher-blocks/main/docs/media/hero.png)

## Commands

- Cipher Blocks: New encrypted block
- Encrypt focused block / … and children
- Decrypt focused block permanently
- Unlock / Lock now / Change passphrase
- Block menu: Encrypt / Edit / Decrypt; multi-select: Encrypt selected

## Settings

- Auto-lock after N idle minutes (default 10)
- Lock when the tab is hidden
- Passphrase hint (plain text — never the passphrase)
- Skip the warning for blocks that already have text
- Change passphrase
- Language

## Privacy and data

Encryption happens in your browser with WebCrypto; nothing is sent anywhere. Not protected: page titles, the existence/structure/length of blocks, attachments, and plain text that existed before you encrypted it (block history, exports, search index).

## Known limitations

- Forget the passphrase and the text is gone — there is no recovery.
- Keep the page “Cipher Blocks Key”. If it is deleted and the extension settings are wiped too, encrypted blocks cannot be opened.
- Changing the passphrase does not change the key itself. Someone who knows the old passphrase and has an old copy of the key (from block history or an export) can still open the blocks.
- Links and #tags inside encrypted text no longer create references.

## Quality

Built with Roam's own React and Blueprint (no bundled UI framework), English and 简体中文 interface, light and dark themes. Everything it adds is removed when you disable it. Tested with unit tests and an end-to-end suite in a real Roam graph.

## License

MIT © 2026 Michael Zhang (dragonforce2010)
