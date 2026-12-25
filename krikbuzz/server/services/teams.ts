import type { Team } from '../../shared/types.ts';

// Entirely fictional sides: the demo feed is a simulation, not real cricket.
const squad = (prefix: string, names: string[]) => names.map((name, i) => ({ id: `${prefix}${i + 1}`, name }));
export const DEMO_TEAMS: [Team, Team] = [
  { id: 'hbk', name: 'Harbour Kings', short: 'HBK', players: squad('h', ['Arun Mehta', 'Dev Kapoor', 'Ishan Rao', 'Kabir Sen', 'Neel Varma', 'Rohan Iyer', 'Sameer Khan', 'Tarun Das', 'Vikram Nair', 'Yash Pillai', 'Zubin Shah']) },
  { id: 'hfa', name: 'Highland Falcons', short: 'HFA', players: squad('f', ['Liam Archer', 'Noah Brooks', 'Owen Carter', 'Finn Dawson', 'Jude Ellis', 'Reid Foster', 'Cole Grant', 'Miles Hayes', 'Seth Irwin', 'Theo Jarvis', 'Wade Keller']) },
];
