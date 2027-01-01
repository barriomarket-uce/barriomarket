import type { StockLevel } from '../inventory/inventory-api';
import type { Product } from '../shop/catalog';
import type { StockChange } from './store-stock';

export const STILL_SOLD_OUT = 'Sigue marcado como agotado. Para venderlo, márcalo como disponible.';

const count = (units: number, one: string, many: string) => `${units} ${units === 1 ? one : many}`;

export const availableText = (units: number): string => (units === 0 ? 'Sin unidades' : count(units, 'disponible', 'disponibles'));

/** Undefined when no order has any. */
export const reservedText = ({ reserved }: StockLevel): string | undefined =>
  reserved === 0 ? undefined : `${count(reserved, 'apartada', 'apartadas')} en pedidos sin pagar`;

export interface ProductState {
  tone: 'ok' | 'off';
  text: string;
  detail?: string;
}

/** What the store sees of a product, whose stock was read. */
export function stateOf({ available }: Product, level: StockLevel | undefined): ProductState {
  const units = level && [level.available > 0 ? availableText(level.available) : undefined, reservedText(level)].filter(Boolean).join(' · ');
  if (!available) return { tone: 'off', text: 'Agotado en el catálogo. Se cambia en Strapi, no aquí', detail: units || undefined };
  if (!level) return { tone: 'off', text: 'Sin stock registrado: no se puede vender' };
  if (level.soldOut) {
    const kept = level.available === 0 ? 'No tiene unidades' : `Conserva ${count(level.available, 'unidad', 'unidades')}`;
    return { tone: 'off', text: `Agotado · lo marcó la tienda. ${kept}`, detail: reservedText(level) };
  }
  return { tone: level.available === 0 ? 'off' : 'ok', text: availableText(level.available), detail: reservedText(level) };
}

/** What happened with the last change of a product. Undefined while it is on its way as always. */
export function changeText(change: StockChange | undefined): string | undefined {
  if (!change || change.step === 'saving') return undefined;
  if (change.step === 'checking') return 'No sabemos si el cambio se guardó. Estamos revisando el stock.';
  if (change.step === 'unchecked') return 'No sabemos si el cambio se guardó, y no pudimos leer el stock. Revísalo antes de volver a cambiarlo.';
  const { wanted, now = 0 } = change;
  switch (change.reason) {
    case 'changed':
      return `El stock cambió mientras escribías: ahora hay ${now} (antes ${'expected' in wanted ? wanted.expected : now}). Revisa y guarda de nuevo.`;
    case 'not-seen':
      if ('soldOut' in wanted) return `Revisamos el stock: el producto sigue ${wanted.soldOut ? 'disponible' : 'marcado como agotado'}. Vuelve a intentar.`;
      return now === wanted.expected
        ? `Revisamos el stock: sigue en ${now}. Revisa y guarda de nuevo.`
        : `Revisamos el stock: ahora hay ${now} (antes ${wanted.expected}). Revisa y guarda de nuevo.`;
    case 'not-registered':
      return 'Este producto no tiene stock registrado.';
    case 'forbidden':
      return 'Tu cuenta no puede hacer esto. Pídeselo al dueño del comercio.';
    case 'refused':
      return 'No pudimos guardar el cambio. Espera un momento y vuelve a intentar.';
  }
}
