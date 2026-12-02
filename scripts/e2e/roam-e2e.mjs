// Real-Roam E2E for Cipher Blocks (run: scripts/e2e/run.sh cipher-blocks). TEST graph only.
// The passphrase below is a throwaway test value for the TEST graph, not a real credential.
const SLUG = "cipher-blocks";
const PREFIX = "cph";
const API = "roamCipherBlocks";
const PASSPHRASE = "lab e2e passphrase 2026";

export async function run({ page, c, H, mediaDir }) {
  await H.openGraph(page);
  await H.lifecycleChecks(page, c, { slug: SLUG, prefix: PREFIX, apiName: API, expectedRoots: 2 });

  // First use: set (or adopt) the passphrase through the real dialog.
  await page.click(".cph-topbar .bp3-button", { label: "open lock dialog" });
  await H.waitFor(page, () => !!document.querySelector(".cph-dialog input[type=password]"), undefined, 8000);
  const fields = await page.evaluate(() => document.querySelectorAll(".cph-dialog input[type=password]").length);
  const inputs = await page.evaluate(() => [...document.querySelectorAll(".cph-dialog input[type=password]")].map((_, i) => i));
  for (const i of inputs) await page.fill(`.cph-dialog .cph-field:nth-of-type(${i + 1}) input`, PASSPHRASE).catch(async () => {
    await page.evaluate(([i, v]) => {
      const el = document.querySelectorAll(".cph-dialog input[type=password]")[i];
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, v);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }, [i, PASSPHRASE]);
  });
  await H.clickStable(page, ".cph-dialog .bp3-dialog-footer .bp3-intent-primary", "save passphrase");
  const unlocked = await H.waitFor(page, (api) => window[api].unlocked(), API, 15000);
  c.check(`passphrase dialog (${fields === 1 ? "unlock/adopt" : "create"}) unlocks the session`, unlocked);

  const before = await page.evaluate(() => window.roamAlphaAPI.q("[:find (count ?p) . :where [?p :node/title]]"));
  const demo = await H.demoPage(page, {
    title: "Cipher Blocks Demo",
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
  c.check("the graph stores only envelopes, no plaintext (AC-1)", /^`cipher:v1:[^`]+`$/.test(stored[":block/string"]) && !/Therapy|Rivera|health|Thursday/.test(raw), raw.slice(0, 160));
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
  const disabled = await page.evaluate((uid) => ({ str: window.roamAlphaAPI.pull("[:block/string]", [":block/uid", uid])[":block/string"], pills: document.querySelectorAll(".cph-pill").length, code: [...document.querySelectorAll(".roam-article code")].some((c) => c.textContent.startsWith("cipher:v1:")) }), secret);
  c.check("disabled: data stays encrypted and Roam shows the raw envelope (AC-3)", disabled.str.startsWith("`cipher:v1:") && disabled.pills === 0 && disabled.code, disabled);
  await H.setEnabled(page, SLUG, true);
  await H.waitFor(page, (api) => !!window[api], API, 20000);
  const ok = await page.evaluate(([api, pass]) => window[api].unlock(pass), [API, PASSPHRASE]);
  await H.waitFor(page, () => [...document.querySelectorAll(".roam-article .cph-plain")].some((e) => e.textContent.includes("Therapy notes")), undefined, 8000);
  const reread = await page.evaluate(() => [...document.querySelectorAll(".roam-article .cph-plain")].map((e) => e.textContent));
  c.check("re-enabled + passphrase: the same blocks decrypt again", ok === "ok" && reread.some((t) => t.includes("Therapy notes")), { ok, reread });
  await page.evaluate((api) => window[api].lock(), API);

  await H.teardownChecks(page, c, { slug: SLUG, prefix: PREFIX, apiName: API, expectedRoots: 2 });
}
