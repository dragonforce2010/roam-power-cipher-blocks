// Real-Roam E2E for Cipher Blocks (run: scripts/e2e/run.sh cipher-blocks). TEST graph only.
// The passphrase below is a throwaway test value for the TEST graph, not a real credential.
const SLUG = "cipher-blocks";
const PREFIX = "cph";
const API = "roamCipherBlocks";
const PASSPHRASE = "lab e2e passphrase 2026";

const NEXT_PASSPHRASE = "lab e2e second passphrase";
const KEY_PAGE = "Cipher Blocks Key";
const DEMO_PAGE = "Cipher Blocks Demo";

export async function run({ page, c, H, mediaDir }) {
  await H.openGraph(page);
  const key = () => page.evaluate((title) => (window.roamAlphaAPI.pull("[{:block/children [:block/uid :block/string]}]", [":node/title", title])?.[":block/children"] ?? []).map((b) => ({ uid: b[":block/uid"], string: b[":block/string"] })), KEY_PAGE);
  const records = async () => (await key()).filter((b) => b.string.startsWith("`cipher-key:v1:"));
  /** Fills the open passphrase dialog in order (React inputs) and submits it. */
  const submitPassphrases = async (values) => {
    await H.waitFor(page, (n) => document.querySelectorAll(".cph-dialog input[type=password]").length === n, values.length, 8000);
    await page.evaluate((values) => {
      document.querySelectorAll(".cph-dialog input[type=password]").forEach((el, i) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, values[i]);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }, values);
    await H.clickStable(page, ".cph-dialog .bp3-dialog-footer .bp3-intent-primary", "submit passphrase");
  };
  const dialogTitle = () => page.evaluate(() => document.querySelector(".cph-dialog .bp3-dialog-header")?.textContent ?? "");

  // Start without a key and without encrypted blocks: this script owns both pages in the TEST graph.
  await H.uninstall(page, SLUG);
  await page.evaluate(async (titles) => {
    const api = window.roamAlphaAPI;
    for (const title of titles) {
      const blocks = api.pull("[{:block/children [:block/uid]}]", [":node/title", title])?.[":block/children"] ?? [];
      for (const b of blocks) await api.data.block.delete({ block: { uid: b[":block/uid"] } });
    }
  }, [KEY_PAGE, DEMO_PAGE]);
  await H.lifecycleChecks(page, c, { slug: SLUG, prefix: PREFIX, apiName: API, expectedRoots: 2 });

  // First use: set the passphrase through the real dialog.
  await page.click(".cph-topbar .bp3-button", { label: "open lock dialog" });
  await submitPassphrases([PASSPHRASE, PASSPHRASE]);
  const unlocked = await H.waitFor(page, (api) => window[api].unlocked(), API, 15000);
  c.check("passphrase dialog (create) unlocks the session", unlocked);
  await page.waitForTimeout(800);
  const firstKey = await key();
  c.check("setup keeps the wrapped key on a page in the graph, under a note (Depot #1578)", firstKey.length === 2 && /Cipher Blocks/.test(firstKey[0].string) && /^`cipher-key:v1:[^`]+`$/.test(firstKey[1].string), firstKey);

  const before = await page.evaluate(() => window.roamAlphaAPI.q("[:find (count ?p) . :where [?p :node/title]]"));
  const demo = await H.demoPage(page, {
    title: DEMO_PAGE,
    plugin: "Cipher Blocks",
    demo: "per-block end-to-end encryption",
    blocks: ["Therapy notes: talked about work stress with [[Dr. Rivera]] #health", ["Next session: Thursday"], "Quote of the secret: ((SECRET))", "Public block stays readable"],
  });
  const u = demo.uids;
  const secret = u["Therapy notes: talked about work stress with [[Dr. Rivera]] #health"];
  await page.evaluate(([ref, s]) => window.roamAlphaAPI.data.block.update({ block: { uid: ref, string: `Quote of the secret: ((${s}))` } }), [u["Quote of the secret: ((SECRET))"], secret]);
  await page.evaluate((uid) => window.roamAlphaAPI.ui.mainWindow.openPage({ page: { uid } }), demo.uid);
  await H.waitFor(page, (t) => document.querySelector(".roam-article .rm-title-display")?.textContent === t, "Cipher Blocks Demo", 8000);
  const pagesBefore = await page.evaluate(() => window.roamAlphaAPI.q("[:find (count ?p) . :where [?p :node/title]]"));

  const result = await page.evaluate(([api, uid]) => window[api].encrypt(uid, true), [API, secret]);
  c.check("encrypts the block and its child", result.encrypted === 2, result);
  await page.waitForTimeout(1500);
  const stored = await page.evaluate((uid) => window.roamAlphaAPI.pull("[:block/string {:block/children [:block/string]}]", [":block/uid", uid]), secret);
  const raw = JSON.stringify(stored);
  c.check("the graph stores only envelopes, no plaintext (AC-1)", /^`cipher:v2:[^`]+`$/.test(stored[":block/string"]) && !/Therapy|Rivera|health|Thursday/.test(raw), raw.slice(0, 160));
  const pagesAfter = await page.evaluate(() => window.roamAlphaAPI.q("[:find (count ?p) . :where [?p :node/title]]"));
  c.check("encrypting creates no pages (AC-6)", pagesAfter === pagesBefore, { before: pagesBefore, after: pagesAfter, graphBefore: before });

  await H.waitFor(page, () => document.querySelectorAll(".cph-pill--open").length >= 2, undefined, 8000);
  const shown = await page.evaluate(() => [...document.querySelectorAll(".roam-article .cph-pill--open .cph-plain")].map((e) => e.textContent));
  c.check("unlocked: the page shows the decrypted text in place", shown.some((t) => t.includes("Therapy notes")) && shown.some((t) => t.includes("Next session")), shown);
  const inRef = await page.evaluate(() => [...document.querySelectorAll(".roam-article .rm-block-ref .cph-plain")].map((e) => e.textContent));
  c.check("a ((ref)) to the encrypted block shows it decrypted too (AC-10)", inRef.some((t) => t.includes("Therapy notes")), inRef);
  if (mediaDir) await page.screenshot({ path: `${mediaDir}/e2e-unlocked.png` });

  await page.evaluate((api) => window[api].lock(), API);
  await page.waitForTimeout(800);
  const lockedText = await page.evaluate(() => document.querySelector(".roam-article")?.innerText ?? "");
  c.check("locking removes every decrypted word from the page (AC-5)", !/Therapy notes|Next session/.test(lockedText) && /Encrypted|已加密/.test(lockedText), lockedText.slice(0, 200));
  if (mediaDir) await page.screenshot({ path: `${mediaDir}/e2e-locked.png` });

  const wrong = await page.evaluate((api) => window[api].unlock("not the passphrase"), API);
  c.check("a wrong passphrase is rejected (AC-2)", wrong === "wrong-passphrase", wrong);

  await H.setEnabled(page, SLUG, false);
  await page.waitForTimeout(1500);
  const disabled = await page.evaluate((uid) => ({ str: window.roamAlphaAPI.pull("[:block/string]", [":block/uid", uid])[":block/string"], pills: document.querySelectorAll(".cph-pill").length, code: [...document.querySelectorAll(".roam-article code")].some((c) => c.textContent.startsWith("cipher:v2:")) }), secret);
  c.check("disabled: data stays encrypted and Roam shows the raw envelope (AC-3)", disabled.str.startsWith("`cipher:v2:") && disabled.pills === 0 && disabled.code, disabled);
  await H.setEnabled(page, SLUG, true);
  await H.waitFor(page, (api) => !!window[api], API, 20000);
  const ok = await page.evaluate(([api, pass]) => window[api].unlock(pass), [API, PASSPHRASE]);
  await H.waitFor(page, () => [...document.querySelectorAll(".roam-article .cph-plain")].some((e) => e.textContent.includes("Therapy notes")), undefined, 8000);
  const reread = await page.evaluate(() => [...document.querySelectorAll(".roam-article .cph-plain")].map((e) => e.textContent));
  c.check("re-enabled + passphrase: the same blocks decrypt again", ok === "ok" && reread.some((t) => t.includes("Therapy notes")), { ok, reread });
  await page.evaluate((api) => window[api].lock(), API);


  // Edit must hit the clicked pill, also on a block with a custom uid (Depot #1578).
  await page.evaluate(([api, pass]) => window[api].unlock(pass), [API, PASSPHRASE]);
  const custom = `cph-e2e-two-envelopes-${Date.now()}`;
  await page.evaluate(async ([api, parent, uid]) => {
    const roam = window.roamAlphaAPI;
    const make = async (text) => {
      const u = roam.util.generateUID();
      await roam.data.block.create({ location: { "parent-uid": parent, order: "last" }, block: { uid: u, string: text } });
      await window[api].encrypt(u);
      await new Promise((r) => setTimeout(r, 300));
      const envelope = roam.pull("[:block/string]", [":block/uid", u])[":block/string"];
      await roam.data.block.delete({ block: { uid: u } });
      return envelope;
    };
    const [a, b] = [await make("door code 1111"), await make("alarm code 2222")];
    await roam.data.block.create({ location: { "parent-uid": parent, order: "last" }, block: { uid, string: `Home: ${a} and ${b}` } });
  }, [API, demo.uid, custom]);
  await H.waitFor(page, (uid) => document.querySelectorAll(`[id$="${uid}"] .cph-pill--open`).length === 2, custom, 8000);
  const stringOf = (uid) => page.evaluate((uid) => window.roamAlphaAPI.pull("[:block/string]", [":block/uid", uid])?.[":block/string"] ?? "", uid);
  const twoBefore = await stringOf(custom);
  await page.evaluate((uid) => document.querySelectorAll(`[id$="${uid}"] .cph-pill--open`)[1].querySelector(".cph-pill-action").click(), custom);
  await H.waitFor(page, () => !!document.querySelector(".cph-dialog textarea"), undefined, 8000);
  const editing = await page.evaluate(() => document.querySelector(".cph-dialog textarea")?.value);
  await page.evaluate(() => {
    const el = document.querySelector(".cph-dialog textarea");
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(el, "alarm code 3333");
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await H.clickStable(page, ".cph-dialog .bp3-dialog-footer .bp3-intent-primary", "save edit");
  await H.waitFor(page, (uid) => [...document.querySelectorAll(`[id$="${uid}"] .cph-plain`)].some((e) => e.textContent.includes("3333")), custom, 8000);
  const twoAfter = await stringOf(custom);
  const texts = await page.evaluate((uid) => [...document.querySelectorAll(`[id$="${uid}"] .cph-plain`)].map((e) => e.textContent), custom);
  c.check("Edit on the second pill of a custom-uid block changes only that text (Depot #1578)", editing === "alarm code 2222" && texts.join("|") === "door code 1111|alarm code 3333" && twoBefore.split("` and `")[0] === twoAfter.split("` and `")[0], { editing, texts });

  // Locking with the editor open hides the text and keeps the draft (Depot #1578, second review).
  const setField = (selector, value) => page.evaluate(([selector, value]) => {
    const el = document.querySelector(selector);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }, [selector, value]);
  await page.evaluate((uid) => document.querySelectorAll(`[id$="${uid}"] .cph-pill--open`)[0].querySelector(".cph-pill-action").click(), custom);
  await H.waitFor(page, () => !!document.querySelector(".cph-dialog textarea"), undefined, 8000);
  await setField(".cph-dialog textarea", "door code 4444, side entrance");
  await page.evaluate((api) => window[api].lock(), API);
  await page.waitForTimeout(600);
  const hidden = await page.evaluate(() => ({ dialog: document.querySelector(".cph-dialog")?.textContent ?? "", html: document.body.innerHTML.includes("side entrance"), fields: [...document.querySelectorAll("textarea")].some((e) => e.value.includes("side entrance")) }));
  c.check("locking hides the open editor's text and says the draft is kept (Depot #1578)", /draft is kept|草稿保留/.test(hidden.dialog) && !hidden.html && !hidden.fields, hidden);
  if (mediaDir) await H.lightAndDark(page, `${mediaDir}/e2e-editor-locked`);
  await setField(".cph-dialog input[type=password]", PASSPHRASE);
  await H.clickStable(page, ".cph-dialog .bp3-dialog-footer .bp3-intent-primary", "unlock in the editor");
  await H.waitFor(page, () => !!document.querySelector(".cph-dialog textarea"), undefined, 15000);
  const draft = await page.evaluate(() => document.querySelector(".cph-dialog textarea")?.value);
  if (mediaDir) await H.lightAndDark(page, `${mediaDir}/e2e-editor`);
  await H.clickStable(page, ".cph-dialog .bp3-dialog-footer .bp3-intent-primary", "save the draft");
  await H.waitFor(page, (uid) => [...document.querySelectorAll(`[id$="${uid}"] .cph-plain`)].some((e) => e.textContent.includes("4444")), custom, 8000);
  const resumed = await page.evaluate((uid) => [...document.querySelectorAll(`[id$="${uid}"] .cph-plain`)].map((e) => e.textContent).join("|"), custom);
  c.check("unlocking brings the draft back and it can be saved (Depot #1578)", draft === "door code 4444, side entrance" && resumed === "door code 4444, side entrance|alarm code 3333", { draft, resumed });

  // Readable text next to an envelope is encrypted too when the parent is encrypted (Depot #1578).
  const mixed = await page.evaluate(async ([api, parent, source]) => {
    const roam = window.roamAlphaAPI;
    const envelope = /`cipher:v2:[^`]+`/.exec(roam.pull("[:block/string]", [":block/uid", source])[":block/string"])[0];
    const [top, child] = [roam.util.generateUID(), roam.util.generateUID()];
    await roam.data.block.create({ location: { "parent-uid": parent, order: "last" }, block: { uid: top, string: "Holiday plans" } });
    await roam.data.block.create({ location: { "parent-uid": top, order: 0 }, block: { uid: child, string: `Readable remark ${envelope} at the end` } });
    const result = await window[api].encrypt(top, true);
    await new Promise((r) => setTimeout(r, 800));
    return { result, text: roam.pull("[:block/string]", [":block/uid", child])[":block/string"], child };
  }, [API, demo.uid, custom]);
  await H.waitFor(page, (uid) => !!document.querySelector(`[id$="${uid}"] .cph-plain`), mixed.child, 8000);
  const mixedShown = await page.evaluate((uid) => document.querySelector(`[id$="${uid}"] .cph-plain`)?.textContent ?? "", mixed.child);
  c.check("Encrypt block and children leaves no readable text next to an envelope (Depot #1578)", mixed.result.encrypted === 2 && mixed.result.left === 0 && /^`cipher:v2:[^`]+`$/.test(mixed.text) && mixedShown === "Readable remark door code 4444, side entrance at the end", { ...mixed, mixedShown });

  // "Encrypt selected blocks" through Roam's own multi-select menu: Roam clears the selection
  // before the callback runs, so only a click on the real entry proves it works (Depot #1578).
  await page.evaluate(([api, pass]) => window[api].unlock(pass), [API, PASSPHRASE]);
  const picked = await page.evaluate(async (parent) => {
    const roam = window.roamAlphaAPI;
    const uids = [];
    for (const string of ["Selected secret one", "Selected secret two"]) {
      const uid = roam.util.generateUID();
      await roam.data.block.create({ location: { "parent-uid": parent, order: "last" }, block: { uid, string } });
      uids.push(uid);
    }
    return uids;
  }, demo.uid);
  await H.waitFor(page, (uid) => !!document.querySelector(`[id$="${uid}"]`), picked[1], 8000);
  await page.evaluate((uid) => document.querySelector(`[id$="${uid}"]`).scrollIntoView({ block: "center" }), picked[1]);
  await page.waitForTimeout(500);
  const [first, last] = await page.evaluate((uids) => uids.map((uid) => {
    const row = document.querySelector(`[id$="${uid}"]`).closest(".rm-block-main");
    const r = row.getBoundingClientRect();
    const b = row.querySelector(".rm-bullet").getBoundingClientRect();
    return { x: r.left + 60, y: r.top + r.height / 2, bx: b.left + b.width / 2, by: b.top + b.height / 2 };
  }), picked);
  await page.mouse.move(last.x, last.y);
  await page.mouse.down();
  await page.mouse.move(last.x, (first.y + last.y) / 2, { steps: 8 });
  await page.mouse.move(first.x, first.y, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  const selected = await page.evaluate(() => window.roamAlphaAPI.ui.multiselect.getSelected().map((s) => s["block-uid"]));
  await page.mouse.click(first.bx, first.by, { button: "right" });
  await H.waitFor(page, () => [...document.querySelectorAll(".bp3-menu li .bp3-menu-item")].some((e) => /^(Plugins|Extensions)/.test(e.textContent)), undefined, 5000);
  await page.waitForTimeout(300);
  const item = (label) => page.evaluate((label) => {
    const e = [...document.querySelectorAll(".bp3-menu li .bp3-menu-item")].find((x) => x.textContent.startsWith(label));
    if (!e) return null;
    const r = e.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, label);
  const plugins = (await item("Plugins")) ?? (await item("Extensions"));
  await page.mouse.move(plugins.x, plugins.y, { steps: 4 });
  await page.waitForTimeout(600);
  const entry = await item("Cipher Blocks: Encrypt selected blocks");
  c.check("Encrypt selected blocks is in the multi-select menu", !!entry);
  await page.mouse.move(entry.x, plugins.y, { steps: 6 });
  await page.mouse.move(entry.x, entry.y, { steps: 6 });
  await page.mouse.click(entry.x, entry.y);
  await H.waitFor(page, () => !!document.querySelector(".cph-dialog"), undefined, 8000);
  const warned = await dialogTitle();
  const untouched = await stringOf(picked[0]);
  await page.waitForTimeout(400);
  if (mediaDir) await H.lightAndDark(page, `${mediaDir}/e2e-encrypt-selected`);
  await H.clickStable(page, ".cph-dialog .bp3-dialog-footer .bp3-intent-primary", "encrypt anyway");
  await page.waitForTimeout(2500);
  const pickedAfter = [await stringOf(picked[0]), await stringOf(picked[1])];
  c.check("the real menu entry warns first, then encrypts every selected block (Depot #1578)", selected.length === 2 && /2/.test(warned) && untouched === "Selected secret one" && pickedAfter.every((t) => t.startsWith("`cipher:v2:")), { selected: selected.length, warned, untouched, pickedAfter: pickedAfter.map((t) => t.slice(0, 20)) });

  // Change the passphrase from the settings tab: only the key block may change.
  const cipherText = () => page.evaluate(() => JSON.stringify(window.roamAlphaAPI.q('[:find ?u ?s ?t :where [?b :block/string ?s] [(clojure.string/includes? ?s "cipher:v2:")] [?b :block/uid ?u] [?b :edit/time ?t]]').sort()));
  const [envelopesBefore, [recordBefore]] = [await cipherText(), await records()];
  await page.evaluate((id) => window.roamAlphaAPI.depot.openSettings({ id }), H.devId(SLUG));
  await H.waitFor(page, () => [...document.querySelectorAll(".rm-modal-dialog--settings button")].some((b) => /Change passphrase|更换口令/.test(b.textContent)), undefined, 10000);
  await page.evaluate(() => [...document.querySelectorAll(".rm-modal-dialog--settings button")].find((b) => /Change passphrase|更换口令/.test(b.textContent)).click());
  await H.waitFor(page, () => document.querySelectorAll(".cph-dialog input[type=password]").length === 3, undefined, 8000);
  await page.waitForTimeout(500);
  if (mediaDir) await H.lightAndDark(page, `${mediaDir}/e2e-change-passphrase`);
  const backup = await page.evaluate(async ([parent, record]) => {
    const uid = window.roamAlphaAPI.util.generateUID();
    await window.roamAlphaAPI.data.block.create({ location: { "parent-uid": parent, order: "last" }, block: { uid, string: `My backup ${record} and my own notes` } });
    return uid;
  }, [demo.uid, recordBefore.string]);
  await submitPassphrases([PASSPHRASE, NEXT_PASSPHRASE, NEXT_PASSPHRASE]);
  const closed = await H.waitFor(page, () => !document.querySelector(".cph-dialog"), undefined, 15000);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(800);
  const recordsAfter = await records();
  c.check("changing the passphrase rewrites the key block and no encrypted block (Depot #1578)", closed && recordsAfter.length === 1 && recordsAfter[0].uid === recordBefore.uid && recordsAfter[0].string !== recordBefore.string && (await cipherText()) === envelopesBefore, { closed, records: recordsAfter.length });

  const backupAfter = await stringOf(backup);
  c.check("changing the passphrase keeps the notes next to a copy of the key (Depot #1578)", backupAfter === `My backup ${recordsAfter[0]?.string} and my own notes`, backupAfter);
  await page.evaluate((uid) => window.roamAlphaAPI.data.block.delete({ block: { uid } }), backup);

  // Reinstall: Roam wipes the extension settings, so only the graph copy can open the blocks.
  await H.uninstall(page, SLUG);
  await page.waitForTimeout(1500);
  c.check("reinstalls", await H.install(page, SLUG, API));
  await page.waitForTimeout(1500);
  await page.click(".cph-topbar .bp3-button", { label: "open lock dialog after reinstall" });
  await H.waitFor(page, () => document.querySelectorAll(".cph-dialog input[type=password]").length === 1, undefined, 8000);
  await page.waitForTimeout(500);
  const title = await dialogTitle();
  if (mediaDir) await H.lightAndDark(page, `${mediaDir}/e2e-reinstalled`);
  await submitPassphrases([PASSPHRASE]);
  await H.waitFor(page, () => !!document.querySelector(".cph-error"), undefined, 8000);
  const oldRejected = await page.evaluate((api) => !window[api].unlocked() && !!document.querySelector(".cph-error"), API);
  await submitPassphrases([NEXT_PASSPHRASE]);
  await H.waitFor(page, (api) => window[api].unlocked(), API, 15000);
  await H.waitFor(page, () => document.querySelectorAll(".roam-article .cph-pill--open").length >= 4, undefined, 8000);
  const afterReinstall = await page.evaluate(() => [...document.querySelectorAll(".roam-article .cph-plain")].map((e) => e.textContent).join("|"));
  c.check("after a reinstall the settings are empty and the graph copy opens every block (Depot #1578)", /already has encrypted blocks|已经有加密块/.test(title) && /Therapy notes/.test(afterReinstall) && /door code 4444/.test(afterReinstall) && /alarm code 3333/.test(afterReinstall), { title, afterReinstall });
  c.check("the old passphrase no longer opens the blocks", oldRejected);

  await page.evaluate((title) => window.roamAlphaAPI.ui.mainWindow.openPage({ page: { title } }), KEY_PAGE);
  await H.waitFor(page, (t) => document.querySelector(".roam-article .rm-title-display")?.textContent === t, KEY_PAGE, 8000);
  await page.waitForTimeout(800);
  if (mediaDir) await H.lightAndDark(page, `${mediaDir}/e2e-key-page`);
  await page.evaluate((title) => window.roamAlphaAPI.ui.mainWindow.openPage({ page: { title } }), DEMO_PAGE);
  await page.evaluate((api) => window[api].lock(), API);

  // Settings wiped and key page emptied: offer no silent second key.
  await page.waitForTimeout(800);
  const [lost] = await records();
  const keyPage = await page.evaluate((title) => window.roamAlphaAPI.pull("[:block/uid]", [":node/title", title])[":block/uid"], KEY_PAGE);
  await H.uninstall(page, SLUG);
  await page.evaluate((uid) => window.roamAlphaAPI.data.block.delete({ block: { uid } }), lost.uid);
  await H.install(page, SLUG, API);
  await page.waitForTimeout(1500);
  await page.click(".cph-topbar .bp3-button", { label: "open lock dialog without a key" });
  await H.waitFor(page, () => !!document.querySelector(".cph-dialog"), undefined, 8000);
  await page.waitForTimeout(500);
  const missing = await dialogTitle();
  if (mediaDir) await H.lightAndDark(page, `${mediaDir}/e2e-key-missing`);
  await H.clickStable(page, ".cph-dialog .bp3-dialog-footer .bp3-button:not(.bp3-intent-danger)", "cancel");
  await page.waitForTimeout(500);
  c.check("a missing key is reported, and Cancel creates no new one (Depot #1578)", /missing|找不到/.test(missing) && (await records()).length === 0, missing);

  // Two keys: a new key B lives only in the settings, the first key only in the graph. Unlocking
  // with the first one used to replace B in the settings and erase its last copy.
  await page.click(".cph-topbar .bp3-button", { label: "open lock dialog to create another key" });
  await H.waitFor(page, () => !!document.querySelector(".cph-dialog"), undefined, 8000);
  await page.waitForTimeout(500);
  await H.clickStable(page, ".cph-dialog .bp3-dialog-footer .bp3-intent-danger", "create a new key");
  await submitPassphrases([PASSPHRASE, PASSPHRASE]);
  await H.waitFor(page, (api) => window[api].unlocked(), API, 15000);
  await page.waitForTimeout(800);
  const [keyB] = await records();
  await page.evaluate((api) => window[api].lock(), API);
  await page.evaluate((uid) => window.roamAlphaAPI.data.block.delete({ block: { uid } }), keyB.uid);
  await page.evaluate(([parent, string]) => window.roamAlphaAPI.data.block.create({ location: { "parent-uid": parent, order: "last" }, block: { string } }), [keyPage, lost.string]);
  await page.waitForTimeout(800);
  const withFirst = await page.evaluate(([api, pass]) => window[api].unlock(pass), [API, NEXT_PASSPHRASE]);
  await page.waitForTimeout(800);
  const both = (await records()).map((r) => r.string);
  await page.evaluate((api) => window[api].lock(), API);
  const withB = await page.evaluate(([api, pass]) => window[api].unlock(pass), [API, PASSPHRASE]);
  await page.evaluate((api) => window[api].lock(), API);
  c.check("unlocking with one key saves the other one in the graph before replacing it (Depot #1578)", withFirst === "ok" && withB === "ok" && both.length === 2 && both.includes(lost.string) && both.includes(keyB.string), { withFirst, withB, copies: both.length });
  for (const r of await records()) if (r.string === keyB.string) await page.evaluate((uid) => window.roamAlphaAPI.data.block.delete({ block: { uid } }), r.uid);

  await H.teardownChecks(page, c, { slug: SLUG, prefix: PREFIX, apiName: API, expectedRoots: 2 });
}
