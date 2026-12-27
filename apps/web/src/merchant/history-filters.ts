import { startOfDay } from '../ui/dates';

/** Today counts as one of the days. */
export const RANGES = [
  { id: 'hoy', label: 'Hoy', days: 1 },
  { id: '7d', label: '7 días', days: 7 },
  { id: '30d', label: '30 días', days: 30 },
] as const;
export type Range = (typeof RANGES)[number];

/** One for each status of order-query-service, which filters by one at a time. */
export const STATUS_FILTERS = [
  { status: 'CREATED', label: 'Sin pagar' },
  { status: 'PAID', label: 'Por aceptar' },
  { status: 'ACCEPTED', label: 'Preparando' },
  { status: 'READY_FOR_PICKUP', label: 'Sin repartidor' },
  { status: 'ASSIGNED', label: 'Con repartidor' },
  { status: 'IN_TRANSIT', label: 'En camino' },
  { status: 'DELIVERED', label: 'Entregados' },
  { status: 'CANCELLED', label: 'Cancelados' },
  { status: 'REJECTED', label: 'Rechazados' },
] as const;

const DEFAULT_RANGE = RANGES[1];

export interface HistoryFilter {
  range: Range;
  /** Every status when it is missing */
  status?: string;
}

/** The query comes from the address bar: what is not a filter is ignored. */
export function filterOf(query: Pick<URLSearchParams, 'get'>): HistoryFilter {
  const range = RANGES.find(({ id }) => id === query.get('rango')) ?? DEFAULT_RANGE;
  const status = STATUS_FILTERS.find((filter) => filter.status === query.get('estado'))?.status;
  return { range, ...(status && { status }) };
}

/** From midnight in Ecuador. */
export const startOf = ({ days }: Range, now: Date): Date => startOfDay(now, days - 1);
