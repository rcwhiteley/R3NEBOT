import { randomBytes } from 'node:crypto';

export type WeightedEntrant = { userId: string; weight: number };

// Exponential race: selecting the lowest keys is equivalent to drawing
// weighted winners one at a time without replacing a winning user.
export function drawWinners<T extends WeightedEntrant>(
  entrants: T[],
  requested: number,
  weighted: boolean,
): T[] {
  const count = Math.min(requested, entrants.length);
  if (count === 0) return [];
  if (count === entrants.length) return [...entrants];

  return entrants
    .map((entrant) => {
      const raw = randomBytes(6).readUIntBE(0, 6);
      const uniform = (raw + 0.5) / 2 ** 48;
      return {
        entrant,
        key: -Math.log(uniform) / (weighted ? entrant.weight : 1),
      };
    })
    .sort((a, b) => a.key - b.key)
    .slice(0, count)
    .map(({ entrant }) => entrant);
}

export function chanceOfWinning(
  entrants: WeightedEntrant[],
  userId: string,
  requested: number,
  weighted: boolean,
): { probability: number; estimated: boolean; firstPick: number } {
  const count = Math.min(requested, entrants.length);
  if (count === 0) return { probability: 0, estimated: false, firstPick: 0 };
  const mine = entrants.find((entrant) => entrant.userId === userId);
  if (!mine) return { probability: 0, estimated: false, firstPick: 0 };
  const totalWeight = entrants.reduce((sum, entrant) => sum + (weighted ? entrant.weight : 1), 0);
  const firstPick = (weighted ? mine.weight : 1) / totalWeight;
  if (count === entrants.length) return { probability: 1, estimated: false, firstPick };
  if (!weighted) return { probability: count / entrants.length, estimated: false, firstPick };
  if (count === 1) return { probability: firstPick, estimated: false, firstPick };

  // The inclusion probability for several weighted winners has no simple
  // weight/sum formula. Simulate the same race to show an honest estimate.
  const trials = Math.max(400, Math.min(4000, Math.floor(300_000 / entrants.length)));
  let wins = 0;
  for (let trial = 0; trial < trials; trial++) {
    const keys = entrants.map((entrant) => ({
      userId: entrant.userId,
      key: -Math.log(1 - Math.random()) / entrant.weight,
    }));
    keys.sort((a, b) => a.key - b.key);
    if (keys.slice(0, count).some((entrant) => entrant.userId === userId)) wins++;
  }
  return { probability: wins / trials, estimated: true, firstPick };
}
