/**
 * Cipher Blocks — Roam Depot entry point.
 */
import React from "react";
import { Button } from "@blueprintjs/core";
import { registerBlockMenu, registerMultiSelectMenu, registerPalette } from "./core/commands";
import { interval, listen, mountReact, observe, topbarSlot } from "./core/dom";
import { roamGraph } from "./core/graph";
import { resolveLanguage } from "./core/i18n";
import { startInstance, stopInstance } from "./core/lifecycle";
import { SettingsStore } from "./core/settings-store";
import { StyleSlots } from "./core/style-slots";
import { Toaster, toastCss } from "./core/toast";
import { ENVELOPE_PREFIX, KEY_RECORD_PREFIX } from "./crypto";
import { Keyring } from "./keyring";
import type { FoundBlock } from "./ops";
import { Renderer } from "./render";
import { Session } from "./session";
import { SCHEMA } from "./settings";
import { STRINGS } from "./strings";
import type { OnloadArgs } from "./types";
import { DialogController, Dialogs } from "./ui/Dialogs";
import { settingsCss } from "./ui/settings-panel";
import { SettingsTab } from "./ui/SettingsTab";
import css from "./ui/styles.css";
import { hasEnvelope, readableText, Vault } from "./vault";

export const VERSION = "1.0.4";
const INSTANCE = "__roamCipherBlocks";
const API_NAME = "roamCipherBlocks";

/** Blocks whose text contains `marker`. Throws when the graph cannot be read: "none" would mean "create a new key". */
function findBlocks(marker: string): FoundBlock[] {
  const roam = window.roamAlphaAPI;
  if (!roam) throw new Error("roamAlphaAPI is not available");
  const rows = roam.q(`[:find ?u ?s :where [?b :block/string ?s] [(clojure.string/includes? ?s "${marker}")] [?b :block/uid ?u]]`) as [string, string][];
  return rows.map(([uid, string]) => ({ uid, string }));
}

/** If Roam's block editor is open, leave it first so Roam does not write the old text back over ours. */
async function settle(): Promise<void> {
  const active = document.activeElement;
  if (active instanceof HTMLTextAreaElement && active.classList.contains("rm-block-input")) {
    active.blur();
    await new Promise((resolve) => setTimeout(resolve, 450));
  }
}

function LockButton({ session, t, onClick }: { session: Session; t: () => typeof STRINGS.en; onClick: () => void }) {
  const [unlocked, setUnlocked] = React.useState(session.vault.unlocked);
  React.useEffect(() => session.vault.subscribe(() => setUnlocked(session.vault.unlocked)), [session]);
  const s = t();
  return React.createElement(
    "span",
    { className: "cph-topbar" },
    React.createElement(Button, { minimal: true, small: true, icon: unlocked ? "unlock" : "lock", title: `${s.appName}: ${unlocked ? s.lock : s.unlock}`, "aria-label": unlocked ? s.lock : s.unlock, onClick, ...({ "data-unlocked": String(unlocked) } as object) }),
  );
}

function onload({ extensionAPI }: OnloadArgs) {
  const lifecycle = startInstance(INSTANCE, "Cipher Blocks");
  const slots = new StyleSlots("cph");
  lifecycle.track("style slots", () => slots.removeAll());
  slots.set("ui", css + toastCss("cph") + settingsCss("cph"));

  const store = new SettingsStore(extensionAPI, SCHEMA, "Cipher Blocks");
  const t = () => STRINGS[resolveLanguage(store.get("language"))];
  const graph = roamGraph();
  const vault = new Vault();
  lifecycle.track("vault", () => vault.lock());
  const toaster = new Toaster("cph", lifecycle);
  const dialogs = new DialogController();
  lifecycle.track("open dialog", () => dialogs.cancelOpen());
  const keyring = new Keyring(graph, store, () => findBlocks(KEY_RECORD_PREFIX), () => t().keyNote);
  const session = new Session(graph, store, vault, keyring, dialogs, toaster, t, () => findBlocks(ENVELOPE_PREFIX).some((b) => hasEnvelope(b.string)), settle);

  mountReact(lifecycle, "dialogs", document.body.appendChild(document.createElement("div")), React.createElement(Dialogs, { controller: dialogs, t, vault, unlock: (pass) => session.unlockDraft(pass) }), "data-cph-root");

  const renderer = new Renderer(
    vault,
    { unlock: () => void session.ensureUnlocked(), edit: (uid, envelope) => void session.edit(uid, envelope), lock: () => session.lock(), t },
    (text, el) => {
      const render = window.roamAlphaAPI?.ui.components.renderString;
      if (render) void render({ string: text, el });
      else el.textContent = text;
    },
    (uid) => graph.block(uid)?.string ?? null,
  );
  lifecycle.track("renderer", () => renderer.restoreAll());
  renderer.scan();
  let pending = 0;
  observe(lifecycle, document.body, { childList: true, subtree: true, characterData: true }, () => {
    if (pending) return;
    pending = window.setTimeout(() => {
      pending = 0;
      renderer.scan();
    }, 60);
  });
  lifecycle.track("scan timer", () => window.clearTimeout(pending));
  lifecycle.track("vault listener", vault.subscribe(() => renderer.repaint()));

  // Auto-lock after idle minutes, and when the tab is hidden.
  let lastActivity = Date.now();
  const touch = () => (lastActivity = Date.now());
  for (const type of ["mousedown", "keydown", "mousemove", "wheel"] as const) listen(lifecycle, document, type, touch, { passive: true, capture: true });
  interval(lifecycle, 15_000, () => {
    if (vault.unlocked && Date.now() - lastActivity > store.get("autoLockMinutes") * 60_000) session.lock();
  });
  listen(lifecycle, document, "visibilitychange", () => {
    if (document.visibilityState === "hidden" && store.get("lockWhenHidden")) session.lock();
  });

  topbarSlot(lifecycle, "cph-topbar-host", 20, (container) => {
    mountReact(lifecycle, "topbar", container, React.createElement(LockButton, { session, t, onClick: () => (vault.unlocked ? session.lock() : void session.ensureUnlocked()) }), "data-cph-root");
  });

  const focused = (): string | null => {
    const block = window.roamAlphaAPI?.ui.getFocusedBlock();
    if (!block) toaster.show({ message: t().noBlock, intent: "warning" });
    return block?.["block-uid"] ?? null;
  };
  const newBlockLocation = async (): Promise<{ parent: string; order: number | "last" } | null> => {
    const uid = window.roamAlphaAPI?.ui.getFocusedBlock()?.["block-uid"];
    const block = uid ? graph.block(uid) : null;
    if (block?.parentUid) return { parent: block.parentUid, order: block.order + 1 };
    const open = await window.roamAlphaAPI?.ui.mainWindow.getOpenPageOrBlockUid();
    return open ? { parent: open, order: "last" } : null;
  };

  registerPalette(extensionAPI, lifecycle, [
    { label: "Cipher Blocks: Unlock", run: () => session.ensureUnlocked().then(() => undefined) },
    { label: "Cipher Blocks: Lock now", run: () => session.lock() },
    { label: "Cipher Blocks: New encrypted block", run: async () => {
      const at = await newBlockLocation();
      if (at) await session.createNew(at.parent, at.order);
    } },
    { label: "Cipher Blocks: Encrypt focused block", run: async () => {
      const uid = focused();
      if (uid) await session.encrypt([uid], false);
    } },
    { label: "Cipher Blocks: Encrypt focused block and children", run: async () => {
      const uid = focused();
      if (uid) await session.encrypt([uid], true);
    } },
    { label: "Cipher Blocks: Decrypt focused block permanently", run: async () => {
      const uid = focused();
      if (uid) await session.decrypt(uid);
    } },
    { label: "Cipher Blocks: Change passphrase", run: () => session.changePassphrase().then(() => undefined) },
  ]);
  const has = (context: RoamBlockContext) => hasEnvelope(context["block-string"]);
  registerBlockMenu(lifecycle, [
    { label: "Cipher Blocks: Encrypt block", run: (c) => session.encrypt([c["block-uid"]], false).then(() => undefined), when: (c) => !c["read-only?"] && !!readableText(c["block-string"]) },
    { label: "Cipher Blocks: Encrypt block and children", run: (c) => session.encrypt([c["block-uid"]], true).then(() => undefined), when: (c) => !c["read-only?"] },
    { label: "Cipher Blocks: Edit encrypted block", run: (c) => session.edit(c["block-uid"]).then(() => undefined), when: (c) => !c["read-only?"] && has(c) },
    { label: "Cipher Blocks: Decrypt permanently", run: (c) => session.decrypt(c["block-uid"]).then(() => undefined), when: (c) => !c["read-only?"] && has(c) },
  ]);
  registerMultiSelectMenu(lifecycle, [
    {
      label: "Cipher Blocks: Encrypt selected blocks",
      run: async (context) => {
        // Roam clears the selection when a menu entry is clicked and passes the blocks in the context instead (seen in Roam).
        const passed = Array.isArray(context?.blocks) ? (context.blocks as { "block-uid": string }[]) : [];
        const uids = (passed.length ? passed : (window.roamAlphaAPI?.ui.multiselect?.getSelected() ?? [])).map((s) => s["block-uid"]);
        if (uids.length) await session.encrypt(uids, false);
      },
    },
  ]);

  void extensionAPI.settings.panel?.create({
    tabTitle: "Roam Power Cipher Blocks",
    settings: [{ id: "cph-panel", name: "Roam Power Cipher Blocks", action: { type: "reactComponent", component: () => React.createElement(SettingsTab, { store, t, changePassphrase: () => void session.changePassphrase() }) } }],
  });

  const publicApi = {
    version: VERSION,
    unlocked: () => vault.unlocked,
    lock: () => session.lock(),
    /** Scripting / tests: unlock without the dialog. Returns "ok" or "wrong-passphrase". */
    unlock: async (passphrase: string) => ((await session.unlockWith(passphrase)) ? "ok" : "wrong-passphrase"),
    encrypt: (uid: string, withChildren = false) => session.ops.encryptBlock(uid, withChildren),
  };
  (window as unknown as Record<string, unknown>)[API_NAME] = publicApi;
  lifecycle.track("public api", () => delete (window as unknown as Record<string, unknown>)[API_NAME]);
}

function onunload() {
  stopInstance(INSTANCE);
}

export default { onload, onunload };
