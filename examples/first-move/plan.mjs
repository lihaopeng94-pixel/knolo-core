// SPDX-License-Identifier: Apache-2.0
// First Move — all seven files are original work released under Apache-2.0.
// AI disclosure: AI assisted with the planner, examples, cards and tests.

const tables = ['A', 'B', 'C'];

function requireThat(condition, message) {
  if (!condition) throw new TypeError(message);
}

function record(value, fields, name) {
  requireThat(value !== null && typeof value === 'object' &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value)),
    `${name} must be a plain object`);
  for (const key of fields) {
    requireThat(Object.hasOwn(value, key), `${name}.${key} is required`);
  }
  for (const key of Reflect.ownKeys(value)) {
    requireThat(fields.includes(key), `${name} has unexpected field ${String(key)}`);
  }
}

function list(value, min, max, name) {
  const length = min === max ? `${min}` : `${min} to ${max}`;
  requireThat(Array.isArray(value) && value.length >= min && value.length <= max,
    `${name} must be an array of ${length} entries`);
  for (let i = 0; i < value.length; i++) {
    requireThat(Object.hasOwn(value, i), `${name}[${i}] is missing`);
  }
  requireThat(Reflect.ownKeys(value).length === value.length + 1,
    `${name} has extra fields`);
}

function integer(value, min, max, name) {
  requireThat(Number.isSafeInteger(value) && value >= min && value <= max,
    `${name} must be a safe integer from ${min} to ${max}`);
}

function prepare(job) {
  record(job, ['capacity', 'fixed', 'groups', 'late'], 'job');
  const { capacity, fixed, groups, late } = job;
  list(capacity, 3, 3, 'capacity');
  list(fixed, 3, 3, 'fixed');
  list(groups, 0, 6, 'groups');
  integer(late, 1, 12, 'late');

  const room = capacity.map((limit, i) => {
    integer(limit, 1, 12, `capacity[${i}]`);
    integer(fixed[i], 0, limit, `fixed[${i}]`);
    return limit - fixed[i];
  });
  const free = room.slice();
  const ids = new Set();
  const parties = groups.map((group, i) => {
    const name = `groups[${i}]`;
    record(group, ['id', 'size', 'at', 'ok'], name);
    const { id, size, at, ok } = group;
    requireThat(typeof id === 'string' && /^[A-Z]{1,4}$/.test(id),
      `${name}.id must contain one to four uppercase English letters`);
    requireThat(!ids.has(id), `Duplicate group id ${id}`);
    ids.add(id);
    integer(size, 1, 12, `${name}.size`);
    const start = tables.indexOf(at);
    requireThat(start !== -1, `${name}.at must be A, B or C`);
    requireThat(ok === true || ok === false || ok === null,
      `${name}.ok must be true, false or null`);
    free[start] -= size;
    requireThat(free[start] >= 0, `Table ${at} starts over capacity`);
    return { id, size, start, ok };
  });
  requireThat(parties.filter(p => p.ok === null).length <= 1,
    'At most one group may have unknown permission');
  parties.sort((a, b) => a.id < b.id ? -1 : 1);
  return { parties, room, free, late };
}

function search({ parties, free, late }, assumeYes) {
  const at = parties.map(p => p.start);
  const seats = free.slice();
  const moves = [];
  const seen = new Set();
  let best = null;

  function visit(changed) {
    // A party away from its starting table has used its one move.
    // Positions therefore determine remaining moves, vacancies and cost.
    const key = at.join('');
    if (seen.has(key)) return;
    seen.add(key);

    const table = seats.findIndex(n => n >= late);
    if (table !== -1) {
      if (!best || changed < best.changed ||
          (changed === best.changed && moves.length < best.moves.length)) {
        best = { kind: 'SEAT', moves: moves.slice(), table: tables[table], changed };
      }
      return;
    }

    // Depth-first traversal visits equal-cost ties in English order.
    for (const [i, p] of parties.entries()) {
      if (at[i] !== p.start || p.ok === false || (p.ok === null && !assumeYes)) continue;
      for (let to = 0; to < 3; to++) {
        if (to === p.start || seats[to] < p.size) continue;
        at[i] = to;
        seats[p.start] += p.size;
        seats[to] -= p.size;
        moves.push({ id: p.id, from: tables[p.start], to: tables[to] });
        visit(changed + p.size);
        moves.pop();
        seats[to] += p.size;
        seats[p.start] -= p.size;
        at[i] = p.start;
      }
    }
  }

  visit(0);
  return best;
}

// A witness describes final occupancy only. No move order is implied.
function witness({ parties, room, late }) {
  function place(i, remaining) {
    if (i === parties.length) return [];
    const p = parties[i];
    for (let to = 0; to < 3; to++) {
      if (p.ok === false && to !== p.start) continue;
      if (remaining[to] < p.size) continue;
      const next = remaining.slice();
      next[to] -= p.size;
      const rest = place(i + 1, next);
      if (rest) return [{ id: p.id, to: tables[to] }, ...rest];
    }
    return null;
  }

  for (let t = 0; t < 3; t++) {
    if (room[t] < late) continue;
    const remaining = room.slice();
    remaining[t] -= late;
    const layout = place(0, remaining);
    if (layout) return { kind: 'WAIT', layout, table: tables[t] };
  }
  return { kind: 'NO_FIT' };
}

export function plan(job) {
  const state = prepare(job);
  const current = search(state, false);
  if (current) return current;

  const pending = state.parties.find(p => p.ok === null);
  if (pending && search(state, true)) return { kind: 'ASK', id: pending.id };
  return witness(state);
}
