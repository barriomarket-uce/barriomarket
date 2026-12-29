import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { documentProblems, type DocumentRules, type Fields, PRODUCT_RULES, STORE_RULES } from './document';
import { isMissing, type Problem } from './problem';
import { DAYS } from './schedule';

const STORE_UID = 'api::store.store';
const PRODUCT_UID = 'api::product.product';

const RULES: Readonly<Record<string, { rules: DocumentRules; populate: object }>> = {
  [STORE_UID]: {
    rules: STORE_RULES,
    populate: { location: true, schedule: { populate: Object.fromEntries(DAYS.map((day) => [day, true])) } },
  },
  [PRODUCT_UID]: { rules: PRODUCT_RULES, populate: { category: { populate: { store: true } } } },
};

const WRITES = new Set(['create', 'update', 'clone']);

/**
 * Checks every write of a store or a product, also the ones of the panel. Strapi leaves the drafts almost
 * unchecked, rounds the decimals, and compares the unique fields with the published versions only.
 */
export function validateDocuments(strapi: Core.Strapi): void {
  strapi.documents.use(async (context, next) => {
    const type = RULES[context.uid];
    if (!type) return next();
    const { rules, populate } = type;
    const params = context.params as { documentId?: string; data?: Fields; status?: string };

    const readDraft = async (documentId: string): Promise<Fields | null> =>
      strapi.db.query(context.uid).findOne({ where: { documentId, publishedAt: null }, populate });

    const check = async (draft: Fields, complete: boolean): Promise<void> => {
      reject(documentProblems(rules, draft, complete));
      reject(await repeatedFields(strapi, context.uid, rules, draft));
    };

    // It gets the id and not the content, so the stored draft is what has to be complete
    if (context.action === 'publish') {
      const draft = params.documentId ? await readDraft(params.documentId) : null;
      if (draft) await check(draft, true);
      return next();
    }

    if (!WRITES.has(context.action)) return next();

    // Before the write, because the database rounds the decimals
    reject(documentProblems(rules, params.data ?? {}, false));
    // After it, because a change can carry only a part of the document. An error undoes the write
    return strapi.db.transaction(async () => {
      const result = await next();
      const { documentId } = (result ?? {}) as { documentId?: string };
      const draft = documentId ? await readDraft(documentId) : null;
      if (draft) await check(draft, params.status === 'published');
      return result;
    });
  });
}

/** Compares with the drafts and the published versions of the other documents, never with its own. */
async function repeatedFields(strapi: Core.Strapi, uid: string, rules: DocumentRules, draft: Fields): Promise<Problem[]> {
  const problems: Problem[] = [];
  for (const field of rules.unique) {
    if (isMissing(draft[field])) continue;
    const others = await strapi.db.query(uid).count({
      where: { [field]: draft[field], documentId: { $ne: draft.documentId } },
    });
    if (others > 0) problems.push({ path: [field], message: 'Ya lo usa otro registro.' });
  }
  return problems;
}

/** The panel shows each error next to the field in its path. */
function reject(problems: Problem[]): void {
  if (problems.length === 0) return;
  throw new errors.ValidationError(problems.map(({ path, message }) => `${path.join('.')}: ${message}`).join('\n'), {
    errors: problems.map(({ path, message }) => ({ path, message, name: 'ValidationError' })),
  });
}
