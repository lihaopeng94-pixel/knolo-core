// SPDX-License-Identifier: Apache-2.0
// First Move — run with node --test test.mjs on Node.js 22 or later.
// These tests were prepared without executing Node during authoring.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { plan } from './plan.mjs';

const examples = JSON.parse(readFileSync(new URL('./examples.json', import.meta.url), 'utf8'));
const tables = ['A', 'B', 'C'];
const sum = values => values.reduce((a, b) => a + b, 0);
const party = (id, size, at, ok = true) => ({ id, size, at, ok });
const job = (capacity, groups, late, fixed = [0, 0, 0]) => ({ capacity, fixed, groups, late });
const move = (id, from, to) => ({ id, from, to });
const seat = (table, changed, ...moves) => ({ kind: 'SEAT', moves, table, changed });

function index(table) {
  assert.ok(tables.includes(table), `Invalid table ${table}`);
  return tables.indexOf(table);
}

function occupancy(input) {
  const counts = input.fixed.slice();
  for (const p of input.groups) counts[index(p.at)] += p.size;
  return counts;
}

function checkCounts(input, counts, expected) {
  assert.equal(sum(counts), expected, 'Guests must be conserved');
  counts.forEach((n, i) => {
    assert.ok(n >= input.fixed[i] && n <= input.capacity[i], `Invalid occupancy at ${tables[i]}`);
  });
}

// Replay the instructions against a separate headcount ledger.
function replay(input, result) {
  const counts = occupancy(input);
  const total = sum(input.fixed) + sum(input.groups.map(p => p.size));
  const moved = new Set();
  let changed = 0;
  checkCounts(input, counts, total);
  for (const step of result.moves) {
    const p = input.groups.find(g => g.id === step.id);
    assert.ok(p);
    assert.equal(p.ok, true);
    assert.ok(!moved.has(p.id));
    assert.equal(step.from, p.at);
    assert.notEqual(step.from, step.to);
    const from = index(step.from);
    const to = index(step.to);
    assert.ok(counts[to] + p.size <= input.capacity[to], 'Destination must already have room');
    counts[from] -= p.size;
    counts[to] += p.size;
    moved.add(p.id);
    changed += p.size;
    checkCounts(input, counts, total);
  }
  assert.equal(result.changed, changed);
  counts[index(result.table)] += input.late;
  checkCounts(input, counts, total + input.late);
}

function checkWitness(input, result) {
  assert.deepEqual(Object.keys(result).sort(), ['kind', 'layout', 'table']);
  const counts = input.fixed.slice();
  const remaining = new Map(input.groups.map(p => [p.id, p]));
  for (const entry of result.layout) {
    assert.deepEqual(Object.keys(entry).sort(), ['id', 'to']);
    const p = remaining.get(entry.id);
    assert.ok(p, 'Every group must appear exactly once');
    if (p.ok === false) assert.equal(entry.to, p.at);
    counts[index(entry.to)] += p.size;
    remaining.delete(entry.id);
  }
  assert.equal(remaining.size, 0);
  counts[index(result.table)] += input.late;
  checkCounts(input, counts, sum(occupancy(input)) + input.late);
}

function verify(input, expected) {
  const before = structuredClone(input);
  const result = plan(input);
  assert.deepEqual(input, before);
  if (expected === 'WAIT') {
    assert.equal(result.kind, 'WAIT');
    checkWitness(input, result);
  } else {
    assert.deepEqual(result, expected);
    if (result.kind === 'SEAT') replay(input, result);
  }
}

test('chain needs Q to go first', () => {
  verify(examples.chain, seat('A', 3, move('Q', 'B', 'C'), move('P', 'A', 'B')));
});

test('locked and unknown give different answers', () => {
  verify(examples.locked, { kind: 'NO_FIT' });
  verify(examples.unknown, { kind: 'ASK', id: 'Q' });
});

test('same vacancies as chain, a valid finish and no first move', () => {
  const input = examples.standstill;
  const vacancies = j => occupancy(j).map((n, i) => j.capacity[i] - n);
  assert.deepEqual(vacancies(input), vacancies(examples.chain));
  assert.deepEqual(vacancies(input), [1, 1, 1]);
  assert.ok(input.groups.every(p => p.ok && p.size > 1));
  assert.equal(input.late, 3);
  verify(input, 'WAIT');
});

test('direct seating and an existing agreement avoid unnecessary questions', () => {
  verify(examples.direct, seat('A', 0));
  verify(examples.unnecessary, seat('A', 2, move('P', 'A', 'B')));
});

test('do not ask when consent cannot produce an executable order', () => {
  const stuck = structuredClone(examples.standstill);
  stuck.groups[1].ok = null;
  verify(stuck, 'WAIT');
  const impossible = structuredClone(examples.locked);
  impossible.groups[0].ok = null;
  verify(impossible, { kind: 'NO_FIT' });
});

test('capacity limits, unequal tables and whole parties', () => {
  verify(job([1, 1, 1], [], 1), seat('A', 0));
  verify(job([1, 12, 2], [], 12, [1, 0, 2]), seat('B', 0));
  verify(job([12, 12, 1], [party('FULL', 12, 'A')], 12), seat('B', 0));
  verify(job([1, 1, 1], [], 1, [1, 1, 1]), { kind: 'NO_FIT' });
  verify(job([3, 3, 3], [], 3, [1, 1, 1]), { kind: 'NO_FIT' });
  verify(job([2, 3, 4], [party('X', 2, 'C')], 4, [1, 1, 0]),
    seat('C', 2, move('X', 'C', 'B')));
});

test('moving two singles beats moving one party of three', () => {
  const input = job([4, 5, 3], [party('Z', 1, 'A'), party('D', 3, 'B'), party('Y', 1, 'A')], 4);
  verify(input, seat('A', 2, move('Y', 'A', 'B'), move('Z', 'A', 'B')));
});

test('equal headcounts favor fewer parties, then earlier destinations', () => {
  const input = job([4, 4, 3], [party('A', 1, 'A'), party('B', 1, 'A'), party('X', 2, 'B')], 4);
  verify(input, seat('B', 2, move('X', 'B', 'A')));
});

test('party code precedes destination and arrival table in a tie', () => {
  const input = job([3, 3, 3], [party('Z', 1, 'A'), party('AA', 1, 'B')], 3, [0, 0, 1]);
  const expected = seat('B', 1, move('AA', 'B', 'A'));
  verify(input, expected);
  input.groups.reverse();
  verify(input, expected);
});

test('six seated groups are allowed', () => {
  const groups = [...'ABCDEF'].map((id, i) => party(id, 1, tables[i % 3]));
  verify(job([3, 3, 3], groups, 1), seat('A', 0));
});

test('reject missing, malformed, overflowing and extra input', () => {
  const bad = (change, message) => {
    const input = structuredClone(examples.chain);
    change(input);
    assert.throws(() => plan(input), message);
  };
  assert.throws(() => plan(null), /job/);
  for (const key of ['capacity', 'fixed', 'groups', 'late']) {
    bad(j => { delete j[key]; }, /required/);
  }
  for (const key of ['id', 'size', 'at', 'ok']) {
    bad(j => { delete j.groups[0][key]; }, /required/);
  }
  bad(j => { j.extra = true; }, /unexpected/);
  bad(j => { j.groups[0].extra = true; }, /unexpected/);
  bad(j => { j.capacity.extra = 1; }, /extra/);
  bad(j => { delete j.fixed[1]; }, /missing/);
  bad(j => { j.capacity = [4, 4]; }, /capacity/);
  bad(j => { j.fixed = [1, 2, 3, 4]; }, /fixed/);
  bad(j => { j.groups = {}; }, /groups/);
  bad(j => { j.groups = Array(7).fill(j.groups[0]); }, /groups/);
  bad(j => { j.groups[0] = null; }, /object/);
  bad(j => { j.groups[1].id = 'P'; }, /Duplicate/);
  bad(j => { j.groups[0].at = 'D'; }, /at/);
  bad(j => { j.groups.forEach(p => { p.ok = null; }); }, /unknown/);
  bad(j => { j.fixed[0] = 3; }, /over capacity/);
  for (const id of ['', 'p', 'ABCDE', 'P2', 'É', 1]) {
    bad(j => { j.groups[0].id = id; }, /id/);
  }
  for (const ok of [undefined, 0, 1, 'true']) {
    bad(j => { j.groups[0].ok = ok; }, /ok/);
  }
  for (const value of [0, 13, 1.5, '2', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    bad(j => { j.capacity[0] = value; }, /capacity/);
    bad(j => { j.groups[0].size = value; }, /size/);
    bad(j => { j.late = value; }, /late/);
  }
  for (const value of [-1, 5, 0.5, '1', NaN, Number.MAX_SAFE_INTEGER + 1]) {
    bad(j => { j.fixed[0] = value; }, /fixed/);
  }
});
