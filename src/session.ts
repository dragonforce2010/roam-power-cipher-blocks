/**
 * User-facing flows: first-time setup, unlock (with the graph's copy of the key on a new device
 * or after a reinstall), encrypt with the "old plain text may remain" warning, edit, new
 * encrypted block, decrypt permanently, change passphrase, auto-lock.
 */
import type { Graph } from "./core/graph";
import { fill } from "./core/i18n";
import type { SettingsStore } from "./core/settings-store";
import type { Toaster } from "./core/toast";
import type { Keyring } from "./keyring";
import { CipherOps } from "./ops";
import type { Settings } from "./settings";
import type { Strings } from "./strings";
import type { DialogController } from "./ui/Dialogs";
import { hasEnvelope, type Vault } from "./vault";

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export class Session {
  readonly ops: CipherOps;

  constructor(
    private readonly graph: Graph,
    private readonly store: SettingsStore<Settings>,
    readonly vault: Vault,
    private readonly keyring: Keyring,
    private readonly dialogs: DialogController,
    private readonly toaster: Toaster,
    private readonly t: () => Strings,
    /** Whether the graph holds encrypted text. Must throw when the graph cannot be read. */
    private readonly hasEncryptedBlocks: () => boolean,
    private readonly settle: () => Promise<void> = () => Promise.resolve(),
  ) {
    this.ops = new CipherOps(graph, vault);
  }

  /** Unlocks with an existing key, or creates one when neither the settings nor the graph has any. */
  async ensureUnlocked(): Promise<boolean> {
    if (this.vault.unlocked) return true;
    try {
      if (this.keyring.records().length) return await this.askToUnlock();
      return await this.askToCreate();
    } catch (error) {
      this.fail(error);
      return false;
    }
  }

  private async askToUnlock(): Promise<boolean> {
    const known = this.keyring.inSettings;
    const ok = await this.dialogs.passphrase(known ? "unlock" : "adopt", this.store.get("hint"), ({ pass }) => this.unlockDraft(pass));
    return ok && this.vault.unlocked;
  }

  private async askToCreate(): Promise<boolean> {
    const t = this.t();
    if (this.hasEncryptedBlocks()) {
      const choice = await this.dialogs.confirm(t.keyMissingTitle, [t.keyMissingBody, t.keyMissingNew], [
        { id: "cancel", label: t.cancel },
        { id: "new", label: t.keyMissingCreate, intent: "danger" },
      ]);
      if (choice?.id !== "new") return false;
    }
    const ok = await this.dialogs.passphrase("create", "", ({ pass, hint }) =>
      this.guarded(async () => {
        if (this.keyring.records().length) return t.keyArrived; // another device was faster
        const keys = await this.keyring.create(pass);
        this.store.set("hint", hint ?? "");
        this.vault.open(keys);
        return null;
      }),
    );
    return ok && this.vault.unlocked;
  }

  /** Runs a dialog check; a failure becomes the dialog's error message. */
  private async guarded(check: () => Promise<string | null>): Promise<string | null> {
    try {
      return await check();
    } catch (error) {
      return fill(this.t().failed, { error: messageOf(error) });
    }
  }

  async unlockWith(passphrase: string): Promise<boolean> {
    const result = await this.keyring.unlock(passphrase);
    if (!result) return false;
    const t = this.t();
    this.vault.open(result.keys);
    if (result.outdated) this.toaster.show({ message: t.outdatedToast, intent: "warning", timeoutMs: 10_000 });
    else if (result.repairError) this.toaster.show({ message: fill(t.repairToast, { error: messageOf(result.repairError) }), intent: "warning", timeoutMs: 10_000 });
    else this.toaster.show({ message: t.unlockedToast, intent: "success", timeoutMs: 2000 });
    return true;
  }

  /** Unlock from inside the editor, which stays open; returns the error to show, or null. */
  unlockDraft(passphrase: string): Promise<string | null> {
    return this.guarded(async () => ((await this.unlockWith(passphrase)) ? null : this.t().wrong));
  }

  lock(): void {
    if (!this.vault.unlocked) return;
    this.vault.lock();
    this.toaster.show({ message: this.t().locked, timeoutMs: 1800 });
  }

  private fail(error: unknown): void {
    this.toaster.show({ message: fill(this.t().failed, { error: messageOf(error) }), intent: "danger" });
  }

  /** Encrypts blocks (optionally with their subtrees), warning first that old plain text may remain in Roam. */
  async encrypt(uids: string[], withChildren: boolean): Promise<boolean> {
    const t = this.t();
    const blocks = uids.map((uid) => this.graph.block(uid)).filter((b) => b !== null);
    if (!blocks.length) return false;
    if (!this.store.get("skipExistingWarning")) {
      const single = blocks.length === 1;
      const choice = await this.dialogs.confirm(single ? t.existingTitle : fill(t.existingTitleMany, { n: blocks.length }), [t.existingBody, t.existingLinks], [
        { id: "cancel", label: t.cancel },
        ...(single ? [{ id: "new", label: t.useNew }] : []),
        { id: "go", label: t.encryptAnyway, intent: "primary" as const },
      ], t.dontWarn);
      if (!choice || choice.id === "cancel") return false;
      if (choice.checked) this.store.set("skipExistingWarning", true);
      if (choice.id === "new") return this.createNew(blocks[0].parentUid ?? blocks[0].pageUid ?? "", blocks[0].order + 1);
    }
    if (!(await this.ensureUnlocked())) return false;
    await this.settle();
    let encrypted = 0;
    let left = 0;
    try {
      for (const block of blocks) {
        const result = await this.ops.encryptBlock(block.uid, withChildren);
        encrypted += result.encrypted;
        left += result.left;
      }
    } catch (error) {
      this.fail(error);
      return false;
    }
    const done = encrypted ? fill(t.encryptedToast, { n: encrypted }) : "";
    if (left) this.toaster.show({ message: [done, fill(t.leftToast, { n: left })].filter(Boolean).join(t.sentenceGap), intent: "warning", timeoutMs: 12_000 });
    else this.toaster.show({ message: done || t.nothingToEncrypt, intent: encrypted ? "success" : "warning" });
    return encrypted > 0;
  }

  async createNew(parentUid: string, order: number | "last"): Promise<boolean> {
    if (!parentUid || !(await this.ensureUnlocked())) return false;
    const t = this.t();
    let created = false;
    const save = (text: string) =>
      this.guarded(async () => {
        await this.ops.createEncrypted(parentUid, order, text);
        created = true;
        this.toaster.show({ message: fill(t.encryptedToast, { n: 1 }), intent: "success" });
        return null;
      });
    await this.dialogs.editor(t.newTitle, "", save, t.newBody);
    return created;
  }

  /** Edits the given envelope of a block (the pill that was clicked), or its first one. */
  async edit(uid: string, envelope?: string): Promise<boolean> {
    if (!(await this.ensureUnlocked())) return false;
    const t = this.t();
    try {
      const target = envelope ?? this.ops.firstEnvelope(uid);
      const current = await this.vault.decrypt(target);
      let written = false;
      const save = (text: string) =>
        this.guarded(async () => {
          if (text === current) return null;
          await this.settle();
          await this.ops.rewrite(uid, target, text);
          written = true;
          return null;
        });
      await this.dialogs.editor(t.editorTitle, current, save);
      return written;
    } catch (error) {
      this.fail(error);
      return false;
    }
  }

  async decrypt(uid: string): Promise<boolean> {
    const block = this.graph.block(uid);
    if (!block || !hasEnvelope(block.string)) return false;
    if (!(await this.ensureUnlocked())) return false;
    const t = this.t();
    const choice = await this.dialogs.confirm(t.decryptTitle, [t.decryptBody], [
      { id: "cancel", label: t.cancel },
      { id: "go", label: t.decrypt, intent: "danger" },
    ]);
    if (choice?.id !== "go") return false;
    try {
      await this.settle();
      const ok = await this.ops.decryptPermanently(uid);
      if (ok) this.toaster.show({ message: t.decryptedToast, intent: "success" });
      return ok;
    } catch (error) {
      this.fail(error);
      return false;
    }
  }

  async changePassphrase(): Promise<boolean> {
    if (!(await this.ensureUnlocked())) return false;
    const t = this.t();
    const ok = await this.dialogs.passphrase("change", this.store.get("hint"), ({ pass, next, hint }) =>
      this.guarded(async () => {
        const keys = await this.keyring.changePassphrase(pass, next ?? "");
        if (!keys) return t.wrong;
        this.store.set("hint", hint ?? "");
        this.vault.open(keys);
        return null;
      }),
    );
    if (ok) this.toaster.show({ message: t.changedToast, intent: "success", timeoutMs: 6000 });
    return ok;
  }
}
