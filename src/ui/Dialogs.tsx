import { Button, Callout, Checkbox, Classes, Dialog, InputGroup, TextArea } from "@blueprintjs/core";
import React from "react";
import { fill } from "../core/i18n";
import type { Strings } from "../strings";

export type PassMode = "create" | "unlock" | "adopt" | "change";

export type Request =
  | { kind: "passphrase"; mode: PassMode; hint: string; check: (values: { pass: string; next?: string; hint?: string }) => Promise<string | null>; resolve: (ok: boolean) => void }
  | { kind: "editor"; title: string; body?: string; initial: string; resolve: (text: string | null) => void }
  | { kind: "confirm"; title: string; body: string[]; actions: { id: string; label: string; intent?: "primary" | "danger" }[]; checkbox?: string; resolve: (choice: { id: string; checked: boolean } | null) => void };

function cancel(request: Request): void {
  if (request.kind === "passphrase") request.resolve(false);
  else request.resolve(null);
}

let nextKey = 0;
const keys = new WeakMap<Request, number>();
/** One React key per request, so a dialog never starts with what was typed in the one it replaced. */
function keyOf(request: Request): number {
  if (!keys.has(request)) keys.set(request, ++nextKey);
  return keys.get(request)!;
}

export class DialogController {
  request: Request | null = null;
  private listener: (() => void) | null = null;

  set onChange(listener: (() => void) | null) {
    this.listener = listener;
  }

  /** Shows a dialog; one that is still open is cancelled, so whoever waits for it continues. */
  private show(request: Request): void {
    const replaced = this.request;
    this.request = request;
    if (replaced) cancel(replaced);
    this.listener?.();
  }

  /** Closes `request` if it is still the open one; a dialog that replaced it stays. */
  close(request: Request): void {
    if (this.request !== request) return;
    this.request = null;
    this.listener?.();
  }

  cancelOpen(): void {
    const { request } = this;
    if (!request) return;
    this.close(request);
    cancel(request);
  }

  passphrase(mode: PassMode, hint: string, check: (values: { pass: string; next?: string; hint?: string }) => Promise<string | null>): Promise<boolean> {
    return new Promise((resolve) => this.show({ kind: "passphrase", mode, hint, check, resolve }));
  }

  editor(title: string, initial: string, body?: string): Promise<string | null> {
    return new Promise((resolve) => this.show({ kind: "editor", title, initial, body, resolve }));
  }

  confirm(title: string, body: string[], actions: { id: string; label: string; intent?: "primary" | "danger" }[], checkbox?: string): Promise<{ id: string; checked: boolean } | null> {
    return new Promise((resolve) => this.show({ kind: "confirm", title, body, actions, checkbox, resolve }));
  }
}

function PassphraseDialog({ request, t, close }: { request: Extract<Request, { kind: "passphrase" }>; t: Strings; close: (ok: boolean) => void }) {
  const [pass, setPass] = React.useState("");
  const [next, setNext] = React.useState("");
  const [repeat, setRepeat] = React.useState("");
  const [hint, setHint] = React.useState(request.hint);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const { mode } = request;
  const title = mode === "create" ? t.createTitle : mode === "adopt" ? t.adoptTitle : mode === "change" ? t.changeTitle : t.unlockTitle;
  const needsNew = mode === "create" || mode === "change";
  const submit = async () => {
    const fresh = mode === "create" ? pass : next;
    if (needsNew && fresh.length < 8) return setError(t.tooShort);
    if (needsNew && fresh !== repeat) return setError(t.mismatch);
    setBusy(true);
    setError(null);
    const problem = await request.check({ pass, next: mode === "change" ? next : undefined, hint });
    setBusy(false);
    if (problem) setError(problem);
    else close(true);
  };
  const field = (label: string, value: string, set: (v: string) => void, autoFocus = false) => (
    <label className="cph-field">
      <span>{label}</span>
      <InputGroup
        type="password"
        value={value}
        autoFocus={autoFocus}
        aria-label={label}
        onChange={(e) => set(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") void submit();
        }}
      />
    </label>
  );
  return (
    <Dialog isOpen onClose={() => !busy && close(false)} title={title} icon="lock" className="cph-dialog" canOutsideClickClose={false}>
      <div className={Classes.DIALOG_BODY}>
        {mode === "create" && <p>{t.createBody}</p>}
        {mode === "adopt" && <p>{t.adoptBody}</p>}
        {mode === "change" && <p>{t.changeBody}</p>}
        {mode === "create" && (
          <Callout intent="warning" icon="warning-sign">
            {t.createWarning}
          </Callout>
        )}
        {(mode === "unlock" || mode === "adopt") && request.hint && <p className="cph-muted">{fill(t.hintShown, { hint: request.hint })}</p>}
        {field(mode === "change" ? t.passphrase : mode === "create" ? t.newPassphrase : t.passphrase, pass, setPass, true)}
        {mode === "change" && field(t.newPassphrase, next, setNext)}
        {needsNew && field(t.confirmPassphrase, repeat, setRepeat)}
        {needsNew && (
          <label className="cph-field">
            <span>{t.hint}</span>
            <InputGroup value={hint} onChange={(e) => setHint(e.target.value)} aria-label={t.hint} />
          </label>
        )}
        {error && (
          <p className="cph-error" role="alert">
            {error}
          </p>
        )}
        {busy && <p className="cph-muted">{t.working}</p>}
      </div>
      <div className={Classes.DIALOG_FOOTER}>
        <div className={Classes.DIALOG_FOOTER_ACTIONS}>
          <Button text={t.cancel} disabled={busy} onClick={() => close(false)} />
          <Button intent="primary" text={mode === "unlock" || mode === "adopt" ? t.unlock : t.save} disabled={busy || !pass} onClick={() => void submit()} />
        </div>
      </div>
    </Dialog>
  );
}

function EditorDialog({ request, t, close }: { request: Extract<Request, { kind: "editor" }>; t: Strings; close: (text: string | null) => void }) {
  const [text, setText] = React.useState(request.initial);
  return (
    <Dialog isOpen onClose={() => close(null)} title={request.title} icon="lock" className="cph-dialog" canOutsideClickClose={false}>
      <div className={Classes.DIALOG_BODY}>
        {request.body && <p className="cph-muted">{request.body}</p>}
        <TextArea
          autoFocus
          fill
          className="cph-editor"
          value={text}
          aria-label={request.title}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && text.trim()) close(text);
          }}
        />
      </div>
      <div className={Classes.DIALOG_FOOTER}>
        <div className={Classes.DIALOG_FOOTER_ACTIONS}>
          <Button text={t.cancel} onClick={() => close(null)} />
          <Button intent="primary" icon="lock" text={t.saveEncrypted} disabled={!text.trim()} onClick={() => close(text)} />
        </div>
      </div>
    </Dialog>
  );
}

function ConfirmDialog({ request, close }: { request: Extract<Request, { kind: "confirm" }>; close: (choice: { id: string; checked: boolean } | null) => void }) {
  const [checked, setChecked] = React.useState(false);
  return (
    <Dialog isOpen onClose={() => close(null)} title={request.title} icon="warning-sign" className="cph-dialog">
      <div className={Classes.DIALOG_BODY}>
        {request.body.map((line) => (
          <p key={line}>{line}</p>
        ))}
        {request.checkbox && <Checkbox checked={checked} label={request.checkbox} onChange={(e) => setChecked(e.target.checked)} />}
      </div>
      <div className={Classes.DIALOG_FOOTER}>
        <div className={Classes.DIALOG_FOOTER_ACTIONS}>
          {request.actions.map((action) => (
            <Button key={action.id} intent={action.intent ?? "none"} text={action.label} onClick={() => close({ id: action.id, checked })} />
          ))}
        </div>
      </div>
    </Dialog>
  );
}

export function Dialogs({ controller, t }: { controller: DialogController; t: () => Strings }) {
  const [, setVersion] = React.useState(0);
  React.useEffect(() => {
    controller.onChange = () => setVersion((v) => v + 1);
    return () => {
      controller.onChange = null;
    };
  }, [controller]);
  const request = controller.request;
  if (!request) return null;
  const s = t();
  if (request.kind === "passphrase")
    return (
      <PassphraseDialog
        key={keyOf(request)}
        request={request}
        t={s}
        close={(ok) => {
          controller.close(request);
          request.resolve(ok);
        }}
      />
    );
  if (request.kind === "editor")
    return (
      <EditorDialog
        key={keyOf(request)}
        request={request}
        t={s}
        close={(text) => {
          controller.close(request);
          request.resolve(text);
        }}
      />
    );
  return (
    <ConfirmDialog
        key={keyOf(request)}
      request={request}
      close={(choice) => {
        controller.close(request);
        request.resolve(choice);
      }}
    />
  );
}
