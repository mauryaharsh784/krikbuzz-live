// Guards on model output. These are word-level checks: they stop invented numbers, names
// and common embellishments, not every possible false phrasing.
import type { Ball } from '../../shared/types.ts';

const WORDS: Record<string, string> = { zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', eleven: '11', twelve: '12', twenty: '20', thirty: '30', forty: '40', fifty: '50', hundred: '100' };

export function numbersIn(text: string): string[] {
  const digits = text.match(/\d+(\.\d+)?/g) ?? [];
  const words = (text.toLowerCase().match(/[a-z]+/g) ?? []).filter((w) => w in WORDS).map((w) => WORDS[w]!);
  return [...digits, ...words];
}

export const numbersSupported = (output: string, source: string): boolean => {
  const allowed = new Set(numbersIn(source));
  return numbersIn(output).every((n) => allowed.has(n));
};

/** A rewording must keep the highlight's figures in order, its player, and its meaning. */
export function validHighlight(text: unknown, source: string, allNames: string[]): text is string {
  if (typeof text !== 'string' || text.length < 8 || text.length > 180 || /[\n<>{}]/.test(text) || !numbersSupported(text, source)) return false;
  const digits = (t: string) => (t.match(/\d+(?:\.\d+)?/g) ?? []).join('|');
  if (digits(text) !== digits(source)) return false;
  if (allNames.some((n) => source.includes(n) !== text.includes(n))) return false;
  if (/most expensive/.test(source)) return /expensive|costl|most runs/i.test(text) && !/cheap|economical|least|tight/i.test(text);
  if (/top-scored/.test(source)) return !/bowl|wicket/i.test(text);
  return !/top[- ]scor|batt(ed|ing)/i.test(text);
}

const EMBELLISH = /\b(cover|covers|mid-?wicket|mid-?on|mid-?off|square|fine leg|third man|long[- ](on|off)|point|gully|slips?|drives?|driven|pulls?|pulled|sweeps?|swept|hooks?|cuts?|lofts?|lofted|edged?|yorker|bouncer|swing(ing)?|spin(ning)?|crowd|roars?|cheers?|stadium|stands|kmph|km\/h|mph|pace|speed|record|career|century|fielder|dives?|diving|rope|leg side|off side|over the)\b/i;

export function validCommentary(text: string, ball: Ball, allNames: string[]): boolean {
  if (text.length < 8 || text.length > 160 || /[\n<>{}]/.test(text) || EMBELLISH.test(text)) return false;
  // Only this ball's runs: allowing over or score figures would let "one run" pass in over 1.
  const facts = [ball.runsBat, ball.extras, ball.runsBat + ball.extras].join(' ');
  if (!numbersSupported(text, facts)) return false;
  const involved = [ball.striker, ball.bowler, ball.wicket?.player].filter(Boolean).flatMap((p) => p!.name.split(' '));
  const others = allNames.flatMap((n) => n.split(' ')).filter((part) => !involved.includes(part));
  if (others.some((part) => new RegExp(`\\b${part}\\b`, 'i').test(text))) return false;
  const lower = text.toLowerCase();
  const names = (p: { name: string }) => p.name.toLowerCase().split(' ').join('|');
  if (new RegExp(`\\b(${names(ball.striker)})\\s+(bowls|delivers|sends|to\\s+(${names(ball.bowler)}))\\b`).test(lower)) return false;
  if (new RegExp(`\\b(${names(ball.bowler)})\\s+(runs|hits|scores|smashes|strikes|takes (a|one|two|three))\\b`).test(lower)) return false;
  const total = ball.runsBat + ball.extras;
  if (/\b(dot( ball)?|no runs?|scoreless)\b/.test(lower) && total !== 0) return false;
  if (/\bsingles?\b/.test(lower) && total !== 1) return false;
  if (/\b(couple|brace|double)\b/.test(lower) && total !== 2) return false;
  if (ball.wicket) {
    const kinds: [string, RegExp][] = [['caught', /\bcaught\b|\bcatch\b/], ['lbw', /\blbw\b|leg before/], ['run_out', /\brun[- ]out\b/], ['stumped', /\bstump(ed|ing)\b/], ['bowled', /\bbowled\b(?! by)/]];
    if (kinds.some(([kind, re]) => kind !== ball.wicket!.type && re.test(lower))) return false;
  }
  if (/\bwicket\b|\bout\b|\bdismiss|\bbowled\b|\bcaught\b|\blbw\b/.test(lower) && !ball.wicket) return false;
  if (ball.wicket && !/wicket|out|dismiss|bowled|caught|lbw|gone|falls/.test(lower)) return false;
  if (/\bsix(es)?\b|\bmaximum\b/.test(lower) && ball.runsBat !== 6) return false;
  if (/\bfour\b|\bboundary\b/.test(lower) && ball.runsBat !== 4) return false;
  if (/\bwide\b/.test(lower) && ball.extraType !== 'wide') return false;
  if (/\bno[- ]ball\b/.test(lower) && ball.extraType !== 'noball') return false;
  return true;
}
