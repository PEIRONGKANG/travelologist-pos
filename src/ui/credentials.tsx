import { useRef, useState } from 'react';
import { PinPad } from './kit';

/** 工号 field + PIN pad. onSubmit resolves to an error message, or null on success. */
export function CredentialForm(props: { onSubmit: (no: string, pin: string) => Promise<string | null>; submitLabel?: string }) {
  const [no, setNo] = useState('');
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const noRef = useRef<HTMLInputElement>(null);

  const submit = async (pinValue?: string) => {
    const p = pinValue ?? pin;
    if (!no.trim()) { setErr('请先输入工号'); noRef.current?.focus(); return; }
    if (!p) { setErr('请输入 PIN'); return; }
    if (busy) return;
    setBusy(true);
    const e = await props.onSubmit(no, p);
    setBusy(false);
    if (e) { setErr(e); setPin(''); }
  };

  return (
    <div className="cred">
      <label className="field">
        <span>工号</span>
        <input
          ref={noRef}
          className="big-input"
          autoFocus
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          value={no}
          onChange={(e) => { setNo(e.target.value.replace(/\s/g, '').toUpperCase()); setErr(''); }}
          onKeyDown={(e) => {
            // Enter in the 工号 field moves on to the PIN pad.
            if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLInputElement).blur(); }
          }}
        />
      </label>
      <span className="field-label">PIN</span>
      <PinPad value={pin} onChange={(v) => { setPin(v); setErr(''); }} onEnter={submit} />
      {err && <p className="err center">{err}</p>}
      {props.submitLabel && <p className="small muted center">{props.submitLabel}</p>}
    </div>
  );
}
