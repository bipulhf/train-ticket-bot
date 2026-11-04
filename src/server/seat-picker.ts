// Seat selection: adjacent seats first, then same row, then same coach, then
// anything. The coach pick sets the order coaches are tried in; the seat pick
// ranks seats inside each of those steps, so seats stay together when they can.
// Layout rows have 6 cells with the aisle at index 3 (3+2 seating); cells without
// a seat number are gaps.
import type { CoachLayout, CoachPick, SeatCandidate, SeatPick } from '../shared/protocol.js';

interface FreeSeat extends SeatCandidate { row: number; col: number; segment: number; window: boolean; aisle: boolean; rowsFromMiddle: number }

export interface PickOptions {
  coachPick?: CoachPick | undefined;
  seatPick?: SeatPick | undefined;
  /** Coach names in order, for coachPick "mine", e.g. ["CHA", "UMA"]. */
  myCoaches?: string[] | undefined;
}

function freeSeats(layout: CoachLayout[]): Map<string, FreeSeat[]> {
  const byCoach = new Map<string, FreeSeat[]>();
  for (const coach of layout) {
    const list: FreeSeat[] = [];
    coach.rows.forEach((row, ri) => {
      let segment = 0;
      const first = row.findIndex((c) => c.seatNumber);
      const last = row.findLastIndex((c) => c.seatNumber);
      const rowsFromMiddle = Math.abs(ri - (coach.rows.length - 1) / 2);
      row.forEach((cell, ci) => {
        if (!cell.seatNumber) { segment++; return; }
        if (!cell.available || cell.hidden) return;
        const aisle = (ci > first && !row[ci - 1]?.seatNumber) || (ci < last && !row[ci + 1]?.seatNumber);
        list.push({ floor: coach.floor, floorName: coach.floorName, seatNumber: cell.seatNumber, ticketId: cell.ticketId, row: ri, col: ci, segment, window: ci === first || ci === last, aisle, rowsFromMiddle });
      });
    });
    byCoach.set(coach.floorName, list);
  }
  return byCoach;
}

/** Runs of `n` seats that sit side by side in one row segment. */
function adjacentRuns(seats: FreeSeat[], n: number): FreeSeat[][] {
  const runs: FreeSeat[][] = [];
  const rows = new Map<string, FreeSeat[]>();
  for (const s of seats) {
    const k = `${s.row}:${s.segment}`;
    const arr = rows.get(k) ?? [];
    arr.push(s);
    rows.set(k, arr);
  }
  for (const arr of rows.values()) {
    arr.sort((a, b) => a.col - b.col);
    for (let i = 0; i + n <= arr.length; i++) {
      const slice = arr.slice(i, i + n);
      const contiguous = slice.every((s, j) => j === 0 || s.col === (slice[j - 1]?.col ?? -9) + 1);
      if (contiguous) runs.push(slice);
    }
  }
  return runs;
}

function sameRowGroups(seats: FreeSeat[], n: number): FreeSeat[][] {
  const rows = new Map<number, FreeSeat[]>();
  for (const s of seats) { const arr = rows.get(s.row) ?? []; arr.push(s); rows.set(s.row, arr); }
  return [...rows.values()].filter((arr) => arr.length >= n).map((arr) => arr.sort((a, b) => a.col - b.col).slice(0, n));
}

/** Lower is better. Seats of a group count together, so a pair next to the window beats one that is not. */
function seatRank(group: FreeSeat[], pick: SeatPick): number {
  switch (pick) {
    case 'together': return 0;
    case 'window': return -group.filter((s) => s.window).length;
    case 'aisle': return -group.filter((s) => s.aisle).length;
    case 'middle-rows': return Math.max(...group.map((s) => s.rowsFromMiddle));
  }
}

/** Coaches in the order to try them. Each pass is exhausted, scattered seats included, before the next one starts. */
function coachPasses(names: string[], byCoach: Map<string, FreeSeat[]>, opts: PickOptions): string[][] {
  const free = (name: string) => byCoach.get(name)?.length ?? 0;
  const n = names.length;
  const middle = (n - 1) / 2;
  // Middle coaches first (quieter ride, away from the engine and the brake van);
  // the first and last coach are tried only when the middle ones cannot fill the request.
  const orderBy = (list: string[]) => list.sort((a, b) => {
    const da = Math.abs(names.indexOf(a) - middle), db = Math.abs(names.indexOf(b) - middle);
    if (da !== db) return da - db;
    return free(b) - free(a);
  });
  const isEnd = (name: string) => n > 2 && (names.indexOf(name) === 0 || names.indexOf(name) === n - 1);
  const middleFirst = [orderBy(names.filter((c) => !isEnd(c))), orderBy(names.filter(isEnd))];
  switch (opts.coachPick ?? 'middle') {
    case 'middle': return middleFirst;
    case 'most-free': return [[...names].sort((a, b) => free(b) - free(a))];
    case 'listed': return [names];
    case 'mine': {
      const mine = (opts.myCoaches ?? []).flatMap((m) => names.filter((name) => name.toUpperCase() === m.toUpperCase()));
      return [mine, ...middleFirst.map((pass) => pass.filter((c) => !mine.includes(c)))];
    }
  }
}

/**
 * Ordered candidate list. The first `want` entries are the best group; the
 * rest are fallbacks so the click loop can continue after a lost race.
 */
export function pickCandidates(layout: CoachLayout[], want: number, opts: PickOptions = {}): SeatCandidate[] {
  const byCoach = freeSeats(layout);
  const names = layout.map((c) => c.floorName);
  const passes = coachPasses(names, byCoach, opts);
  const pick = opts.seatPick ?? 'together';

  const out: SeatCandidate[] = [];
  const seen = new Set<number>();
  const push = (s: SeatCandidate) => { if (!seen.has(s.ticketId)) { seen.add(s.ticketId); out.push({ floor: s.floor, floorName: s.floorName, seatNumber: s.seatNumber, ticketId: s.ticketId }); } };
  const limit = want * 4;

  for (const coachOrder of passes) {
    // Tier 1: adjacent run in one coach. Tier 2: same row across the aisle.
    for (const tier of [adjacentRuns, sameRowGroups]) {
      for (const coach of coachOrder) {
        const groups = tier(byCoach.get(coach) ?? [], want).sort((a, b) => seatRank(a, pick) - seatRank(b, pick) || (a[0]?.row ?? 0) - (b[0]?.row ?? 0));
        for (const g of groups) g.forEach(push);
        if (out.length >= limit) return out.slice(0, limit);
      }
    }
    // Tier 3: any free seats, coach by coach, lowest rows first.
    for (const coach of coachOrder) {
      for (const s of (byCoach.get(coach) ?? []).sort((a, b) => seatRank([a], pick) - seatRank([b], pick) || a.row - b.row || a.col - b.col)) push(s);
      if (out.length >= limit) return out.slice(0, limit);
    }
  }
  return out.slice(0, Math.max(limit, want));
}

export function countFree(layout: CoachLayout[]): number {
  let n = 0;
  for (const list of freeSeats(layout).values()) n += list.length;
  return n;
}
