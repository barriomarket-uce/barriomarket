// What a step did to the orders, the stock and the money, against the state just before it. Pure.
import { findProblems, type Snapshot } from '../purchase/consistency.js';
import { CHARGED_TWICE, FAULTS, LOST_ORDER, UNITS_KEPT } from '../purchase/faults.js';

/** Nobody else buys during a step: every order that is new has to be one of these. */
export function problemsSince(before: Snapshot, now: Snapshot, created: readonly string[]): string[] {
  const old = new Set(before.orders.map(({ id }) => id));
  const known = new Set(now.orders.map(({ id }) => id));
  const asked = new Set(created);
  const repeated = now.orders.filter(({ id }) => !old.has(id) && !asked.has(id));
  return [
    ...created.filter((id) => !known.has(id)).map((id) => `order ${id} was answered 201 and does not exist`),
    ...[...old].filter((id) => !known.has(id)).map((id) => `order ${id} existed before, and now it does not`),
    ...repeated.map(({ id }) => `order ${id} exists and no customer has it: it was repeated`),
    ...(asked.size === created.length ? [] : ['two customers got the same order']),
    ...findProblems(now, before),
  ];
}

/** Makes each of these mistakes in a copy of the state, and tells whether problemsSince sees it. */
export function prove(before: Snapshot, now: Snapshot, created: readonly string[]): { name: string; found: boolean }[] {
  const known = new Set(problemsSince(before, now, created));
  // Of the orders of the step, so the mistakes are in them
  const asked = new Set(created);
  const ordered = { ...now, orders: [...now.orders].sort((a, b) => Number(asked.has(b.id)) - Number(asked.has(a.id))) };
  return [LOST_ORDER, CHARGED_TWICE, UNITS_KEPT].map((name) => {
    const fault = FAULTS.find((candidate) => candidate.name === name);
    const copy = structuredClone(ordered);
    const isMade = fault?.alter(copy) ?? false;
    return { name, found: isMade && problemsSince(before, copy, created).some((problem) => !known.has(problem) && problem.includes(fault?.expected ?? '')) };
  });
}
