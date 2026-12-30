import type { Cents } from './money';

/** Demonstration catalog: one store, fixed in the app, until catalog-service exists (ADR-015). */
export type Drawing = 'loaf' | 'roll' | 'pastry' | 'cake' | 'cookie' | 'cup' | 'glass' | 'bag';

export interface Product {
  /** Stable: carts and orders refer to it */
  id: string;
  name: string;
  description: string;
  price: Cents;
  drawing: Drawing;
}

export interface Section {
  id: string;
  name: string;
  products: readonly Product[];
}

export interface GeoPoint {
  lat: number;
  lon: number;
}

export interface DemoAddress {
  id: string;
  label: string;
  street: string;
  location: GeoPoint;
}

export const STORE = {
  /** In catalog-service, which has its tenantId */
  slug: 'la-espiga',
  name: 'Panadería La Espiga',
  shortName: 'La Espiga',
  initial: 'E',
  neighbourhood: 'Batán Alto, Quito',
  // Guanguiltagua y Alberto Guerrero Martínez, inside the dispatch area of the demonstration
  // (apps/e2e-tests/dispatch-area.json)
  location: { lat: -0.18229, lon: -78.47344 },
  deliveryFee: 90,
} as const;

export const SECTIONS: readonly Section[] = [
  {
    id: 'panes',
    name: 'Panes',
    products: [
      { id: 'SKU-PAN-YUCA', name: 'Pan de yuca', description: 'Recién horneado, con queso de hoja.', price: 35, drawing: 'roll' },
      { id: 'SKU-PAN-AGUA', name: 'Pan de agua', description: 'Crujiente, ideal para el café.', price: 20, drawing: 'roll' },
      { id: 'SKU-PAN-INTEGRAL', name: 'Pan integral de molde', description: 'Con linaza y ajonjolí, 12 rebanadas.', price: 275, drawing: 'loaf' },
      { id: 'SKU-EMPANADA', name: 'Empanada de viento', description: 'Rellena de queso y espolvoreada con azúcar.', price: 80, drawing: 'pastry' },
    ],
  },
  {
    id: 'dulces',
    name: 'Dulces',
    products: [
      { id: 'SKU-TORTA-CHOCOLATE', name: 'Torta de chocolate', description: 'Porción de bizcocho húmedo con ganache de cacao fino de aroma.', price: 250, drawing: 'cake' },
      { id: 'SKU-QUESADILLA', name: 'Quesadilla quiteña', description: 'Masa fina con relleno dulce de queso.', price: 110, drawing: 'cookie' },
      { id: 'SKU-APLANCHADO', name: 'Aplanchado', description: 'Hojaldre crocante con glaseado de limón.', price: 65, drawing: 'pastry' },
    ],
  },
  {
    id: 'bebidas',
    name: 'Bebidas',
    products: [
      { id: 'SKU-CAFE', name: 'Café pasado', description: 'Café de altura, taza de 8 onzas.', price: 100, drawing: 'cup' },
      { id: 'SKU-CHOCOLATE', name: 'Chocolate caliente', description: 'Con leche y una pizca de canela.', price: 150, drawing: 'cup' },
      { id: 'SKU-JUGO-MORA', name: 'Jugo de mora', description: 'Fruta fresca, vaso de 12 onzas.', price: 140, drawing: 'glass' },
    ],
  },
  {
    id: 'combos',
    name: 'Combos',
    products: [
      { id: 'SKU-COMBO-DESAYUNO', name: 'Desayuno del barrio', description: 'Café pasado, dos panes de yuca y un jugo de mora.', price: 290, drawing: 'bag' },
      { id: 'SKU-COMBO-FAMILIAR', name: 'Funda familiar', description: 'Diez panes de agua y cinco panes de yuca.', price: 340, drawing: 'bag' },
    ],
  },
];

/** The browser gives no location over HTTP, so the delivery goes to one of these. They are street corners, not homes. */
export const DEMO_ADDRESSES: readonly DemoAddress[] = [
  { id: 'casa', label: 'Casa', street: 'Guanguiltagua y Arosemena Tola, Batán Alto', location: { lat: -0.17765, lon: -78.47215 } },
  { id: 'oficina', label: 'Oficina', street: 'Av. 6 de Diciembre y Av. Portugal, Iñaquito', location: { lat: -0.18213, lon: -78.47866 } },
  { id: 'familia', label: 'Familia', street: 'Av. Eloy Alfaro y José Correa, Iñaquito', location: { lat: -0.17732, lon: -78.47355 } },
];

const PRODUCTS = new Map(SECTIONS.flatMap(({ products }) => products).map((product) => [product.id, product]));

export function findProduct(id: string): Product | undefined {
  return PRODUCTS.get(id);
}
