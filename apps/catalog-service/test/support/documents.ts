import type { PublishedDocuments } from '../../src/domain/catalog.js';
import { DAYS, type WeeklySchedule } from '../../src/domain/schedule.js';

export const ESPIGA = '0d7c5a2e-3f41-4b8e-9c6d-5e2f1a7b3c90';
export const VECINO = '15af634e-0c92-4945-ae39-30f197739a34';

const always = Object.fromEntries(DAYS.map((day) => [day, [{ opensAt: '00:00', closesAt: '24:00' }]])) as unknown as WeeklySchedule;
const never = Object.fromEntries(DAYS.map((day) => [day, []])) as unknown as WeeklySchedule;

const store = (slug: string, tenantId: string, name: string, schedule: WeeklySchedule) => ({
  id: `store-${slug}`,
  slug,
  tenantId,
  name,
  description: null,
  neighbourhood: 'Quito',
  location: { lat: -0.18, lon: -78.47 },
  deliveryFee: '0.90',
  schedule,
});
const product = (sku: string, name: string, categoryId: string | null, price = '1.00') => ({
  sku,
  name,
  description: null,
  price,
  available: true,
  photo: { file: `${sku.toLowerCase()}.webp`, version: 'v1' },
  categoryId,
});

/** Two stores. Every call gives new objects. */
export const documents = (price = '1.00'): PublishedDocuments => ({
  stores: [store('la-espiga', ESPIGA, 'Panadería La Espiga', always), store('el-vecino', VECINO, 'El Vecino', never)],
  categories: [
    { id: 'cakes', name: 'Tortas', position: 2, storeId: 'store-la-espiga' },
    { id: 'breads', name: 'Panes', position: 1, storeId: 'store-la-espiga' },
    { id: 'pantry', name: 'Despensa', position: 1, storeId: 'store-el-vecino' },
  ],
  products: [
    product('SKU-PAN', 'Pan', 'breads', price),
    { ...product('SKU-AGOTADO', 'Allulla', 'breads'), available: false },
    product('SKU-TORTA', 'Torta', 'cakes', '12.50'),
    product('SKU-ARROZ', 'Arroz', 'pantry'),
  ],
});
