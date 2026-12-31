import dispatchArea from '../../dispatch-area.json' with { type: 'json' };
import reuseArea from '../../reuse-area.json' with { type: 'json' };
import trackingArea from '../../tracking-area.json' with { type: 'json' };

/** Endpoints of the local Compose stack (deploy/compose/docker-compose.yml). */
export interface E2eConfig {
  orderBaseUrl: string;
  /** order-query-service: GET /api/v1/orders (behind Kong in AWS, direct in Compose). */
  orderQueryBaseUrl: string;
  paymentBaseUrl: string;
  tenantsBaseUrl: string;
  /** tracking-service: the ticket and the WebSocket (case j). */
  trackingBaseUrl: string;
  kafkaBrokers: string[];
  schemaRegistryUrl: string;
  catalogBaseUrl: string;
  fleetMetricsUrl: string;
  /** Prometheus endpoint of order-query-service (order_projection_* histograms, load-verify). */
  orderQueryMetricsUrl: string;
  /** Redis of fleet-dispatch-engine: the state of a courier (case i). */
  redisUrl: string;
}

/** Area where courier-sim places its couriers and where the orders are picked up. */
export interface DispatchArea {
  centerLat: number;
  centerLon: number;
  radiusKm: number;
}

export const DEFAULTS = {
  ORDER_BASE_URL: 'http://localhost:8081',
  ORDER_QUERY_BASE_URL: 'http://localhost:8084',
  PAYMENT_BASE_URL: 'http://localhost:8090',
  TENANTS_BASE_URL: 'http://localhost:8083',
  TRACKING_BASE_URL: 'http://localhost:8086',
  CATALOG_BASE_URL: 'http://localhost:8087',
  KAFKA_BROKERS: 'localhost:29092',
  SCHEMA_REGISTRY_URL: 'http://localhost:8085/apis/ccompat/v7',
  FLEET_METRICS_URL: 'http://localhost:8082/metrics',
  ORDER_QUERY_METRICS_URL: 'http://localhost:8084/actuator/prometheus',
  REDIS_URL: 'redis://localhost:6379',
} as const;

function read(env: NodeJS.ProcessEnv, key: keyof typeof DEFAULTS): string {
  const value = env[key]?.trim();
  return value ? value : DEFAULTS[key];
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): E2eConfig {
  return {
    orderBaseUrl: read(env, 'ORDER_BASE_URL').replace(/\/+$/, ''),
    orderQueryBaseUrl: read(env, 'ORDER_QUERY_BASE_URL').replace(/\/+$/, ''),
    paymentBaseUrl: read(env, 'PAYMENT_BASE_URL').replace(/\/+$/, ''),
    tenantsBaseUrl: read(env, 'TENANTS_BASE_URL').replace(/\/+$/, ''),
    trackingBaseUrl: read(env, 'TRACKING_BASE_URL').replace(/\/+$/, ''),
    catalogBaseUrl: read(env, 'CATALOG_BASE_URL').replace(/\/+$/, ''),
    kafkaBrokers: read(env, 'KAFKA_BROKERS')
      .split(',')
      .map((broker) => broker.trim())
      .filter((broker) => broker !== ''),
    schemaRegistryUrl: read(env, 'SCHEMA_REGISTRY_URL').replace(/\/+$/, ''),
    fleetMetricsUrl: read(env, 'FLEET_METRICS_URL'),
    orderQueryMetricsUrl: read(env, 'ORDER_QUERY_METRICS_URL'),
    redisUrl: read(env, 'REDIS_URL'),
  };
}

/**
 * Single source of the dispatch area (dispatch-area.json): courier-sim, the k6 load test and these
 * tests read it. Couriers and pickups both lie within radiusKm of the center, so any pair is at most
 * 2 × radiusKm apart, inside the 3 km search radius of fleet-dispatch-engine (DISPATCH_RADIUS_KM).
 */
export const DISPATCH_AREA: DispatchArea = dispatchArea;

/** Search radius of fleet-dispatch-engine (DISPATCH_RADIUS_KM). */
export const SEARCH_RADIUS_KM = 3;

/**
 * Area of the second-trip case (reuse-area.json), with a single courier (REUSE_COURIER_ID). It is too
 * far from DISPATCH_AREA for either side to take orders of the other, so that courier is the only
 * candidate of every order placed here.
 */
export const REUSE_AREA: DispatchArea = reuseArea;
export const REUSE_COURIER_ID = 'reuse-courier-001';

/**
 * Area of the live tracking case (tracking-area.json), also with a single courier. Its courier-sim drives
 * longer legs and reports its position every second, so the client gets several positions.
 */
export const TRACKING_AREA: DispatchArea = trackingArea;
export const TRACKING_COURIER_ID = 'tracking-courier-001';
