import { describe, expect, it } from "vitest";
import { DialogController } from "../src/ui/Dialogs";

const saved = async () => null;

describe("dialog controller (Depot #1578)", () => {
  it("a new dialog cancels the open one instead of leaving its promise hanging", async () => {
    const dialogs = new DialogController();
    const pass = dialogs.passphrase("unlock", "", async () => null);
    const confirm = dialogs.confirm("Sure?", [], []);
    expect(await pass).toBe(false);
    void dialogs.editor("Edit", "text", saved);
    expect(await confirm).toBeNull();
    expect(dialogs.request).toMatchObject({ kind: "editor", initial: "text" });
  });

  it("an open editor is never replaced, so its draft cannot get lost", async () => {
    const dialogs = new DialogController();
    void dialogs.editor("Edit", "draft", saved);
    expect(await dialogs.passphrase("unlock", "", async () => null)).toBe(false);
    expect(await dialogs.confirm("Sure?", [], [])).toBeNull();
    await dialogs.editor("Edit", "other", saved);
    expect(dialogs.request).toMatchObject({ kind: "editor", initial: "draft" });
  });

  it("a replaced dialog that finishes late does not close the new one", () => {
    const dialogs = new DialogController();
    void dialogs.passphrase("unlock", "", async () => null);
    const old = dialogs.request!;
    void dialogs.editor("Edit", "text", saved);
    dialogs.close(old);
    expect(dialogs.request?.kind).toBe("editor");
  });

  it("cancelOpen releases the waiting flow on unload", async () => {
    const dialogs = new DialogController();
    const editor = dialogs.editor("Edit", "text", saved);
    dialogs.cancelOpen();
    await editor;
    expect(dialogs.request).toBeNull();
  });
});
