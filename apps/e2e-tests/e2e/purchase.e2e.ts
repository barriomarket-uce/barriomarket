import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { REUSE_COURIER_ID } from '../src/lib/config.js';
import { idempotencyHeader } from '../src/lib/order-client.js';
import { CARDS } from '../src/lib/payment-client.js';
import { buy, move, order, pay, setAvailable, signInUsers, SKU, units, untilOrder, untilPayment, untilUnits } from '../src/purchase/shopper.js';

// A whole purchase through Kong (BM-62): the order, the units of the store and the payment, together. The orders are of
// e2e-reuse, with a product that no other case buys. The crashes and the crossings are in SettlementIT, OrderStockIT and
// ExpirationIT of order-command-service, and what happens when nobody pays is in expiry/.

const UNITS = 50;

beforeAll(signInUsers);
beforeEach(async () => {
  await setAvailable(UNITS);
  expect(await units(), 'no case leaves units set aside').toEqual({ onHand: UNITS, reserved: 0, available: UNITS });
});

describe('Purchase', () => {
  it('(ae) sets the units aside, sells them when the customer pays, and the order is delivered', async () => {
    const orderId = await buy(2);
    expect(await units()).toEqual({ onHand: UNITS, reserved: 2, available: UNITS - 2 });

    const paid = await pay(orderId);
    expect([paid.status, paid.body?.code]).toEqual([201, 'PAYMENT_APPROVED']);
    await untilOrder(orderId, 'PAID');
    expect(await units()).toEqual({ onHand: UNITS - 2, reserved: 0, available: UNITS - 2 });

    await move('owner-e2e-reuse', orderId, 'acceptance');
    await move('owner-e2e-reuse', orderId, 'ready');
    expect((await untilOrder(orderId, 'DELIVERED', 30_000)).courierId).toBe(REUSE_COURIER_ID);
    expect(await units()).toEqual({ onHand: UNITS - 2, reserved: 0, available: UNITS - 2 });
    await untilPayment(orderId, 'PAYMENT_APPROVED');
  });

  it('(af) two customers ask for the last unit: one gets it, and the other learns that there are none', async () => {
    await setAvailable(1);
    const buyers = [
      { as: 'demo-customer', key: idempotencyHeader() },
      { as: 'demo-customer-2', key: idempotencyHeader() },
    ] as const;
    const answers = await Promise.all(buyers.map(({ as, key }) => order(1, as, key)));
    expect(answers.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect(await units()).toEqual({ onHand: 1, reserved: 1, available: 0 });

    const loser = answers.findIndex(({ status }) => status === 409);
    expect(answers[loser]?.body).toMatchObject({ code: 'INSUFFICIENT_STOCK', shortages: [{ productId: SKU, requested: 1, available: 0 }] });
    const [first, second] = [buyers[1 - loser], buyers[loser]];
    if (!first || !second) throw new Error('nobody got the unit');

    // It comes back, and the same key of the rejected request is still good
    await move(first.as, answers[1 - loser]?.body?.orderId ?? '', 'cancellation', { reason: 'E2E' });
    await untilUnits(1, 0);
    const again = await order(1, second.as, second.key);
    expect(again.status).toBe(201);
    await move(second.as, again.body?.orderId ?? '', 'cancellation', { reason: 'E2E' });
    await untilUnits(1, 0);
  });

  it('(ag) a paid order that is rejected or cancelled gives back the money and the units', async () => {
    const [rejected, cancelled] = [await buy(2), await buy(3)];
    for (const orderId of [rejected, cancelled]) {
      expect((await pay(orderId)).status).toBe(201);
      await untilOrder(orderId, 'PAID');
    }
    expect(await units()).toEqual({ onHand: UNITS - 5, reserved: 0, available: UNITS - 5 });

    await move('staff-e2e-reuse', rejected, 'rejection', { reason: 'E2E' });
    await untilPayment(rejected, 'PAYMENT_REFUNDED');
    await untilUnits(UNITS - 3, 0);
    await move('demo-customer', cancelled, 'cancellation', { reason: 'E2E' });
    await untilPayment(cancelled, 'PAYMENT_REFUNDED');
    await untilUnits(UNITS, 0);
  });

  it('(ah) a charge that is known after the customer cancelled is refunded', async () => {
    const orderId = await buy(2);
    expect((await pay(orderId, CARDS.noAnswer)).status).toBe(202);
    await move('demo-customer', orderId, 'cancellation', { reason: 'E2E' });
    await untilUnits(UNITS, 0);
    // The service asks the gateway some 8 s later, and finds that it did charge
    await untilPayment(orderId, 'PAYMENT_REFUNDED', 40_000);
    expect((await untilOrder(orderId, 'CANCELLED')).paidAt).toBeNull();
    expect(await units()).toEqual({ onHand: UNITS, reserved: 0, available: UNITS });
  });
});
