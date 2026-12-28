// Pure helpers of the PROD load verifier (verify-prod-load.ts, BM-35). In AWS the tenant comes
// from the Cognito token (every flow uses the demo tenant) and Kafka is not reachable from
// outside the cluster, so the orders of a run are read from order-query-service through Kong
// instead of from the topics. The metrics of the pods are in prod-measure.ts.

/** Fields of an order of order-query-service that the PROD verifier reads. */
export interface ProjectedOrder {
  orderId: string;
  status: string;
  /** Set when fleet-dispatch-engine published DispatchFailed for the order. */
  dispatchFailure?: unknown;
}

/** Orders of a run grouped the way evaluateLoad expects them. */
export interface RunOrders {
  /** Orders that reached READY_FOR_PICKUP (still waiting or already with a courier). */
  readyOrders: Set<string>;
  /** Orders with a courier (ASSIGNED, or further along the trip: IN_TRANSIT or DELIVERED). */
  assignedOrders: Set<string>;
  /** Orders with a DispatchFailed. */
  failedOrders: Set<string>;
}

const WITH_COURIER = new Set(['ASSIGNED', 'IN_TRANSIT', 'DELIVERED']);
const READY_OR_LATER = new Set(['READY_FOR_PICKUP', ...WITH_COURIER]);

/**
 * Groups the orders created since the start of the run. Orders that never reached
 * READY_FOR_PICKUP (the create-only scenario, the read pool and cancelled orders) are left out.
 */
export function classifyOrders(orders: readonly ProjectedOrder[]): RunOrders {
  const readyOrders = new Set<string>();
  const assignedOrders = new Set<string>();
  const failedOrders = new Set<string>();
  for (const order of orders) {
    if (!READY_OR_LATER.has(order.status)) continue;
    readyOrders.add(order.orderId);
    if (WITH_COURIER.has(order.status)) assignedOrders.add(order.orderId);
    if (order.dispatchFailure !== undefined && order.dispatchFailure !== null) failedOrders.add(order.orderId);
  }
  return { readyOrders, assignedOrders, failedOrders };
}

/** True when the projection holds at least the completed flows and every ready order is settled. */
export function isSettled(run: RunOrders, flowsCompleted: number): boolean {
  if (run.readyOrders.size < flowsCompleted) return false;
  return [...run.readyOrders].every((orderId) => run.assignedOrders.has(orderId) || run.failedOrders.has(orderId));
}

/** Splits a comma-separated list of URLs (blank entries ignored). */
export function urlList(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((url) => url.trim())
    .filter((url) => url !== '');
}

/** Pods of a service and the address of their metrics: pod=url, separated by commas. The url is empty when nothing answers there. */
export function podUrls(value: string | undefined): { pod: string; url: string }[] {
  return urlList(value).map((entry) => {
    const at = entry.indexOf('=');
    return at < 0 ? { pod: entry, url: '' } : { pod: entry.slice(0, at), url: entry.slice(at + 1) };
  });
}
