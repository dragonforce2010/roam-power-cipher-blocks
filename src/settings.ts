import { LANGUAGE_SETTINGS } from "./core/i18n";
import { def } from "./core/settings-store";

export const SCHEMA = {
  /** The wrapped data key; the same text is kept on a page in the graph (see keyring.ts). */
  wrappedKey: def.text("cph-wrapped-key", ""),
  hint: def.text("cph-hint", ""),
  autoLockMinutes: def.number("cph-auto-lock-minutes", 10, 1, 240),
  lockWhenHidden: def.bool("cph-lock-when-hidden", true),
  skipExistingWarning: def.bool("cph-skip-existing-warning", false),
  language: def.choice("cph-language", "auto", LANGUAGE_SETTINGS),
};

export type Settings = typeof SCHEMA;
