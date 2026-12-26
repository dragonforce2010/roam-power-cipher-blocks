/**
 * Replaces rendered envelopes (inline `code` starting with "cipher:v2:") wherever Roam shows
 * block text — main window, sidebar, linked references, ((block refs)), embeds — with a pill:
 * locked → "🔒 Encrypted · Unlock"; unlocked → the decrypted text, read-only.
 * The original <code> is only hidden, so removing the pill restores Roam's own rendering.
 */
import { ENVELOPE_PREFIX } from "./crypto";
import type { Vault } from "./vault";

export const PILL = "cph-pill";
const DONE = "data-cph-done";

export interface RenderCallbacks {
  unlock: () => void;
  edit: (uid: string, envelope: string) => void;
  lock: () => void;
  t: () => { encrypted: string; unlock: string; edit: string; lock: string; integrity: string };
}

/**
 * The uid of the block that owns this rendered element (the referenced block for ((refs))).
 * Roam's input ids are `block-input-<window>-<uid>`, and both parts may contain hyphens, so
 * every possible split is tried and `owns` (does that block hold this envelope?) decides.
 */
export function ownerUid(el: Element, owns: (uid: string) => boolean): string | null {
  const ref = el.closest<HTMLElement>(".rm-block-ref[data-uid]");
  if (ref?.dataset.uid) return ref.dataset.uid;
  const id = el.closest<HTMLElement>("[id^='block-input-']")?.id.slice("block-input-".length) ?? "";
  for (let dash = id.indexOf("-"); dash >= 0; dash = id.indexOf("-", dash + 1)) {
    const uid = id.slice(dash + 1);
    if (uid && owns(uid)) return uid;
  }
  return null;
}

export class Renderer {
  private generation = 0;

  constructor(
    private readonly vault: Vault,
    private readonly callbacks: RenderCallbacks,
    private readonly renderString: (text: string, el: HTMLElement) => void,
    private readonly blockText: (uid: string) => string | null,
  ) {}

  /** Finds envelopes that are not yet replaced and adds pills next to them. */
  scan(root: ParentNode = document.body): number {
    let added = 0;
    for (const code of root.querySelectorAll<HTMLElement>("code")) {
      if (!code.textContent?.startsWith(ENVELOPE_PREFIX)) continue;
      if (code.closest("textarea, .rm-block__input--editing")) continue;
      const pill = code.nextElementSibling;
      if (code.hasAttribute(DONE) && pill?.classList.contains(PILL) && pill.getAttribute("data-envelope") === code.textContent) continue;
      if (pill?.classList.contains(PILL)) pill.remove();
      code.setAttribute(DONE, "");
      code.classList.add("cph-hidden");
      const fresh = document.createElement("span");
      fresh.className = `${PILL} dont-focus-block`;
      fresh.setAttribute("data-envelope", code.textContent);
      fresh.addEventListener("mousedown", (event) => event.stopPropagation());
      fresh.addEventListener("click", (event) => event.stopPropagation());
      code.insertAdjacentElement("afterend", fresh);
      void this.paint(fresh, `\`${code.textContent}\``);
      added++;
    }
    return added;
  }

  /** Repaints every pill (after lock/unlock); locking removes all plaintext from the DOM. */
  repaint(): void {
    this.generation++;
    for (const pill of document.querySelectorAll<HTMLElement>(`.${PILL}`)) void this.paint(pill, `\`${pill.getAttribute("data-envelope") ?? ""}\``);
  }

  private async paint(pill: HTMLElement, envelope: string): Promise<void> {
    const generation = this.generation;
    const t = this.callbacks.t();
    pill.replaceChildren();
    pill.classList.remove("cph-pill--open", "cph-pill--error");
    const button = (label: string, run: () => void) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "cph-pill-action";
      b.textContent = label;
      b.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        run();
      });
      return b;
    };
    if (!this.vault.unlocked) {
      const label = document.createElement("span");
      label.className = "cph-pill-label";
      label.textContent = `🔒 ${t.encrypted}`;
      pill.append(label, button(t.unlock, this.callbacks.unlock));
      return;
    }
    let plain: string;
    try {
      plain = await this.vault.decrypt(envelope);
    } catch {
      if (generation !== this.generation) return;
      pill.classList.add("cph-pill--error");
      pill.textContent = `⚠ ${t.integrity}`;
      return;
    }
    if (generation !== this.generation || !this.vault.unlocked) return; // locked meanwhile
    pill.classList.add("cph-pill--open");
    const text = document.createElement("span");
    text.className = "cph-plain";
    this.renderString(plain, text);
    pill.append(text);
    const uid = ownerUid(pill, (candidate) => this.blockText(candidate)?.includes(envelope) ?? false);
    const actions = document.createElement("span");
    actions.className = "cph-pill-actions";
    if (uid) actions.append(button(t.edit, () => this.callbacks.edit(uid, envelope)));
    actions.append(button(t.lock, this.callbacks.lock));
    pill.append(actions);
  }

  /** Removes every pill and shows Roam's own rendering again. */
  restoreAll(): void {
    this.generation++;
    document.querySelectorAll(`.${PILL}`).forEach((pill) => pill.remove());
    document.querySelectorAll(`[${DONE}]`).forEach((code) => {
      code.removeAttribute(DONE);
      code.classList.remove("cph-hidden");
    });
  }
}
