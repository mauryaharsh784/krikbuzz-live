// Statistics charts, drawn in real pixels so axis text stays readable at every width.
import { useEffect, useRef, useState } from 'react';
import type { InningsCard } from '../../shared/scorecard.ts';
import type { Ball } from '../../shared/types.ts';

function useWidth() {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const seen = new ResizeObserver(([entry]) => setWidth(Math.floor(entry!.contentRect.width)));
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  return { ref, width };
}

/** Whole-number ticks from zero, at most `count` steps. */
export function ticks(max: number, count: number): number[] {
  const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500].find((s) => max / s <= count) ?? 1000;
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step);
}

const M = { left: 34, right: 12, top: 14, bottom: 38 };
const WORM_TOP = 26; // clear of the axis title
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

function Tip({ x, width, children }: { x: number; width: number; children?: unknown }) {
  // Anchored to whichever side has room, so it can never leave the card.
  const side = x > width / 2 ? { right: Math.max(0, width - x + 10) } : { left: x + 10 };
  return <div className="tip" role="status" style={side}>{children as never}</div>;
}

/** Arrow keys and Escape for a focused chart. */
const keys = (at: number | null, first: number, last: number, set: (n: number | null) => void) => (e: KeyboardEvent) => {
  if (e.key === 'Escape') return set(null);
  const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
  if (!step) return;
  e.preventDefault();
  set(at === null ? last : Math.min(last, Math.max(first, at + step)));
};

export interface Series { innings: 1 | 2; name: string; card: InningsCard; balls: Ball[] }

export function Worm({ series, overs }: { series: Series[]; overs: number }) {
  const { ref, width } = useWidth();
  const [at, setAt] = useState<number | null>(null);
  const height = width < 420 ? 210 : 250;
  const bowled = Math.max(...series.map((s) => Math.ceil(s.card.legalBalls / 6)), 1);
  const end = Math.min(overs, Math.max(5, Math.ceil(bowled / 5) * 5));
  const yTicks = ticks(Math.max(10, ...series.map((s) => s.card.runs)), 5);
  const top = yTicks[yTicks.length - 1]!;
  const w = Math.max(0, width - M.left - M.right), h = height - WORM_TOP - M.bottom;
  const x = (over: number) => M.left + (over / end) * w;
  const y = (runs: number) => WORM_TOP + h - (runs / top) * h;
  const scoreAfter = (s: Series, over: number) => s.balls.filter((b) => b.over <= over).at(-1)?.score;
  const move = (e: PointerEvent) => {
    const box = (e.currentTarget as Element).getBoundingClientRect();
    setAt(Math.min(bowled, Math.max(1, Math.round(((e.clientX - box.left - M.left) / w) * end))));
  };
  return (
    <section className="trend">
      <h3>Scoring pace</h3>
      <ul className="key">
        {series.map((s) => <li key={s.innings}><i className={`s${s.innings}`} />{s.name} <b>{s.card.runs}/{s.card.wickets}</b> ({s.card.overs})</li>)}
        <li><i className="w" />Wicket</li>
      </ul>
      <div className="plot" ref={ref} style={{ height }}>
        {width > 0 && (
          <svg width={width} height={height} role="img" tabIndex={0} data-testid="worm"
            aria-label={`Total runs by over. ${series.map((s) => `${s.name} ${s.card.runs} for ${s.card.wickets} in ${s.card.overs} overs`).join('. ')}. Use the arrow keys to read each over.`}
            onPointerMove={move} onPointerDown={move} onPointerLeave={(e: PointerEvent) => { if (e.pointerType === 'mouse') setAt(null); }}
            onBlur={() => setAt(null)} onKeyDown={keys(at, 1, bowled, setAt)}>
            {yTicks.map((t) => <g key={t}><line className={t ? 'grid' : 'base'} x1={M.left} x2={width - M.right} y1={y(t)} y2={y(t)} /><text x={M.left - 6} y={y(t) + 4} textAnchor="end">{t}</text></g>)}
            {ticks(end, w < 300 ? 5 : 10).filter((t) => t <= end).map((t) => <text key={t} x={x(t)} y={WORM_TOP + h + 16} textAnchor="middle">{t}</text>)}
            <text className="axis" x={M.left + w / 2} y={height - 5} textAnchor="middle">Overs</text>
            <text className="axis" x={2} y={9}>Runs</text>
            {at !== null && <line className="cross" x1={x(at)} x2={x(at)} y1={WORM_TOP} y2={WORM_TOP + h} />}
            {series.map((s) => (
              <g key={s.innings}>
                <polyline className={`line s${s.innings}`} points={[`${x(0)},${y(0)}`, ...s.balls.map((b) => `${x(b.score.legalBalls / 6)},${y(b.score.runs)}`)].join(' ')} />
                {s.balls.filter((b) => b.wicket).map((b) => <circle key={b.seq} className="wicket" cx={x(b.score.legalBalls / 6)} cy={y(b.score.runs)} r="4.5" />)}
              </g>
            ))}
          </svg>
        )}
        {at !== null && (
          <Tip x={x(at)} width={width}>
            <strong>Over {at}</strong>
            {series.map((s) => {
              const score = scoreAfter(s, at), over = s.card.overRuns.find((o) => o.over === at);
              return over && score && <span key={s.innings}><i className={`s${s.innings}`} />{s.name} <b>{score.runs}/{score.wickets}</b> (+{over.runs}{over.wickets ? `, ${over.wickets}W` : ''})</span>;
            })}
          </Tip>
        )}
      </div>
    </section>
  );
}

export function OverBars({ card, max }: { card: InningsCard; max: number }) {
  const { ref, width } = useWidth();
  const [at, setAt] = useState<number | null>(null);
  const n = card.overRuns.length;
  const height = 190;
  const yTicks = ticks(Math.max(4, max), 4);
  const top = yTicks[yTicks.length - 1]!;
  const w = Math.max(0, width - M.left - M.right), h = height - M.top - M.bottom - 12;
  // Ten slots at least, so a new innings does not start with one huge bar.
  const band = w / Math.max(10, n), bar = Math.min(24, Math.max(2, band - 2));
  const x = (i: number) => M.left + band * (i + 0.5);
  const y = (runs: number) => M.top + 12 + h - (runs / top) * h;
  const every = band >= 18 ? 1 : band >= 10 ? 2 : 5;
  const picked = at === null ? null : card.overRuns[at];
  const move = (e: PointerEvent) => {
    const box = (e.currentTarget as Element).getBoundingClientRect();
    const i = Math.floor((e.clientX - box.left - M.left) / band);
    setAt(i >= 0 && i < n ? i : null);
  };
  return (
    <div className="plot" ref={ref} style={{ height }}>
      {width > 0 && (
        <svg width={width} height={height} role="img" tabIndex={0} data-testid="over-bars"
          aria-label={`Runs in each over: ${card.overRuns.map((o) => `over ${o.over}, ${plural(o.runs, 'run')}${o.wickets ? ` and ${plural(o.wickets, 'wicket')}` : ''}`).join('; ')}.`}
          onPointerMove={move} onPointerDown={move} onPointerLeave={(e: PointerEvent) => { if (e.pointerType === 'mouse') setAt(null); }}
          onBlur={() => setAt(null)} onKeyDown={keys(at, 0, n - 1, setAt)}>
          {yTicks.map((t) => <g key={t}><line className={t ? 'grid' : 'base'} x1={M.left} x2={width - M.right} y1={y(t)} y2={y(t)} /><text x={M.left - 6} y={y(t) + 4} textAnchor="end">{t}</text></g>)}
          <text className="axis" x={2} y={9}>Runs</text>
          <text className="axis" x={M.left + w / 2} y={height - 5} textAnchor="middle">Over</text>
          {card.overRuns.map((o, i) => {
            const tall = y(0) - y(o.runs), r = Math.min(4, tall, bar / 2), l = x(i) - bar / 2;
            return (
              <g key={o.over} className={at !== null && at !== i ? 'dim' : ''}>
                {tall > 0 && <path className={`bar s${card.innings}`} d={`M${l} ${y(0)}v${-(tall - r)}q0 ${-r} ${r} ${-r}h${bar - 2 * r}q${r} 0 ${r} ${r}v${tall - r}z`} />}
                {o.wickets > 0 && <><circle className="wicket" cx={x(i)} cy={y(o.runs) - 8} r={Math.min(4.5, band / 2)} />{o.wickets > 1 && <text className="count" x={x(i)} y={y(o.runs) - 15} textAnchor="middle">{o.wickets}</text>}</>}
                {o.over % every === 0 && <text x={x(i)} y={y(0) + 16} textAnchor="middle">{o.over}</text>}
              </g>
            );
          })}
        </svg>
      )}
      {picked && <Tip x={x(at!)} width={width}><strong>Over {picked.over}{picked.legalBalls < 6 ? ' (not completed)' : ''}</strong><span><b>{plural(picked.runs, 'run')}</b>{picked.wickets > 0 && <> · {plural(picked.wickets, 'wicket')}</>}</span></Tip>}
    </div>
  );
}
