import { type sendUnaryData, Server, ServerCredentials, type ServerUnaryCall, status } from '@grpc/grpc-js';
import { type CatalogReader, CatalogUnavailableError } from '../../app/catalog-reader.js';
import { pickProducts } from '../../domain/catalog.js';
import { openingAt } from '../../domain/schedule.js';
import type { Log, Metrics } from '../metrics.js';
import {
  CatalogServiceService,
  type CatalogServiceServer,
  type GetStoreProductsRequest,
  type GetStoreProductsResponse,
} from './generated/barriomarket/catalog/v1/catalog.js';

const MAX_SKUS = 100;
const MAX_SKU_LENGTH = 64;
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

class CallError extends Error {
  constructor(
    readonly code: status,
    message: string,
  ) {
    super(message);
  }
}

export interface GrpcOptions {
  reader: CatalogReader;
  metrics: Metrics;
  log: Log;
  now?: () => Date;
}

/** Answers catalog.proto. */
export class GrpcServer {
  private readonly server = new Server();
  private readonly now: () => Date;

  constructor(private readonly options: GrpcOptions) {
    this.now = options.now ?? (() => new Date());
    const implementation: CatalogServiceServer = {
      getStoreProducts: (call, callback) => void this.answer('GetStoreProducts', call, callback, (request) => this.storeProducts(request)),
    };
    this.server.addService(CatalogServiceService, implementation);
  }

  /** The port it listens on. */
  listen(address: string): Promise<number> {
    return new Promise((resolve, reject) => {
      this.server.bindAsync(address, ServerCredentials.createInsecure(), (error, port) => (error ? reject(error) : resolve(port)));
    });
  }

  /** Ends the calls in progress, for as long as timeoutMs. */
  close(timeoutMs: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.server.forceShutdown();
        resolve();
      }, timeoutMs);
      this.server.tryShutdown(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  private async storeProducts({ tenantId, skus }: GetStoreProductsRequest): Promise<GetStoreProductsResponse> {
    if (!UUID.test(tenantId)) throw new CallError(status.INVALID_ARGUMENT, 'tenant_id must be a lower case UUID');
    if (skus.length === 0 || skus.length > MAX_SKUS) throw new CallError(status.INVALID_ARGUMENT, `skus must have from 1 to ${MAX_SKUS} items`);
    if (skus.some((sku) => sku === '' || sku.length > MAX_SKU_LENGTH)) {
      throw new CallError(status.INVALID_ARGUMENT, `a SKU must have from 1 to ${MAX_SKU_LENGTH} characters`);
    }
    const catalog = await this.options.reader.store(({ stores }) => stores.find((store) => store.tenantId === tenantId)?.tenantId);
    if (!catalog) throw new CallError(status.NOT_FOUND, 'the tenant has no published store');

    const { store } = catalog;
    const { open, opensAt } = openingAt(store.schedule, this.now());
    const { products, unknown } = pickProducts(catalog, skus);
    return {
      store: {
        tenantId: store.tenantId,
        slug: store.slug,
        name: store.name,
        location: { latitude: store.location.lat, longitude: store.location.lon },
        deliveryFee: store.deliveryFee,
        open,
        opensAt: opensAt ?? undefined,
      },
      products: products.map(({ sku, name, price, available }) => ({ sku, name, price, available })),
      unknownSkus: unknown,
    };
  }

  private async answer<Request, Response>(
    method: string,
    call: ServerUnaryCall<Request, Response>,
    callback: sendUnaryData<Response>,
    handle: (request: Request) => Promise<Response>,
  ): Promise<void> {
    const end = this.options.metrics.grpc.startTimer({ method });
    try {
      const response = await handle(call.request);
      end({ code: 'OK' });
      callback(null, response);
    } catch (error) {
      const { code, message } = this.toStatus(error);
      end({ code: status[code] });
      callback({ code, details: message });
    }
  }

  private toStatus(error: unknown): { code: status; message: string } {
    if (error instanceof CallError) return error;
    if (error instanceof CatalogUnavailableError) return { code: status.UNAVAILABLE, message: 'the catalog is not available' };
    this.options.log.error({ err: error }, 'unexpected error in a gRPC call');
    return { code: status.INTERNAL, message: 'internal error' };
  }
}
