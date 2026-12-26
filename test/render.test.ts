import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDataKey } from "../src/crypto";
import { ownerUid, Renderer } from "../src/render";
import { Vault } from "../src/vault";
import { flush, resetDom } from "./shared/fake-roam";

let vault: Vault;
const texts = new Map<string, string>();
let renderer: Renderer;
const events: string[] = [];

beforeEach(async () => {
  vault = new Vault();
  vault.open([(await createDataKey("pw", 1000)).dataKey]);
  texts.clear();
  events.length = 0;
  renderer = new Renderer(
    vault,
    {
      unlock: () => events.push("unlock"),
      edit: (uid, envelope) => events.push(`edit ${uid} ${envelope}`),
      lock: () => events.push("lock"),
      t: () => ({ encrypted: "Encrypted", unlock: "Unlock", edit: "Edit", lock: "Lock", integrity: "Cannot decrypt" }),
    },
    (text, el) => (el.textContent = text),
    (uid) => texts.get(uid) ?? null,
  );
});
afterEach(() => resetDom());

async function block(uid: string, plain: string, window = "main-window") {
  const envelope = (await vault.encrypt(plain)).slice(1, -1);
  texts.set(uid, `Note: \`${envelope}\``);
  document.body.insertAdjacentHTML("beforeend", `<div class="rm-block__input" id="block-input-${window}-${uid}"><span class="rm-block-text">Note: <code>${envelope}</code></span></div>`);
  return envelope;
}

describe("rendering envelopes", () => {
  it("shows the decrypted text when unlocked, with edit/lock actions for the owning block", async () => {
    const envelope = await block("abcdefghi", "my secret");
    expect(renderer.scan()).toBe(1);
    await flush();
    const pill = document.querySelector(".cph-pill")!;
    expect(pill.querySelector(".cph-plain")!.textContent).toBe("my secret");
    expect(document.querySelector("code")!.classList.contains("cph-hidden")).toBe(true);
    (pill.querySelector(".cph-pill-action") as HTMLButtonElement).click();
    expect(events).toEqual([`edit abcdefghi \`${envelope}\``]);
  });

  it("locking removes all plaintext from the DOM (AC-5)", async () => {
    await block("abcdefghi", "my secret");
    renderer.scan();
    await flush();
    vault.lock();
    renderer.repaint();
    await flush();
    expect(document.body.textContent).not.toContain("my secret");
    expect(document.querySelector(".cph-pill")!.textContent).toContain("🔒 Encrypted");
    (document.querySelector(".cph-pill-action") as HTMLButtonElement).click();
    expect(events).toEqual(["unlock"]);
  });

  it("is idempotent and re-adds pills that Roam removed when re-rendering", async () => {
    await block("abcdefghi", "x");
    renderer.scan();
    expect(renderer.scan()).toBe(0);
    document.querySelector(".cph-pill")!.remove();
    expect(renderer.scan()).toBe(1);
    expect(document.querySelectorAll(".cph-pill")).toHaveLength(1);
  });

  it("finds the owner of a ((block ref)) rendering (AC-10)", () => {
    document.body.innerHTML = `<div id="block-input-w-ownerblk1"><span class="rm-block-ref" data-uid="refblock9"><code id="c">cipher:v2:x</code></span></div>`;
    expect(ownerUid(document.getElementById("c")!, () => false)).toBe("refblock9");
  });

  it.each(["abcdefghi", "my-custom-uid", "-Ab_c-dEf", "x"])("finds the owning block for uid %s, whatever its length (Depot #1578)", async (uid) => {
    texts.set("uid", "another block"); // a shorter split that exists but does not hold the envelope
    const envelope = await block(uid, "s", "Us3r-body-outline-12-04-2026");
    renderer.scan();
    await flush();
    (document.querySelector(".cph-pill-action") as HTMLButtonElement).click();
    expect(events).toEqual([`edit ${uid} \`${envelope}\``]);
  });

  it("Edit passes the envelope of the pill that was clicked (Depot #1578)", async () => {
    const [a, b] = [await vault.encrypt("one"), await vault.encrypt("two")];
    texts.set("abcdefghi", `${a} ${b}`);
    document.body.innerHTML = `<div id="block-input-w-abcdefghi"><code>${a.slice(1, -1)}</code> <code>${b.slice(1, -1)}</code></div>`;
    renderer.scan();
    await flush();
    (document.querySelectorAll(".cph-pill")[1].querySelector(".cph-pill-action") as HTMLButtonElement).click();
    expect(events).toEqual([`edit abcdefghi ${b}`]);
  });

  it("marks broken envelopes instead of throwing", async () => {
    document.body.innerHTML = `<div id="block-input-w-abcdefghi"><code>cipher:v2:AAAAAAAAAAAAAAAA:AAAAAAAAAAAAAAAA:AAAA</code></div>`;
    renderer.scan();
    await flush();
    expect(document.querySelector(".cph-pill")!.textContent).toContain("Cannot decrypt");
  });

  it("restores Roam's rendering on unload", async () => {
    await block("abcdefghi", "x");
    renderer.scan();
    renderer.restoreAll();
    expect(document.querySelectorAll(".cph-pill, .cph-hidden, [data-cph-done]")).toHaveLength(0);
  });

  it("ignores ordinary inline code and the editor", () => {
    document.body.innerHTML = `<code>const x = 1</code><textarea><code>cipher:v2:x</code></textarea>`;
    expect(renderer.scan()).toBe(0);
  });
});
