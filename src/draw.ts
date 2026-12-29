import { randomInt } from 'node:crypto';

export type WeightedEntrant = { userId: string; weight: number };

const TICKET_SCALE = 10;
const MAX_RANDOM_RANGE = 2 ** 48;

function ticketsFor(entrant: WeightedEntrant, weighted: boolean): number {
  const tickets = (weighted ? entrant.weight : 1) * TICKET_SCALE;
  if (!Number.isSafeInteger(tickets) || tickets <= 0) throw new RangeError('El peso debe ser un entero positivo.');
  return tickets;
}

function totalTickets(entrants: WeightedEntrant[], weighted: boolean): number {
  const total = entrants.reduce((sum, entrant) => sum + ticketsFor(entrant, weighted), 0);
  if (!Number.isSafeInteger(total) || total >= MAX_RANDOM_RANGE) throw new RangeError('El peso total supera el rango permitido.');
  return total;
}

export function drawWinners<T extends WeightedEntrant>(
  entrants: T[],
  requested: number,
  weighted: boolean,
  randomNumber: (max: number) => number = randomInt,
): T[] {
  const count = Math.min(requested, entrants.length);
  if (count === 0) return [];
  if (count === entrants.length) return [...entrants];

  const remaining = [...entrants];
  const selected: T[] = [];
  for (let winner = 0; winner < count; winner++) {
    const total = totalTickets(remaining, weighted);
    const ticket = randomNumber(total);
    if (!Number.isSafeInteger(ticket) || ticket < 0 || ticket >= total) throw new RangeError('El número sorteado está fuera del rango.');
    let cumulative = 0;
    const index = remaining.findIndex((entrant) => {
      cumulative += ticketsFor(entrant, weighted);
      return ticket < cumulative;
    });
    if (index < 0) throw new RangeError('El número sorteado está fuera del rango.');
    selected.push(remaining.splice(index, 1)[0]!);
  }
  return selected;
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
  // weight/sum formula. This race has the same weighted-without-replacement
  // distribution as the sequential roulette used for the real draw.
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
