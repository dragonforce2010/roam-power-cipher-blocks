import { beforeEach, describe, expect, it } from "vitest";
import { ENVELOPE } from "../src/crypto";
import { Lifecycle } from "../src/core/lifecycle";
import { SettingsStore } from "../src/core/settings-store";
import { Toaster } from "../src/core/toast";
import { Session } from "../src/session";
import { SCHEMA } from "../src/settings";
import { STRINGS } from "../src/strings";
import type { DialogController, PassMode } from "../src/ui/Dialogs";
import { Vault } from "../src/vault";
import { FakeGraph } from "./shared/fake-graph";
import { fakeRoam } from "./shared/fake-roam";

const FAST = 1000;

/** Answers dialogs from a script: passphrase values, editor text, confirm choice. */
class ScriptedDialogs {
  passModes: PassMode[] = [];
  answers: { pass?: string; next?: string; hint?: string; editor?: string | null; confirm?: { id: string; checked: boolean } | null } = {};
  errors: (string | null)[] = [];
  async passphrase(mode: PassMode, _hint: string, check: (v: { pass: string; next?: string; hint?: string }) => Promise<string | null>) {
    this.passModes.push(mode);
    const error = await check({ pass: this.answers.pass ?? "", next: this.answers.next, hint: this.answers.hint });
    this.errors.push(error);
    return error === null;
  }
  async editor() {
    return this.answers.editor ?? null;
  }
  async confirm() {
    return this.answers.confirm ?? null;
  }
}

let g: FakeGraph;
let dialogs: ScriptedDialogs;
let store: SettingsStore<typeof SCHEMA>;
let session: Session;
const envelopeBlocks = () => g.allBlocks().filter((b) => ENVELOPE.test(b.string)).map((b) => ({ uid: b.uid, string: b.string }));

function newSession(roam = fakeRoam()) {
  store = new SettingsStore(roam.api, SCHEMA, "t");
  dialogs = new ScriptedDialogs();
  session = new Session(g, store, new Vault(FAST), dialogs as unknown as DialogController, new Toaster("cph", new Lifecycle()), () => STRINGS.en, envelopeBlocks, () => new Vault(FAST));
  return roam;
}

beforeEach(() => {
  g = new FakeGraph();
  newSession();
});

describe("setup and unlock (FR-3, FR-3a)", () => {
  it("creates a passphrase the first time, then unlocks with the stored verifier", async () => {
    dialogs.answers = { pass: "long enough passphrase", hint: "the usual" };
    expect(await session.ensureUnlocked()).toBe(true);
    expect(dialogs.passModes).toEqual(["create"]);
    expect(store.get("verifier")).toMatch(ENVELOPE);
    expect(store.get("hint")).toBe("the usual");
    session.lock();
    dialogs.answers = { pass: "wrong" };
    expect(await session.ensureUnlocked()).toBe(false);
    expect(dialogs.errors.at(-1)).toBe("Wrong passphrase.");
    dialogs.answers = { pass: "long enough passphrase" };
    expect(await session.ensureUnlocked()).toBe(true);
    expect(dialogs.passModes).toEqual(["create", "unlock", "unlock"]);
  });

  it("on a device without settings, must reuse the graph's existing passphrase (AC-8)", async () => {
    dialogs.answers = { pass: "first passphrase!", confirm: { id: "go", checked: false } };
    const p = g.page("P", ["secret"]);
    await session.encrypt(g.children(p)[0].uid, false);
    newSession(fakeRoam()); // new device: empty settings
    dialogs.answers = { pass: "a different passphrase" };
    expect(await session.ensureUnlocked()).toBe(false);
    expect(dialogs.passModes).toEqual(["adopt"]);
    dialogs.answers = { pass: "first passphrase!" };
    expect(await session.ensureUnlocked()).toBe(true);
    expect(store.get("verifier")).toMatch(ENVELOPE);
  });
});

describe("encrypting existing text (FR-7a)", () => {
  it("warns first; cancel writes nothing", async () => {
    const p = g.page("P", ["diary"]);
    const uid = g.children(p)[0].uid;
    dialogs.answers = { pass: "long enough passphrase", confirm: { id: "cancel", checked: false } };
    expect(await session.encrypt(uid, false)).toBe(false);
    expect(g.textOf(uid)).toBe("diary");
  });

  it("'write a new encrypted block instead' creates a block after it and leaves the original", async () => {
    const p = g.page("P", ["diary", "next"]);
    const uid = g.children(p)[0].uid;
    dialogs.answers = { pass: "long enough passphrase", confirm: { id: "new", checked: false }, editor: "fresh secret" };
    expect(await session.encrypt(uid, false)).toBe(true);
    expect(g.childTexts(p)[0]).toBe("diary");
    expect(g.childTexts(p)[1]).toMatch(ENVELOPE);
    expect(g.childTexts(p)[2]).toBe("next");
  });

  it("'don't show again' skips the warning next time", async () => {
    const p = g.page("P", ["a", "b"]);
    const [a, b] = g.children(p).map((x) => x.uid);
    dialogs.answers = { pass: "long enough passphrase", confirm: { id: "go", checked: true } };
    await session.encrypt(a, false);
    dialogs.answers = { confirm: null };
    expect(await session.encrypt(b, false)).toBe(true);
    expect(g.textOf(b)).toMatch(ENVELOPE);
  });
});

describe("edit, decrypt, change passphrase", () => {
  it("edits through the dialog and decrypts permanently only after confirming", async () => {
    const p = g.page("P", ["old"]);
    const uid = g.children(p)[0].uid;
    dialogs.answers = { pass: "long enough passphrase", confirm: { id: "go", checked: false } };
    await session.encrypt(uid, false);
    dialogs.answers = { editor: "updated" };
    expect(await session.edit(uid)).toBe(true);
    expect(await session.ops.plaintextOf(uid)).toBe("updated");
    dialogs.answers = { confirm: { id: "cancel", checked: false } };
    expect(await session.decrypt(uid)).toBe(false);
    dialogs.answers = { confirm: { id: "go", checked: false } };
    expect(await session.decrypt(uid)).toBe(true);
    expect(g.textOf(uid)).toBe("updated");
  });

  it("changes the passphrase: everything re-encrypted, old passphrase no longer works", async () => {
    const p = g.page("P", ["one", "two"]);
    dialogs.answers = { pass: "old passphrase 1", confirm: { id: "go", checked: true } };
    for (const b of g.children(p)) await session.encrypt(b.uid, false);
    dialogs.answers = { pass: "old passphrase 1", next: "new passphrase 2", hint: "" };
    expect(await session.changePassphrase()).toBe(true);
    const fresh = new Vault(FAST);
    expect(await fresh.unlock("old passphrase 1", g.childTexts(p)[0])).toBe("wrong-passphrase");
    expect(await fresh.unlock("new passphrase 2", g.childTexts(p)[0])).toBe("ok");
    expect(await fresh.decrypt(g.childTexts(p)[1])).toBe("two");
    expect(session.vault.unlocked).toBe(true);
  });
});
