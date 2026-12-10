import { useEffect, useRef, useState, type ReactNode } from 'react';

export function Modal(props: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  // Take focus from the page behind, so keys pressed in the dialog never reach its buttons.
  useEffect(() => {
    if (box.current && !box.current.contains(document.activeElement)) box.current.focus();
  }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && props.onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [props.onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className="modal" ref={box} tabIndex={-1} style={{ width: props.width ?? 520 }} role="dialog" aria-modal="true">
        <header>
          <h3>{props.title}</h3>
          <button className="x" onClick={props.onClose} aria-label="关闭">×</button>
        </header>
        <div className="modal-body">{props.children}</div>
        {props.footer && <footer>{props.footer}</footer>}
      </div>
    </div>
  );
}

/** A labelled input. Pass group for a row of buttons, which must not sit inside a <label>. */
export function Field(props: { label: string; children: ReactNode; hint?: ReactNode; group?: boolean }) {
  const inner = (
    <>
      <span>{props.label}</span>
      {props.children}
      {props.hint && <small>{props.hint}</small>}
    </>
  );
  return props.group
    ? <div className="field" role="group" aria-label={props.label}>{inner}</div>
    : <label className="field">{inner}</label>;
}

/** Text input holding yuan; reports cents (NaN when invalid). */
export function MoneyInput(props: { value: number; onChange: (cents: number) => void; autoFocus?: boolean; id?: string }) {
  const [text, setText] = useState(isNaN(props.value) ? '' : (props.value / 100).toFixed(2).replace(/\.00$/, ''));
  const last = useRef(props.value);
  useEffect(() => {
    if (props.value !== last.current) {
      last.current = props.value;
      setText(isNaN(props.value) ? '' : (props.value / 100).toFixed(2).replace(/\.00$/, ''));
    }
  }, [props.value]);
  return (
    <div className="money">
      <i>¥</i>
      <input
        id={props.id}
        inputMode="decimal"
        value={text}
        autoFocus={props.autoFocus}
        onChange={(e) => {
          const t = e.target.value.replace(/[^\d.]/g, '');
          setText(t);
          const n = t === '' ? NaN : Math.round(parseFloat(t) * 100);
          last.current = n;
          props.onChange(n);
        }}
      />
    </div>
  );
}

export function NumInput(props: { value: number; onChange: (n: number) => void; step?: number; min?: number; width?: number }) {
  const [text, setText] = useState(String(props.value));
  useEffect(() => {
    if (parseFloat(text) !== props.value) setText(String(props.value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.value]);
  return (
    <input
      className="num"
      style={{ width: props.width }}
      inputMode="decimal"
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const n = parseFloat(e.target.value);
        if (isFinite(n)) props.onChange(n);
      }}
    />
  );
}

export function PinPad(props: { value: string; onChange: (v: string) => void; onEnter?: (v: string) => void }) {
  // Keep the latest value in a ref so fast typing between renders doesn't drop digits.
  const cur = useRef(props.value);
  cur.current = props.value;
  const press = (k: string) => {
    if (k === '⌫') cur.current = cur.current.slice(0, -1);
    else if (k === '确定') return void props.onEnter?.(cur.current);
    else if (cur.current.length < 8) cur.current += k;
    else return;
    props.onChange(cur.current);
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      // preventDefault stops Enter from also clicking whatever button still has focus behind the dialog.
      if (/^\d$/.test(e.key)) { e.preventDefault(); press(e.key); }
      else if (e.key === 'Backspace') { e.preventDefault(); press('⌫'); }
      else if (e.key === 'Enter') { e.preventDefault(); press('确定'); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });
  return (
    <div className="pinpad">
      <div className="pin-dots" aria-label="PIN">
        {Array.from({ length: Math.max(4, props.value.length) }).map((_, i) => (
          <b key={i} className={i < props.value.length ? 'on' : ''} />
        ))}
      </div>
      <div className="keys">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', '确定'].map((k) => (
          <button key={k} type="button" className={k === '确定' ? 'primary' : ''} onClick={() => press(k)}>{k}</button>
        ))}
      </div>
    </div>
  );
}

export function Empty(props: { children: ReactNode }) {
  return <div className="empty">{props.children}</div>;
}

export function Tabs<T extends string>(props: { value: T; onChange: (v: T) => void; items: { key: T; label: ReactNode }[] }) {
  return (
    <div className="tabs" role="tablist">
      {props.items.map((it) => (
        <button key={it.key} role="tab" aria-selected={props.value === it.key}
          className={props.value === it.key ? 'on' : ''} onClick={() => props.onChange(it.key)}>
          {it.label}
        </button>
      ))}
    </div>
  );
}
