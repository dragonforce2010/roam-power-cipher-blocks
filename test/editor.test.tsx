import React from "react";
import ReactDOM from "react-dom";
import { act } from "react-dom/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDataKey, type DataKey } from "../src/crypto";
import { STRINGS } from "../src/strings";
import { DialogController, Dialogs } from "../src/ui/Dialogs";
import { Vault } from "../src/vault";
import { flush, resetDom } from "./shared/fake-roam";

// Roam Depot PR #1578: locking left the open editor's text on screen, and saving then lost the draft.
describe("encrypted editor and the lock (#1578)", () => {
  let root: HTMLElement;
  let vault: Vault;
  let key: DataKey;
  let dialogs: DialogController;
  let closed: boolean;
  let save: (text: string) => Promise<string | null>;

  const area = () => root.querySelector("textarea");
  const pass = () => root.querySelector<HTMLInputElement>("input[type=password]");
  const button = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === label);
  const set = (el: HTMLInputElement | HTMLTextAreaElement, value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      await flush();
    });
  const click = (label: string) =>
    act(async () => {
      button(label)!.click();
      await flush();
    });

  beforeEach(async () => {
    key = (await createDataKey("pw", 1000)).dataKey;
    vault = new Vault();
    vault.open([key]);
    dialogs = new DialogController();
    closed = false;
    save = async () => null;
    root = document.body.appendChild(document.createElement("div"));
    const unlock = async (passphrase: string) => {
      if (passphrase !== "pw") return "Wrong passphrase.";
      vault.open([key]);
      return null;
    };
    await act(async () => void ReactDOM.render(<Dialogs controller={dialogs} t={() => STRINGS.en} vault={vault} unlock={unlock} />, root));
    await act(async () => void dialogs.editor("Edit", "secret plan", (text) => save(text)).then(() => (closed = true)));
  });
  afterEach(() => {
    ReactDOM.unmountComponentAtNode(root);
    resetDom();
  });

  it("locking takes the text off the page; unlocking brings the draft back", async () => {
    await set(area()!, "secret plan, version 2");
    await act(async () => vault.lock());
    expect(root.innerHTML).not.toContain("secret plan");
    expect(area()).toBeNull();
    expect(button("Encrypt and save")).toBeUndefined();
    expect(root.textContent).toContain("Your draft is kept");
    await set(pass()!, "nope");
    await click("Unlock");
    expect(root.querySelector("[role=alert]")?.textContent).toBe("Wrong passphrase.");
    expect(root.innerHTML).not.toContain("secret plan");
    await set(pass()!, "pw");
    await click("Unlock");
    expect(area()!.value).toBe("secret plan, version 2");
    expect(closed).toBe(false);
  });

  it("stays open with the draft until the write succeeds", async () => {
    const texts: string[] = [];
    save = async (text) => (texts.push(text) === 1 ? "Could not do that: offline" : null);
    await set(area()!, "draft");
    await click("Encrypt and save");
    expect(root.querySelector("[role=alert]")?.textContent).toBe("Could not do that: offline");
    expect(area()!.value).toBe("draft");
    await click("Encrypt and save");
    expect(texts).toEqual(["draft", "draft"]);
    expect(closed).toBe(true);
    expect(root.querySelector("[role=dialog]")).toBeNull();
  });

  it("a save that is interrupted by the lock keeps the draft", async () => {
    save = async () => {
      vault.lock();
      return "Could not do that: Locked";
    };
    await set(area()!, "draft");
    await click("Encrypt and save");
    expect(closed).toBe(false);
    expect(root.innerHTML).not.toContain("draft<");
    save = async () => null;
    await set(pass()!, "pw");
    await click("Unlock");
    expect(root.querySelector("[role=alert]")).toBeNull(); // "Locked" no longer applies
    expect(area()!.value).toBe("draft");
    await click("Encrypt and save");
    expect(closed).toBe(true);
  });
});
