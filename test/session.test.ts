import { beforeEach, describe, expect, it } from "vitest";
import { ENVELOPE, KEY_RECORD, parseKeyRecord } from "../src/crypto";
import { Lifecycle } from "../src/core/lifecycle";
import { SettingsStore } from "../src/core/settings-store";
import { Toaster } from "../src/core/toast";
import { KEY_PAGE, Keyring } from "../src/keyring";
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
  /** Runs while the editor is open, before each save. */
  beforeSave: () => void = () => undefined;
  saves: (string | null)[] = [];
  async passphrase(mode: PassMode, _hint: string, check: (v: { pass: string; next?: string; hint?: string }) => Promise<string | null>) {
    this.passModes.push(mode);
    const error = await check({ pass: this.answers.pass ?? "", next: this.answers.next, hint: this.answers.hint });
    this.errors.push(error);
    return error === null;
  }
  /** Saves the scripted text, and once more when the first attempt fails. */
  async editor(_title: string, _initial: string, save: (text: string) => Promise<string | null>) {
    if (this.answers.editor == null) return;
    for (let i = 0; i < 2; i++) {
      this.beforeSave();
      this.saves.push(await save(this.answers.editor));
      if (this.saves.at(-1) === null) return;
      await session.unlockDraft(this.answers.pass ?? "");
    }
  }
  async confirm() {
    return this.answers.confirm ?? null;
  }
}

let g: FakeGraph;
let dialogs: ScriptedDialogs;
let store: SettingsStore<typeof SCHEMA>;
let session: Session;
let settled: number;

const blocksWith = (pattern: RegExp) => g.allBlocks().filter((b) => pattern.test(b.string)).map((b) => ({ uid: b.uid, string: b.string }));
const keyBlocks = () => blocksWith(KEY_RECORD);
const PASS = "long enough passphrase";
const go = { id: "go", checked: true };

/** A device: its own settings, the shared graph. */
function newSession(roam = fakeRoam()) {
  store = new SettingsStore(roam.api, SCHEMA, "t");
  dialogs = new ScriptedDialogs();
  settled = 0;
  const keyring = new Keyring(g, store, keyBlocks, () => STRINGS.en.keyNote, FAST);
  session = new Session(g, store, new Vault(), keyring, dialogs as unknown as DialogController, new Toaster("cph", new Lifecycle()), () => STRINGS.en, () => blocksWith(ENVELOPE).length > 0, async () => void settled++);
  return roam;
}

/** Encrypts one block per text on a new page and returns the uids. */
async function encrypted(...texts: string[]): Promise<string[]> {
  const uids = g.children(g.page("P", texts)).map((b) => b.uid);
  dialogs.answers = { pass: PASS, confirm: go };
  expect(await session.encrypt(uids, false)).toBe(true);
  return uids;
}
const read = async (uid: string) => session.vault.decryptAll(g.textOf(uid)!);

beforeEach(() => {
  g = new FakeGraph();
  newSession();
});

describe("setup and unlock (FR-3, FR-3a)", () => {
  it("creates a passphrase the first time, then unlocks with the stored key", async () => {
    dialogs.answers = { pass: PASS, hint: "the usual" };
    expect(await session.ensureUnlocked()).toBe(true);
    expect(dialogs.passModes).toEqual(["create"]);
    expect(store.get("hint")).toBe("the usual");
    session.lock();
    dialogs.answers = { pass: "wrong" };
    expect(await session.ensureUnlocked()).toBe(false);
    expect(session.vault.unlocked).toBe(false);
    expect(dialogs.errors.at(-1)).toBe("Wrong passphrase.");
    dialogs.answers = { pass: PASS };
    expect(await session.ensureUnlocked()).toBe(true);
    expect(dialogs.passModes).toEqual(["create", "unlock", "unlock"]);
  });
});

describe("the wrapped key is kept in the settings and in the graph (Depot #1578)", () => {
  it("setup saves the same record in both, with a note on the key page", async () => {
    dialogs.answers = { pass: PASS };
    await session.ensureUnlocked();
    const [note, record] = g.childTexts(g.pageUidByTitle(KEY_PAGE)!);
    expect(note).toBe(STRINGS.en.keyNote);
    expect(record).toMatch(KEY_RECORD);
    expect(store.get("wrappedKey")).toBe(record);
  });

  it("after a reinstall (empty settings) the graph copy opens every block and refills the settings", async () => {
    const [uid] = await encrypted("secret");
    newSession(); // reinstall or new device
    dialogs.answers = { pass: "a different passphrase" };
    expect(await session.ensureUnlocked()).toBe(false);
    dialogs.answers = { pass: PASS };
    expect(await session.ensureUnlocked()).toBe(true);
    expect(dialogs.passModes).toEqual(["adopt", "adopt"]);
    expect(await read(uid)).toBe("secret");
    expect(store.get("wrappedKey")).toBe(keyBlocks()[0].string);
  });

  it("unlocking puts a deleted graph copy back", async () => {
    await encrypted("secret");
    await g.deleteBlock(keyBlocks()[0].uid);
    session.lock();
    await session.ensureUnlocked();
    expect(keyBlocks().map((b) => b.string)).toEqual([store.get("wrappedKey")]);
  });

  it("creates no key when the graph copy cannot be written", async () => {
    g.createBlock = async () => Promise.reject(new Error("offline"));
    dialogs.answers = { pass: PASS };
    expect(await session.ensureUnlocked()).toBe(false);
    expect(dialogs.errors).toEqual(["Could not do that: offline"]);
    expect(store.get("wrappedKey")).toBe("");
    expect(session.vault.unlocked).toBe(false);
  });

  it("asks before creating a second key when encrypted blocks exist but their key is gone", async () => {
    await encrypted("secret");
    await g.deleteBlock(keyBlocks()[0].uid);
    newSession();
    dialogs.answers = { pass: PASS, confirm: { id: "cancel", checked: false } };
    expect(await session.ensureUnlocked()).toBe(false);
    expect(dialogs.passModes).toEqual([]);
    expect(keyBlocks()).toHaveLength(0);
  });

  it("does not offer setup when the graph cannot be searched", async () => {
    session = new Session(g, store, new Vault(), new Keyring(g, store, () => { throw new Error("query failed"); }, () => "", FAST), dialogs as unknown as DialogController, new Toaster("cph", new Lifecycle()), () => STRINGS.en, () => false);
    expect(await session.ensureUnlocked()).toBe(false);
    expect(dialogs.passModes).toEqual([]);
  });

  it("opens blocks of both keys when two devices set up before syncing", async () => {
    const [a] = await encrypted("from A");
    const keyA = keyBlocks()[0];
    const textA = g.textOf(a)!;
    g = new FakeGraph();
    const roamB = newSession();
    const [b] = await encrypted("from B");
    g.add(g.pageUidByTitle(KEY_PAGE)!, keyA.string); // A's page content syncs in
    const fromA = g.add(g.pageUidByTitle("P")!, textA);
    newSession(roamB);
    dialogs.answers = { pass: PASS };
    await session.ensureUnlocked();
    expect([await read(fromA), await read(b)]).toEqual(["from A", "from B"]);
    dialogs.answers = { pass: PASS, next: "new passphrase 2" };
    expect(await session.changePassphrase()).toBe(true);
    session.lock();
    dialogs.answers = { pass: "new passphrase 2" };
    await session.ensureUnlocked();
    expect([await read(fromA), await read(b)]).toEqual(["from A", "from B"]);
  });
});

describe("two keys, and the first one's graph copy is gone (Depot #1578)", () => {
  const PASS_B = "the other passphrase";
  let keyA: string;
  let keyB: string;
  let a: string;
  let b: string;

  /** The settings hold key A, whose block was deleted; the graph holds only key B. */
  beforeEach(async () => {
    [a] = await encrypted("from A");
    keyA = store.get("wrappedKey");
    const textA = g.textOf(a)!;
    const roamA = newSession();
    g = new FakeGraph();
    newSession();
    dialogs.answers = { pass: PASS_B, confirm: go };
    [b] = g.children(g.page("P", ["from B"])).map((x) => x.uid);
    await session.encrypt([b], false);
    keyB = store.get("wrappedKey");
    a = g.add(g.pageUidByTitle("P")!, textA);
    newSession(roamA);
    store.set("wrappedKey", keyA);
  });

  it("unlocking with the second key saves the first one in the graph before replacing it", async () => {
    dialogs.answers = { pass: PASS_B };
    expect(await session.ensureUnlocked()).toBe(true);
    expect(await read(b)).toBe("from B");
    expect(store.get("wrappedKey")).toBe(keyB);
    expect(keyBlocks().map((x) => x.string).sort()).toEqual([keyA, keyB].sort());
    session.lock();
    dialogs.answers = { pass: PASS };
    expect(await session.ensureUnlocked()).toBe(true);
    expect(await read(a)).toBe("from A");
  });

  it("keeps the first key in the settings when it cannot be saved in the graph", async () => {
    g.createBlock = async () => Promise.reject(new Error("offline"));
    dialogs.answers = { pass: PASS_B };
    expect(await session.ensureUnlocked()).toBe(true);
    expect(await read(b)).toBe("from B");
    expect(store.get("wrappedKey")).toBe(keyA);
  });
});

describe("change passphrase (Depot #1578)", () => {
  const change = async () => {
    dialogs.answers = { pass: PASS, next: "new passphrase 2", hint: "" };
    return session.changePassphrase();
  };

  it("is one block write: the key is re-wrapped and no encrypted block is touched", async () => {
    const uids = await encrypted("one", "two");
    const before = uids.map((uid) => g.textOf(uid));
    const [key] = keyBlocks();
    g.writes.length = 0;
    expect(await change()).toBe(true);
    expect(g.writes).toEqual([`update ${key.uid}`]);
    expect(uids.map((uid) => g.textOf(uid))).toEqual(before);
    expect(store.get("wrappedKey")).toBe(keyBlocks()[0].string);
    session.lock();
    dialogs.answers = { pass: PASS };
    expect(await session.ensureUnlocked()).toBe(false);
    dialogs.answers = { pass: "new passphrase 2" };
    expect(await session.ensureUnlocked()).toBe(true);
    expect(await Promise.all(uids.map(read))).toEqual(["one", "two"]);
  });

  it("changes nothing when the current passphrase is wrong or the write fails", async () => {
    const [uid] = await encrypted("one");
    const record = store.get("wrappedKey");
    dialogs.answers = { pass: "not it", next: "new passphrase 2" };
    expect(await session.changePassphrase()).toBe(false);
    g.updateBlock = async () => Promise.reject(new Error("offline"));
    expect(await change()).toBe(false);
    expect([store.get("wrappedKey"), keyBlocks()[0].string]).toEqual([record, record]);
    expect(await read(uid)).toBe("one"); // still unlocked with the same key
  });

  it("recovers when it was interrupted between the graph write and the settings write", async () => {
    const [uid] = await encrypted("one");
    const outdated = store.get("wrappedKey");
    await change();
    newSession(fakeRoam({ "cph-wrapped-key": outdated })); // the settings write never arrived
    dialogs.answers = { pass: "new passphrase 2" };
    expect(await session.ensureUnlocked()).toBe(true);
    expect(await read(uid)).toBe("one");
    expect(parseKeyRecord(store.get("wrappedKey"))!.revision).toBe(2);
  });

  it("an outdated copy never overwrites the newer one", async () => {
    const [uid] = await encrypted("one");
    const outdated = store.get("wrappedKey");
    await change();
    const newest = keyBlocks()[0].string;
    newSession(fakeRoam({ "cph-wrapped-key": outdated }));
    dialogs.answers = { pass: PASS };
    expect(await session.ensureUnlocked()).toBe(true); // opens, with a notice
    expect(await read(uid)).toBe("one");
    expect(keyBlocks()[0].string).toBe(newest);
    dialogs.answers = { pass: PASS, next: "third passphrase" };
    expect(await session.changePassphrase()).toBe(false);
    expect(keyBlocks()[0].string).toBe(newest);
  });
});

describe("encrypting existing text (FR-7a)", () => {
  it("warns first; cancel writes nothing", async () => {
    const uid = g.children(g.page("P", ["diary"]))[0].uid;
    dialogs.answers = { pass: PASS, confirm: { id: "cancel", checked: false } };
    expect(await session.encrypt([uid], false)).toBe(false);
    expect(g.textOf(uid)).toBe("diary");
  });

  it("'write a new encrypted block instead' creates a block after it and leaves the original", async () => {
    const p = g.page("P", ["diary", "next"]);
    dialogs.answers = { pass: PASS, confirm: { id: "new", checked: false }, editor: "fresh secret" };
    expect(await session.encrypt([g.children(p)[0].uid], false)).toBe(true);
    expect(g.childTexts(p)[0]).toBe("diary");
    expect(g.childTexts(p)[1]).toMatch(ENVELOPE);
    expect(g.childTexts(p)[2]).toBe("next");
  });

  it("'don't show again' skips the warning next time", async () => {
    const [a, b] = g.children(g.page("P", ["a", "b"])).map((x) => x.uid);
    dialogs.answers = { pass: PASS, confirm: go };
    await session.encrypt([a], false);
    dialogs.answers = { confirm: null };
    expect(await session.encrypt([b], false)).toBe(true);
    expect(g.textOf(b)).toMatch(ENVELOPE);
  });

  it("leaves the block editor before encrypting several selected blocks (Depot #1578)", async () => {
    const uids = await encrypted("a", "b", "c");
    expect(settled).toBe(1);
    expect(uids.every((uid) => ENVELOPE.test(g.textOf(uid)!))).toBe(true);
  });
});

describe("edit and decrypt", () => {
  it("edits through the dialog and decrypts permanently only after confirming", async () => {
    const [uid] = await encrypted("old");
    dialogs.answers = { editor: "updated" };
    expect(await session.edit(uid)).toBe(true);
    expect(await read(uid)).toBe("updated");
    dialogs.answers = { confirm: { id: "cancel", checked: false } };
    expect(await session.decrypt(uid)).toBe(false);
    dialogs.answers = { confirm: go };
    expect(await session.decrypt(uid)).toBe(true);
    expect(g.textOf(uid)).toBe("updated");
  });

  it("edits the clicked envelope, not the first one (Depot #1578)", async () => {
    const [uid] = await encrypted("x");
    const [a, b] = [await session.vault.encrypt("one"), await session.vault.encrypt("two")];
    g.set(uid, { string: `${a} and ${b}` });
    dialogs.answers = { editor: "TWO" };
    expect(await session.edit(uid, b)).toBe(true);
    expect(g.textOf(uid)).toContain(a);
    expect(await read(uid)).toBe("one and TWO");
  });
});

// Roam Depot PR #1578, second review.
describe("saving while the vault locks, and mixed blocks (#1578)", () => {
  it("a save that hits a locked vault reports it and works after unlocking again", async () => {
    const [uid] = await encrypted("old text");
    dialogs.answers = { pass: PASS, editor: "new text" };
    let first = true;
    dialogs.beforeSave = () => {
      if (first) session.lock();
      first = false;
    };
    expect(await session.edit(uid)).toBe(true);
    expect(dialogs.saves).toEqual([expect.stringContaining("Locked"), null]);
    expect(await read(uid)).toBe("new text");
  });

  it("a new block survives a failed write as well", async () => {
    await encrypted("setup");
    const page = g.page("Q");
    const create = g.createBlock.bind(g);
    g.createBlock = async () => {
      g.createBlock = create;
      throw new Error("offline");
    };
    dialogs.answers = { pass: PASS, editor: "brand-new" };
    expect(await session.createNew(page, "last")).toBe(true);
    expect(dialogs.saves).toEqual(["Could not do that: offline", null]);
    expect(await read(g.children(page)[0].uid)).toBe("brand-new");
  });

  it("a wrong passphrase in the locked editor is an error message", async () => {
    await encrypted("x");
    session.lock();
    expect(await session.unlockDraft("nope")).toBe("Wrong passphrase.");
    expect(await session.unlockDraft(PASS)).toBeNull();
  });

  it("warns when a block could not be fully encrypted", async () => {
    const [uid] = await encrypted("child");
    const foreign = g.textOf(uid)!.replace(/cipher:v2:.{16}/, "cipher:v2:AAAAAAAAAAAAAAAA");
    const parent = g.children(g.page("Q", ["parent", [`readable ${foreign}`]]))[0].uid;
    expect(await session.encrypt([parent], true)).toBe(true);
    const toasts = document.body.textContent ?? "";
    expect(toasts).toContain("1 block still has readable text");
  });

  it("a passphrase change replaces only the key record of a block with other text", async () => {
    await encrypted("secret");
    const [copy] = keyBlocks();
    const page = g.page("My notes", ["x"]);
    const mine = g.children(page)[0].uid;
    g.set(mine, { string: `Backup: ${copy.string} — also call the bank, ${copy.string}` });
    dialogs.answers = { pass: PASS, next: "another long passphrase" };
    expect(await session.changePassphrase()).toBe(true);
    const record = store.get("wrappedKey");
    expect(record).not.toBe(copy.string);
    expect(g.textOf(mine)).toBe(`Backup: ${record} — also call the bank, ${record}`);
    expect(g.textOf(copy.uid)).toBe(record);
  });
});
