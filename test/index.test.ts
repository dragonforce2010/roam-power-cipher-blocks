import { afterEach, beforeEach, describe, expect, it } from "vitest";
import extension from "../src/index";
import { fakeRoam, flush, resetDom, roamShell } from "./shared/fake-roam";

beforeEach(() => {
  resetDom();
  roamShell();
});
afterEach(() => extension.onunload());

describe("lifecycle (AC-7)", () => {
  it("mounts once on double load and registers the commands and menus", async () => {
    const roam = fakeRoam();
    extension.onload(roam.args);
    extension.onload(roam.args);
    await flush();
    expect(document.querySelectorAll("[data-cph-root]")).toHaveLength(2); // dialogs + top-bar lock
    expect(document.querySelectorAll(".cph-topbar-host")).toHaveLength(1);
    expect(roam.commands.has("Cipher Blocks: New encrypted block")).toBe(true);
    expect(roam.menus.blockContextMenu.size).toBe(4);
    expect(roam.menus.msContextMenu.size).toBe(1);
    expect(roam.stored.size).toBe(0);
  });

  it("shows only the menu entries that fit the block", () => {
    const roam = fakeRoam();
    extension.onload(roam.args);
    const when = (label: string, text: string, readOnly = false) =>
      (roam.menus.blockContextMenu.get(`Cipher Blocks: ${label}`) as unknown as { "display-conditional": (c: unknown) => boolean })["display-conditional"]({ "block-string": text, "block-uid": "x", "read-only?": readOnly });
    expect(when("Encrypt block", "plain")).toBe(true);
    expect(when("Encrypt block", "`cipher:v2:AAAAAAAAAAAAAAAA:AAAAAAAAAAAAAAAA:AAAA`")).toBe(false);
    expect(when("Edit encrypted block", "`cipher:v2:AAAAAAAAAAAAAAAA:AAAAAAAAAAAAAAAA:AAAA`")).toBe(true);
    expect(when("Encrypt block", "plain", true)).toBe(false);
  });

  it("restores Roam's rendering and removes everything on unload", async () => {
    const roam = fakeRoam();
    document.querySelector(".roam-article")!.innerHTML = `<div id="block-input-w-abcdefghi"><code>cipher:v2:AAAAAAAAAAAAAAAA:AAAAAAAAAAAAAAAA:AAAA</code></div>`;
    extension.onload(roam.args);
    await flush();
    expect(document.querySelectorAll(".cph-pill")).toHaveLength(1);
    extension.onunload();
    expect(document.querySelectorAll(".cph-pill, .cph-hidden, [data-cph-root], style[data-cph-style], .cph-topbar-host")).toHaveLength(0);
    expect(roam.commands.size + roam.menus.blockContextMenu.size + roam.menus.msContextMenu.size).toBe(0);
    expect((window as unknown as Record<string, unknown>).roamCipherBlocks).toBeUndefined();
  });

  it("'Encrypt selected blocks' warns about old text like the other commands (Depot #1578)", async () => {
    const roam = fakeRoam();
    const api = (window as unknown as { roamAlphaAPI: { pull: unknown } }).roamAlphaAPI;
    api.pull = (_: string, [, uid]: [string, string]) => ({ ":block/uid": uid, ":block/string": "diary" });
    roam.selected = ["aaaaaaaaa", "bbbbbbbbb"];
    extension.onload(roam.args);
    await flush();
    (roam.menus.msContextMenu.get("Cipher Blocks: Encrypt selected blocks") as unknown as { callback: () => void }).callback();
    await flush();
    expect(document.body.textContent).toContain("Encrypt anyway");
    expect(document.body.textContent).toContain("block history");
  });

  it("'Encrypt selected blocks' uses the blocks Roam passes, because the selection is already cleared (Depot #1578)", async () => {
    // Seen in Roam: clicking a multi-select menu entry clears the selection before the callback runs,
    // so the real menu entry did nothing.
    const roam = fakeRoam();
    const api = (window as unknown as { roamAlphaAPI: { pull: unknown } }).roamAlphaAPI;
    api.pull = (_: string, [, uid]: [string, string]) => ({ ":block/uid": uid, ":block/string": "diary" });
    roam.selected = [];
    extension.onload(roam.args);
    await flush();
    const entry = roam.menus.msContextMenu.get("Cipher Blocks: Encrypt selected blocks") as unknown as { callback: (c: unknown) => void };
    entry.callback({ blocks: [{ "block-uid": "aaaaaaaaa" }, { "block-uid": "bbbbbbbbb" }] });
    await flush();
    expect(document.body.textContent).toContain("Encrypt anyway");
    expect(document.querySelector(".cph-dialog")!.getAttribute("data-title")).toContain("2");
  });
});
