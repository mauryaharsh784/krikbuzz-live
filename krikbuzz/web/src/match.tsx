import { useState } from 'react';
import { buildCards, rate, type InningsCard } from '../../shared/scorecard.ts';
import type { Ball, MatchDetail, Summary } from '../../shared/types.ts';
import { Chip, Empty, Tabs } from './ui.tsx';
import { OverBars, Worm } from './charts.tsx';

function Crest({id}:{id:string}) {
  const king = id === 'hbk';
  return <svg aria-hidden="true" width="34" height="38" viewBox="0 0 36 40">
    <path d="M2 6L18 1 34 6V22Q31 32 18 39Q5 32 2 22Z" fill={king?'#ffd16b':'#99d8ff'}/>
    <path d="M5 8L18 4 31 8V21Q29 29 18 35Q7 29 5 21Z" fill={king?'#57351b':'#12397a'}/>
    <path fill={king?'#ffd16b':'#b6ecff'} d={king?'M8 13L14 17 18 10 22 17 28 13 25 23H11ZM12 25H24L18 29Z':'M7 11L27 13 29 17 23 16 14 29 16 21 10 18 17 18Z'}/>
  </svg>;
}

const teamOf = (m: MatchDetail, id: string) => m.teams.find((t) => t.id === id)!;

export function Scoreboard({ match, balls }: { match: MatchDetail; balls: Ball[] }) {
  const cards = buildCards(balls);
  const last = balls[balls.length - 1];
  const card = cards[cards.length - 1];
  if (!last || !card) {
    return (
      <section className="board" aria-label="Scoreboard">
        <p className="board-meta">Match {match.cycle} is about to start</p>
        <h1 className="versus">{match.teams[0].name} <span>v</span> {match.teams[1].name}</h1>
        {match.lastResult && <p className="result">Last result: {match.lastResult}</p>}
      </section>
    );
  }
  const batting = teamOf(match, card.battingTeam);
  const other = match.teams.find((t) => t.id !== batting.id)!;
  const first = card.innings === 2 ? cards[0] : null;
  const total = match.oversPerInnings * 6;
  const need = card.target === null ? 0 : Math.max(0, card.target - card.runs);
  const left = total - card.legalBalls;
  const bowler = card.bowlers.find((b) => b.id === last.bowler.id)!;
  const crease = last.crease.map((p) => card.batters.find((b) => b.id === p.id) ?? { id: p.id, name: p.name, runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0 });
  const current = balls.filter(b => b.innings === card.innings && b.over === last.over);
  const event = last.wicket ? 'Wicket' : last.runsBat === 6 ? 'Six' : last.runsBat === 4 ? 'Four' : '';
  const status = last.cycleResult ?? (last.inningsComplete ? 'Innings break' : card.target !== null ? `${batting.short} need ${need} from ${left} balls` : `${batting.name} batting first`);
  return (
    <section className="board" aria-label="Scoreboard">
      <div className="board-score">
        <p className="board-meta"><span className="live-dot" /> Simulation {last.cycle}　 /　 {match.oversPerInnings} overs　 /　 Innings {card.innings}</p>
        <h1 className="team-name"><Crest id={batting.id}/>{batting.name} <small>vs {other.short}</small></h1>
        <p className="score" data-testid="score">
          <span key={`${card.runs}-${card.wickets}`} className="score-main">{card.runs}<i>/</i>{card.wickets}</span>
          <span className="score-overs" data-testid="overs">{card.overs} <small>ov</small></span>
          {event && <strong key={last.seq} className={`flash ${event}`}>{event}</strong>}
        </p>
        <p className={`status ${last.cycleResult ? 'result' : ''}`}>{status}</p>
        <dl className="rates">
          <div><dt>Run rate</dt><dd>{card.runRate.toFixed(2)}</dd></div>
          {card.target === null && <div><dt>At this rate</dt><dd>{last.inningsComplete || !card.legalBalls ? '—' : Math.round(card.runRate*match.oversPerInnings)}</dd></div>}
          {card.target !== null && <div><dt>Target</dt><dd>{card.target}</dd></div>}
          {card.target !== null && left > 0 && <div><dt>Required</dt><dd>{rate(need, left).toFixed(2)}</dd></div>}
          <div><dt>{other.short}</dt><dd>{first ? `${first.runs}/${first.wickets}` : 'Yet to bat'}</dd></div>
        </dl>
        <progress max={total} value={card.legalBalls} aria-label={`${card.legalBalls} of ${total} balls bowled`} />
      </div>
      <div className="board-players">
        <div className="pair">Partnership <b>{card.partnership.runs} <small>({card.partnership.balls})</small></b><span>{card.fours} {card.fours===1?'four':'fours'}　 {card.sixes} {card.sixes===1?'six':'sixes'}</span></div>
        <table className="mini">
          <thead><tr><th scope="col">Batter</th><th scope="col">R</th><th scope="col">B</th><th scope="col">4s</th><th scope="col">6s</th><th scope="col">SR</th></tr></thead>
          <tbody>{crease.map((b, i) => (
            <tr key={b.id}><th scope="row">{b.name}{i === 0 && !last.inningsComplete && <span className="strike" title="On strike"> *<span className="sr">on strike</span></span>}</th><td><b>{b.runs}</b></td><td>{b.balls}</td><td>{b.fours}</td><td>{b.sixes}</td><td>{b.strikeRate.toFixed(0)}</td></tr>
          ))}</tbody>
        </table>
        <table className="mini">
          <thead><tr><th scope="col">Bowler</th><th scope="col">O</th><th scope="col">M</th><th scope="col">R</th><th scope="col">W</th><th scope="col">Econ</th></tr></thead>
          <tbody><tr><th scope="row">{bowler.name}</th><td>{bowler.overs}</td><td>{bowler.maidens}</td><td>{bowler.runs}</td><td><b>{bowler.wickets}</b></td><td>{bowler.economy.toFixed(1)}</td></tr></tbody>
        </table>
      </div>
      <div className="recent" aria-label="Recent deliveries">
        <strong>Over {last.over}</strong>
        <div className="deliveries">{current.map(b=><Chip key={b.seq} ball={b}/>)}
          {!last.inningsComplete && Array.from({length:6-current.filter(b=>b.legal).length},(_,i)=><i key={'slot'+i}/>)}
        </div>
        <b>{card.overRuns.at(-1)?.runs ?? 0} {card.overRuns.at(-1)?.runs===1?'run':'runs'}</b>
      </div>
      <p className="sr" aria-live="polite">{last.wicket || last.runsBat >= 4 || last.inningsComplete ? `${last.description} Score ${card.runs} for ${card.wickets}.` : ''}</p>
    </section>
  );
}

const OverEnd = ({ ball, over }: { ball: Ball; over: { runs: number; wickets: number } | undefined }) => (
  <p className="over-end"><b>End of over {ball.over}</b>{over && <span>{over.runs} {over.runs === 1 ? 'run' : 'runs'}{over.wickets > 0 && `, ${over.wickets} ${over.wickets === 1 ? 'wicket' : 'wickets'}`}</span>}<strong>{ball.score.runs}/{ball.score.wickets}</strong></p>
);

export function Feed({ balls }: { balls: Ball[] }) {
  const [count, setCount] = useState(40);
  if (!balls.length) return <Empty title="Waiting for the first ball" hint="Deliveries appear here as they are bowled." />;
  const shown = balls.slice(-count).reverse();
  const overs = new Map(buildCards(balls).flatMap((c) => c.overRuns.map((o) => [`${c.innings}-${o.over}`, o] as const)));
  return (
    <>
      <ol className="feed" data-testid="feed">
        {shown.map((b) => (
          <li key={b.seq} data-seq={b.seq} className={b.wicket ? 'is-wicket' : b.runsBat >= 4 ? 'boundary' : ''}>
            <span className="feed-over">{b.over - 1}.{b.score.legalBalls - (b.over - 1) * 6}</span>
            <Chip ball={b} />
            <div>
              <p>{b.commentary ?? b.description}</p>
              {b.commentary && <small className="fact"><span className="ai-tag">AI</span> {b.description}</small>}
              {b.wicket && <small className="dismissal">Wicket {b.score.wickets} · {b.score.runs}/{b.score.wickets}</small>}
            </div>
            {b.legal && b.score.legalBalls % 6 === 0 && <OverEnd ball={b} over={overs.get(`${b.innings}-${b.over}`)} />}
            {b.inningsComplete && <p className="over-end final"><b>{b.cycleResult ?? 'End of innings'}</b><span>{b.score.runs}/{b.score.wickets} ({b.score.overs} ov)</span></p>}
          </li>
        ))}
      </ol>
      {balls.length > count && <button className="btn ghost wide" onClick={() => setCount(count + 60)}>Show earlier deliveries</button>}
    </>
  );
}

function Card({ card, match }: { card: InningsCard; match: MatchDetail }) {
  return (
    <section className="innings">
      <h3>{teamOf(match, card.battingTeam).name} <span>{card.runs}/{card.wickets} ({card.overs} ov)</span></h3>
      <table>
        <thead><tr><th scope="col">Batter</th><th scope="col">R</th><th scope="col">B</th><th scope="col" className="opt">4s</th><th scope="col" className="opt">6s</th><th scope="col">SR</th></tr></thead>
        <tbody>{card.batters.map((b) => (
          <tr key={b.id}><th scope="row">{b.name}<small>{b.out ?? 'not out'}</small></th><td><b>{b.runs}</b></td><td>{b.balls}</td><td className="opt">{b.fours}</td><td className="opt">{b.sixes}</td><td>{b.strikeRate.toFixed(0)}</td></tr>
        ))}</tbody>
      </table>
      <p className="extras">Extras {card.extras.total} (wides {card.extras.wides}, no-balls {card.extras.noballs})</p>
      <table>
        <thead><tr><th scope="col">Bowler</th><th scope="col">O</th><th scope="col" className="opt">M</th><th scope="col">R</th><th scope="col">W</th><th scope="col">Econ</th></tr></thead>
        <tbody>{card.bowlers.map((b) => (
          <tr key={b.id}><th scope="row">{b.name}</th><td>{b.overs}</td><td className="opt">{b.maidens}</td><td>{b.runs}</td><td><b>{b.wickets}</b></td><td>{b.economy.toFixed(1)}</td></tr>
        ))}</tbody>
      </table>
      {card.fallOfWickets.length > 0 && <p className="extras">Fall of wickets: {card.fallOfWickets.map((f) => `${f.wicket}-${f.runs} (${f.player}, ${f.overs})`).join(', ')}</p>}
    </section>
  );
}

function Stats({ cards, match, balls }: { cards: InningsCard[]; match: MatchDetail; balls: Ball[] }) {
  const max = Math.max(1, ...cards.flatMap((c) => c.overRuns.map((o) => o.runs)));
  const series = cards.map((c) => ({ innings: c.innings, name: teamOf(match, c.battingTeam).short, card: c, balls: balls.filter((b) => b.innings === c.innings) }));
  return (
    <>
      <Worm series={series} overs={match.oversPerInnings} />
      {cards.map((c) => (
        <section className="innings" key={c.innings}>
          <h3>{teamOf(match, c.battingTeam).name} <span>runs per over</span></h3>
          <OverBars card={c} max={max} />
          <div className="split" aria-hidden="true">{[c.fours*4,c.sixes*6,c.extras.total,Math.max(0,c.runs-c.fours*4-c.sixes*6-c.extras.total)].map((n,i)=><i key={i} style={{flex:n}} />)}</div>
          <p className="legend">Boundary runs · {c.fours*4+c.sixes*6} of {c.runs} ({c.runs ? Math.round(100*(c.fours*4+c.sixes*6)/c.runs) : 0}%)</p>
          <dl className="rates">
            <div><dt>Fours</dt><dd>{c.fours}</dd></div><div><dt>Sixes</dt><dd>{c.sixes}</dd></div>
            <div><dt>Extras</dt><dd>{c.extras.total}</dd></div><div><dt>Partnership</dt><dd>{c.partnership.runs} ({c.partnership.balls})</dd></div>
          </dl>
        </section>
      ))}
      <details className="table-view">
        <summary>View the charts as a table</summary>
        <table>
          <thead><tr><th scope="col">Over</th><th scope="col">Runs</th><th scope="col">Wickets</th><th scope="col">Total</th></tr></thead>
          {cards.map((c) => { let total = 0; return (
            <tbody key={c.innings}>
              <tr><th scope="rowgroup" colSpan={4}>{teamOf(match, c.battingTeam).name}</th></tr>
              {c.overRuns.map((o) => { total += o.runs; return <tr key={o.over}><td>{o.over}{o.legalBalls < 6 ? '*' : ''}</td><td>{o.runs}</td><td>{o.wickets}</td><td>{total}</td></tr>; })}
            </tbody>); })}
        </table>
        <p className="extras">* over not completed</p>
      </details>
    </>
  );
}

export function MatchTabs({ match, balls, summaries }: { match: MatchDetail; balls: Ball[]; summaries: Summary[] }) {
  // The final innings ends seconds before the next match starts, so its highlights stay on, labelled.
  const current = summaries.filter((s) => s.cycle === match.cycle);
  const shown = current[0] ?? summaries[0];
  const [tab, setTab] = useState<'feed' | 'card' | 'stats'>('feed');
  const cards = buildCards(balls);
  return (
    <section className="panel">
      <Tabs id="match" label="Match views" value={tab} onChange={setTab} items={[['feed', 'Commentary'], ['card', 'Scorecard'], ['stats', 'Statistics']]} />
      <div role="tabpanel" aria-labelledby={`match-${tab}`} className="panel-body">
        {shown && tab !== 'card' && (
          <details className="summary">
            <summary>{current.length ? 'Highlights' : 'Previous match'}: match {shown.cycle}, innings {shown.innings}</summary>
            <ul>{shown.highlights.map((h) => <li key={h}>{h}</li>)}</ul>
            <small>{shown.source === 'ai' ? 'AI-worded from verified facts' : 'Computed from the ball record'}</small>
          </details>
        )}
        {tab === 'feed' && <Feed balls={balls} />}
        {tab === 'card' && (cards.length ? [...cards].reverse().map((c) => <Card key={c.innings} card={c} match={match} />) : <Empty title="No scorecard yet" />)}
        {tab === 'stats' && (cards.length ? <Stats cards={cards} match={match} balls={balls} /> : <Empty title="No statistics yet" />)}
      </div>
    </section>
  );
}
