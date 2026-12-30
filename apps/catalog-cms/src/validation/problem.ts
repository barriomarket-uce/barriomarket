/** What is wrong with a field. The message is for the person who edits, so it is in Spanish. */
export interface Problem {
  path: string[];
  message: string;
}

/** An empty field of the panel arrives as null, undefined or an empty text. */
export function isMissing(value: unknown): boolean {
  return value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
}
