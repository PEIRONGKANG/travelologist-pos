import { useRef, useState } from 'react';
import { PW_MAX } from '../password';

/** Login / authorisation form: 工号, account name or email, and password. onSubmit resolves to an error, or null. */
export function CredentialForm(props: { onSubmit: (id: string, password: string) => Promise<string | null>; submitLabel?: string }) {
  const [id, setId] = useState('');
  const [pw, setPw] = useState('');
  const [show, setShow] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const idRef = useRef<HTMLInputElement>(null);
  const pwRef = useRef<HTMLInputElement>(null);

  const submit = async () => {
    if (!id.trim()) { setErr('请输入工号、账号名或邮箱'); idRef.current?.focus(); return; }
    if (!pw) { setErr('请输入密码'); pwRef.current?.focus(); return; }
    if (busy) return;
    setBusy(true);
    const e = await props.onSubmit(id.trim(), pw);
    setBusy(false);
    if (e) { setErr(e); setPw(''); pwRef.current?.focus(); }
  };

  return (
    <form className="cred" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <label className="field">
        <span>工号 / 账号名 / 邮箱</span>
        <input
          ref={idRef}
          className="big-input"
          autoFocus
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          value={id}
          onChange={(e) => { setId(e.target.value); setErr(''); }}
          onKeyDown={(e) => {
            // Enter in the first field moves on to the password.
            if (e.key === 'Enter') { e.preventDefault(); pwRef.current?.focus(); }
          }}
        />
      </label>
      <label className="field">
        <span>密码</span>
        <div className="pw-wrap">
          <input
            ref={pwRef}
            className="big-input"
            type={show ? 'text' : 'password'}
            autoComplete="current-password"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={PW_MAX}
            value={pw}
            onChange={(e) => { setPw(e.target.value); setErr(''); }}
          />
          <button type="button" className="link sm pw-toggle" onClick={() => setShow(!show)} aria-label={show ? '隐藏密码' : '显示密码'}>
            {show ? '隐藏' : '显示'}
          </button>
        </div>
      </label>
      <button className="primary big" type="submit" disabled={busy}>{busy ? '正在验证…' : '确定'}</button>
      {err && <p className="err center">{err}</p>}
      {props.submitLabel && <p className="small muted center">{props.submitLabel}</p>}
    </form>
  );
}

/** Password input with a show / hide switch, for the change-password forms. */
export function PasswordInput(props: { value: string; onChange: (v: string) => void; autoFocus?: boolean; autoComplete?: string }) {
  const [show, setShow] = useState(false);
  return (
    <div className="pw-wrap">
      <input
        type={show ? 'text' : 'password'}
        autoFocus={props.autoFocus}
        autoComplete={props.autoComplete ?? 'new-password'}
        autoCapitalize="none"
        spellCheck={false}
        maxLength={PW_MAX}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
      />
      <button type="button" className="link sm pw-toggle" onClick={() => setShow(!show)} aria-label={show ? '隐藏密码' : '显示密码'}>
        {show ? '隐藏' : '显示'}
      </button>
    </div>
  );
}
