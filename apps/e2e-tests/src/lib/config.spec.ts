import { describe, expect, it } from 'vitest';
import { DEFAULTS, DISPATCH_AREA, loadConfig } from './config.js';

const FLEET_SEARCH_RADIUS_KM = 3;

describe('loadConfig', () => {
  it('uses the Compose defaults when the variables are not set', () => {
    expect(loadConfig({})).toEqual({
      orderBaseUrl: DEFAULTS.ORDER_BASE_URL,
      orderQueryBaseUrl: DEFAULTS.ORDER_QUERY_BASE_URL,
      paymentBaseUrl: 'http://localhost:8090',
      tenantsBaseUrl: DEFAULTS.TENANTS_BASE_URL,
      trackingBaseUrl: DEFAULTS.TRACKING_BASE_URL,
      catalogBaseUrl: DEFAULTS.CATALOG_BASE_URL,
      kafkaBrokers: ['localhost:29092'],
      schemaRegistryUrl: DEFAULTS.SCHEMA_REGISTRY_URL,
      fleetMetricsUrl: DEFAULTS.FLEET_METRICS_URL,
      orderQueryMetricsUrl: DEFAULTS.ORDER_QUERY_METRICS_URL,
      redisUrl: DEFAULTS.REDIS_URL,
    });
  });

  it('reads the environment, trims trailing slashes and splits the broker list', () => {
    const config = loadConfig({
      ORDER_BASE_URL: 'http://orders:8080/',
      ORDER_QUERY_BASE_URL: 'http://order-query:8080//',
      TENANTS_BASE_URL: 'http://tenants:8080/',
      TRACKING_BASE_URL: 'http://tracking:8080/',
      KAFKA_BROKERS: 'k1:9092, k2:9092,',
      SCHEMA_REGISTRY_URL: 'http://registry/apis/ccompat/v7/',
      FLEET_METRICS_URL: 'http://fleet:8080/metrics',
      ORDER_QUERY_METRICS_URL: 'http://order-query:8080/actuator/prometheus',
      REDIS_URL: 'redis://redis:6379',
    });
    expect(config.redisUrl).toBe('redis://redis:6379');
    expect(config.orderBaseUrl).toBe('http://orders:8080');
    expect(config.tenantsBaseUrl).toBe('http://tenants:8080');
    expect(config.trackingBaseUrl).toBe('http://tracking:8080');
    expect(config.kafkaBrokers).toEqual(['k1:9092', 'k2:9092']);
    expect(config.schemaRegistryUrl).toBe('http://registry/apis/ccompat/v7');
    expect(config.fleetMetricsUrl).toBe('http://fleet:8080/metrics');
    expect(config.orderQueryBaseUrl).toBe('http://order-query:8080');
    expect(config.orderQueryMetricsUrl).toBe('http://order-query:8080/actuator/prometheus');
  });

  it('ignores blank values', () => {
    expect(loadConfig({ ORDER_BASE_URL: '  ' }).orderBaseUrl).toBe(DEFAULTS.ORDER_BASE_URL);
  });
});

describe('DISPATCH_AREA', () => {
  it('keeps every courier-pickup pair inside the fleet search radius', () => {
    expect(2 * DISPATCH_AREA.radiusKm).toBeLessThanOrEqual(FLEET_SEARCH_RADIUS_KM);
    expect(DISPATCH_AREA.radiusKm).toBeLessThanOrEqual(1.5);
  });
});
