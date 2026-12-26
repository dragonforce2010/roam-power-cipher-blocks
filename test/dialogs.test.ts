import { describe, expect, it } from "vitest";
import { DialogController } from "../src/ui/Dialogs";

describe("dialog controller (Depot #1578)", () => {
  it("a new dialog cancels the open one instead of leaving its promise hanging", async () => {
    const dialogs = new DialogController();
    const pass = dialogs.passphrase("unlock", "", async () => null);
    const editor = dialogs.editor("Edit", "text");
    expect(await pass).toBe(false);
    const confirm = dialogs.confirm("Sure?", [], []);
    expect(await editor).toBeNull();
    void dialogs.editor("Edit", "again");
    expect(await confirm).toBeNull();
    expect(dialogs.request).toMatchObject({ kind: "editor", initial: "again" });
  });

  it("a replaced dialog that finishes late does not close the new one", () => {
    const dialogs = new DialogController();
    void dialogs.passphrase("unlock", "", async () => null);
    const old = dialogs.request!;
    void dialogs.editor("Edit", "text");
    dialogs.close(old);
    expect(dialogs.request?.kind).toBe("editor");
  });

  it("cancelOpen releases the waiting flow on unload", async () => {
    const dialogs = new DialogController();
    const editor = dialogs.editor("Edit", "text");
    dialogs.cancelOpen();
    expect(await editor).toBeNull();
    expect(dialogs.request).toBeNull();
  });
});
