import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ownerUid, Renderer } from "../src/render";
import { Vault } from "../src/vault";
import { flush, resetDom } from "./shared/fake-roam";

let vault: Vault;
let salt: string;
let renderer: Renderer;
const events: string[] = [];

beforeEach(async () => {
  vault = new Vault(1000);
  salt = (await vault.create("pw")).salt;
  events.length = 0;
  renderer = new Renderer(
    vault,
    {
      unlock: () => events.push("unlock"),
      edit: (uid) => events.push(`edit ${uid}`),
      lock: () => events.push("lock"),
      t: () => ({ encrypted: "Encrypted", unlock: "Unlock", edit: "Edit", lock: "Lock", integrity: "Cannot decrypt" }),
    },
    (text, el) => (el.textContent = text),
  );
});
afterEach(() => resetDom());

async function block(uid: string, plain: string) {
  const envelope = (await vault.encrypt(plain, salt)).slice(1, -1);
  document.body.insertAdjacentHTML("beforeend", `<div class="rm-block__input" id="block-input-main-window-${uid}"><span class="rm-block-text">Note: <code>${envelope}</code></span></div>`);
  return envelope;
}

describe("rendering envelopes", () => {
  it("shows the decrypted text when unlocked, with edit/lock actions for the owning block", async () => {
    await block("abcdefghi", "my secret");
    expect(renderer.scan()).toBe(1);
    await flush();
    const pill = document.querySelector(".cph-pill")!;
    expect(pill.querySelector(".cph-plain")!.textContent).toBe("my secret");
    expect(document.querySelector("code")!.classList.contains("cph-hidden")).toBe(true);
    (pill.querySelector(".cph-pill-action") as HTMLButtonElement).click();
    expect(events).toEqual(["edit abcdefghi"]);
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
    document.body.innerHTML = `<div id="block-input-w-ownerblk1"><span class="rm-block-ref" data-uid="refblock9"><code id="c">cipher:v1:x</code></span></div>`;
    expect(ownerUid(document.getElementById("c")!)).toBe("refblock9");
  });

  it("marks broken envelopes instead of throwing", async () => {
    document.body.innerHTML = `<div id="block-input-w-abcdefghi"><code>cipher:v1:AAAAAAAAAAAAAAAAAAAAAA:AAAAAAAAAAAAAAAA:AAAA</code></div>`;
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
    document.body.innerHTML = `<code>const x = 1</code><textarea><code>cipher:v1:x</code></textarea>`;
    expect(renderer.scan()).toBe(0);
  });
});
