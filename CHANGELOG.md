# Changelog

## 1.0.0 — 2026-12-01

First release.

- **Per block, not per graph.** Keep the health note, the salary number or the client detail private while the rest of the graph stays searchable and AI-ready.
- **Real cryptography.** AES-256-GCM with PBKDF2-SHA256 (600,000 iterations), a fresh IV per block, tamper detection, keys that never leave memory.
- **Self-contained envelopes.** Each block stores `` `cipher:v1:salt:iv:ciphertext` `` — your passphrase alone opens it, even after reinstalling.
- **Reads like normal notes when unlocked.** Decrypted text renders in place — main window, sidebar, ((references)), embeds — and auto-locks when you're idle.
- **Honest about limits.** It warns that Roam's block history may still hold text you encrypt later, and offers “New encrypted block” so secrets are never stored in plain text.
