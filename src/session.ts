/**
 * User-facing flows: first-time setup, unlock (adopting an existing passphrase on a new
 * device), encrypt with the "old plain text may remain" warning, edit, new encrypted block,
 * decrypt permanently, change passphrase, auto-lock.
 */
import { parseEnvelope } from "./crypto";
import type { Graph } from "./core/graph";
import { fill } from "./core/i18n";
import type { SettingsStore } from "./core/settings-store";
import type { Toaster } from "./core/toast";
import { CipherOps } from "./ops";
import type { Settings } from "./settings";
import type { Strings } from "./strings";
import type { DialogController } from "./ui/Dialogs";
import { hasEnvelope, Vault, VERIFIER_TEXT } from "./vault";

export class Session {
  readonly ops: CipherOps;

  constructor(
    private readonly graph: Graph,
    private readonly store: SettingsStore<Settings>,
    readonly vault: Vault,
    private readonly dialogs: DialogController,
    private readonly toaster: Toaster,
    private readonly t: () => Strings,
    findEnvelopeBlocks: () => { uid: string; string: string }[],
    private readonly makeVault: () => Vault = () => new Vault(),
    private readonly settle: () => Promise<void> = () => Promise.resolve(),
  ) {
    this.ops = new CipherOps(graph, vault, () => this.store.get("salt"), findEnvelopeBlocks);
  }

  /** Unlocks, adopts an existing passphrase, or creates one — whatever this device needs. */
  async ensureUnlocked(): Promise<boolean> {
    if (this.vault.unlocked) return true;
    const t = this.t();
    const verifier = this.store.get("verifier");
    if (verifier && parseEnvelope(verifier)) {
      const ok = await this.dialogs.passphrase("unlock", this.store.get("hint"), async ({ pass }) => ((await this.vault.unlock(pass, verifier)) === "ok" ? null : t.wrong));
      if (ok) this.toaster.show({ message: t.unlockedToast, intent: "success", timeoutMs: 2000 });
      return ok;
    }
    const existing = this.ops.findEnvelopeBlocks().find((b) => parseEnvelope(b.string));
    if (existing) {
      const proof = existing.string;
      return this.dialogs.passphrase("adopt", this.store.get("hint"), async ({ pass }) => {
        if ((await this.vault.unlock(pass, proof)) !== "ok") return t.wrong;
        const salt = parseEnvelope(proof)!.salt;
        this.store.set("salt", salt);
        this.store.set("verifier", await this.vault.encrypt(VERIFIER_TEXT, salt));
        return null;
      });
    }
    return this.dialogs.passphrase("create", "", async ({ pass, hint }) => {
      const { salt, verifier: fresh } = await this.vault.create(pass);
      this.store.set("salt", salt);
      this.store.set("verifier", fresh);
      this.store.set("hint", hint ?? "");
      return null;
    });
  }

  lock(): void {
    if (!this.vault.unlocked) return;
    this.vault.lock();
    this.toaster.show({ message: this.t().locked, timeoutMs: 1800 });
  }

  private fail(error: unknown): void {
    this.toaster.show({ message: fill(this.t().failed, { error: error instanceof Error ? error.message : String(error) }), intent: "danger" });
  }

  /** Encrypts a block (optionally its subtree), warning first that old plain text may remain in Roam. */
  async encrypt(uid: string, withChildren: boolean): Promise<boolean> {
    const t = this.t();
    const block = this.graph.block(uid);
    if (!block) return false;
    if (!this.store.get("skipExistingWarning")) {
      const choice = await this.dialogs.confirm(t.existingTitle, [t.existingBody, t.existingLinks], [
        { id: "cancel", label: t.cancel },
        { id: "new", label: t.useNew },
        { id: "go", label: t.encryptAnyway, intent: "primary" },
      ], t.dontWarn);
      if (!choice || choice.id === "cancel") return false;
      if (choice.checked) this.store.set("skipExistingWarning", true);
      if (choice.id === "new") return this.createNew(block.parentUid ?? block.pageUid ?? "", block.order + 1);
    }
    if (!(await this.ensureUnlocked())) return false;
    await this.settle();
    try {
      const { encrypted } = await this.ops.encryptBlock(uid, withChildren);
      this.toaster.show({ message: encrypted ? fill(t.encryptedToast, { n: encrypted }) : t.nothingToEncrypt, intent: encrypted ? "success" : "warning" });
      return encrypted > 0;
    } catch (error) {
      this.fail(error);
      return false;
    }
  }

  async createNew(parentUid: string, order: number | "last"): Promise<boolean> {
    if (!parentUid || !(await this.ensureUnlocked())) return false;
    const t = this.t();
    const text = await this.dialogs.editor(t.newTitle, "", t.newBody);
    if (!text) return false;
    try {
      await this.ops.createEncrypted(parentUid, order, text);
      this.toaster.show({ message: fill(t.encryptedToast, { n: 1 }), intent: "success" });
      return true;
    } catch (error) {
      this.fail(error);
      return false;
    }
  }

  async edit(uid: string): Promise<boolean> {
    if (!(await this.ensureUnlocked())) return false;
    const t = this.t();
    try {
      const current = await this.ops.plaintextOf(uid);
      const text = await this.dialogs.editor(t.editorTitle, current);
      if (text === null || text === current) return false;
      await this.settle();
      await this.ops.rewrite(uid, text);
      return true;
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
    const outcome: { summary: { done: number; failed: string[] } | null } = { summary: null };
    const ok = await this.dialogs.passphrase("change", this.store.get("hint"), async ({ pass, next, hint }) => {
      const verifier = this.store.get("verifier");
      const check = this.makeVault();
      if ((await check.unlock(pass, verifier)) !== "ok") return t.wrong;
      const fresh = this.makeVault();
      const created = await fresh.create(next ?? "");
      outcome.summary = await this.ops.reencryptAll(fresh, created.salt);
      this.store.set("salt", created.salt);
      this.store.set("verifier", created.verifier);
      this.store.set("hint", hint ?? "");
      this.vault.lock();
      await this.vault.unlock(next ?? "", created.verifier);
      return null;
    });
    if (ok && outcome.summary) {
      const { done, failed } = outcome.summary;
      this.toaster.show({ message: fill(t.changedToast, { n: done, failed: failed.length ? fill(t.changedFailed, { n: failed.length }) : "" }), intent: failed.length ? "warning" : "success", timeoutMs: 8000 });
    }
    return ok;
  }
}
