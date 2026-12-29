import { isMissing, type Problem } from './problem';

const LIMITS = { lat: 90, lon: 180 } as const;

export function locationProblems(location: Record<string, unknown>, complete: boolean): Problem[] {
  const problems: Problem[] = [];
  for (const [field, limit] of Object.entries(LIMITS)) {
    const value = location[field];
    if (isMissing(value)) {
      if (complete) problems.push({ path: [field], message: 'Es obligatorio.' });
      continue;
    }
    const degrees = typeof value === 'number' || typeof value === 'string' ? Number(value) : Number.NaN;
    if (!Number.isFinite(degrees) || Math.abs(degrees) > limit) {
      problems.push({ path: [field], message: `Debe ser un número entre -${limit} y ${limit}.` });
    }
  }
  return problems;
}
