import { useEffect, useRef } from 'react';
import { LuX } from 'react-icons/lu';
import type { Ball } from '../../shared/types.ts';

export function chipFor(b: Ball): { text: string; kind: string; label: string } {
  if (b.wicket) return { text: 'W', kind: 'wicket', label: 'Wicket' };
  if (b.extraType === 'wide') return { text: b.extras > 1 ? `${b.extras}Wd` : 'Wd', kind: 'extra', label: `Wide, ${b.extras} run${b.extras > 1 ? 's' : ''}` };
  if (b.extraType === 'noball') return { text: b.runsBat ? `Nb+${b.runsBat}` : 'Nb', kind: 'extra', label: `No-ball, ${b.extras + b.runsBat} run${b.extras + b.runsBat > 1 ? 's' : ''}` };
  if (b.runsBat === 4) return { text: '4', kind: 'four', label: 'Four' };
  if (b.runsBat === 6) return { text: '6', kind: 'six', label: 'Six' };
  return { text: String(b.runsBat), kind: b.runsBat ? 'run' : 'dot', label: b.runsBat ? `${b.runsBat} run${b.runsBat > 1 ? 's' : ''}` : 'Dot ball' };
}

export const Chip = ({ ball }: { ball: Ball }) => {
  const c = chipFor(ball);
  return <span className={`chip ${c.kind}`} role="img" aria-label={c.label} title={c.label}>{c.text}</span>;
};

export const Empty = ({ title, hint }: { title: string; hint?: string }) => (
  <div className="empty"><strong>{title}</strong>{hint && <span>{hint}</span>}</div>
);
export const Skeleton = ({ rows = 3 }: { rows?: number }) => (
  <div className="skeleton" aria-busy="true" aria-label="Loading">{Array.from({ length: rows }, (_, i) => <span key={i} />)}</div>
);

export function Tabs<T extends string>({ id, items, value, onChange, label }: { id: string; items: [T, string][]; value: T; onChange: (v: T) => void; label: string }) {
  const move = (e: KeyboardEvent, i: number) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = items[(i + step + items.length) % items.length]![0];
    onChange(next);
    document.getElementById(`${id}-${next}`)?.focus();
  };
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {items.map(([key, name], i) => (
        <button key={key} id={`${id}-${key}`} role="tab" aria-selected={key === value} tabIndex={key === value ? 0 : -1}
          onClick={() => onChange(key)} onKeyDown={(e: KeyboardEvent) => move(e, i)}>{name}</button>
      ))}
    </div>
  );
}

/** Native dialog: focus is trapped, Escape closes, and focus returns to the opener. */
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children?: unknown }) {
  const ref = useRef<HTMLDialogElement | null>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby="modal-title">
      <header><h2 id="modal-title">{title}</h2><button className="icon" onClick={() => ref.current?.close()} aria-label="Close"><LuX size={20} /></button></header>
      {children as never}
    </dialog>
  );
}
