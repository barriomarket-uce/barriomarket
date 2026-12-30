import { skuProblem, slugProblem, tenantIdProblem } from './identifiers';
import { locationProblems } from './location';
import { deliveryFeeProblem, priceProblem } from './money';
import { isMissing, type Problem } from './problem';
import { scheduleProblems } from './schedule';

export type Fields = Record<string, unknown>;

export interface DocumentRules {
  /** Fields that a published document has. A draft can leave them empty. */
  required: readonly string[];
  /** Fields that no other document can repeat, not even in a draft. */
  unique: readonly string[];
  fields: Readonly<Record<string, (value: unknown) => string | undefined>>;
  components: Readonly<Record<string, (value: Fields, complete: boolean) => Problem[]>>;
}

export const STORE_RULES: DocumentRules = {
  required: ['name', 'slug', 'tenantId', 'neighbourhood', 'location', 'deliveryFee', 'schedule'],
  unique: ['slug', 'tenantId'],
  fields: { slug: slugProblem, tenantId: tenantIdProblem, deliveryFee: deliveryFeeProblem },
  components: { location: locationProblems, schedule: scheduleProblems },
};

export const PRODUCT_RULES: DocumentRules = {
  required: ['name', 'sku', 'category', 'price'],
  unique: ['sku'],
  fields: { sku: skuProblem, price: priceProblem },
  components: {
    // The store of a product is the one of its category
    category: (category, complete) =>
      complete && isMissing(category.store) ? [{ path: [], message: 'La categoría no tiene tienda.' }] : [],
  },
};

/**
 * Checks a document, or the fields that a change carries. What is missing is a problem only in a complete
 * document: a partial change does not send every field, and a draft can wait for the rest.
 */
export function documentProblems(rules: DocumentRules, document: Fields, complete: boolean): Problem[] {
  const problems: Problem[] = [];
  if (complete) {
    for (const field of rules.required) {
      if (isMissing(document[field])) problems.push({ path: [field], message: 'Es obligatorio.' });
    }
  }
  for (const [field, check] of Object.entries(rules.fields)) {
    const message = isMissing(document[field]) ? undefined : check(document[field]);
    if (message) problems.push({ path: [field], message });
  }
  for (const [field, check] of Object.entries(rules.components)) {
    const value = document[field];
    if (typeof value !== 'object' || value === null) continue;
    for (const { path, message } of check(value as Fields, complete)) problems.push({ path: [field, ...path], message });
  }
  return problems;
}
