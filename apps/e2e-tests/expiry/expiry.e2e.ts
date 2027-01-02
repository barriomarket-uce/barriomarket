import { existsSync, readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/lib/config.js';
import { CARDS } from '../src/lib/payment-client.js';
import { findProblems, summary, type Snapshot } from '../src/purchase/consistency.js';
import { ADJUSTED, BASELINE, buy, pay, readPayment, setAvailable, signInUsers, units, untilOrder, untilPayment, untilUnits } from '../src/purchase/shopper.js';
import { composeSource, snapshotAtRest } from '../src/purchase/snapshot.js';

// What happens when nobody pays in time (BM-62). In production the time is 15 minutes; docker-compose.expiry.yml makes
// it 20 s, only here. Preconditions in README.md.

const TIME_TO_PAY_MS = 20_000;
/** The job of order-command-service runs every 5 s; the rest is margin. */
const EXPIRED_WITHIN_MS = TIME_TO_PAY_MS + 20_000;
const UNITS = 50;

const until = (time: number) => new Promise((resolve) => setTimeout(resolve, Math.max(0, time - Date.now())));

beforeAll(async () => {
  await signInUsers();
  await setAvailable(UNITS);
});

describe('An order that is not paid in time', () => {
  it('(ai) is cancelled with its reason and gives its units back; the one that was paid stays', async () => {
    const [unpaid, paid, late] = [await buy(1), await buy(2), await buy(4)];
    const lateFrom = Date.now();
    expect((await pay(paid)).status).toBe(201);
    await untilOrder(paid, 'PAID');
    expect(await units()).toEqual({ onHand: UNITS - 2, reserved: 5, available: UNITS - 7 });

    // Charged at the last moment, and nobody knows it until some 8 s later: the time is over by then
    await until(lateFrom + TIME_TO_PAY_MS - 3_000);
    expect((await pay(late, CARDS.noAnswer)).status).toBe(202);

    expect((await untilOrder(unpaid, 'CANCELLED', EXPIRED_WITHIN_MS)).cancellationReason).toBe('PAYMENT_EXPIRED');
    // payment-service may learn of the cancellation later than the customer, even during the charge: then it is refunded
    const tooLate = await pay(unpaid);
    if (tooLate.status === 409) expect([tooLate.body?.code, tooLate.body?.reason]).toEqual(['ORDER_NOT_PAYABLE', 'CANCELLED']);
    else expect([201, 202]).toContain(tooLate.status);
    const attempt = await readPayment(unpaid);
    if (tooLate.status === 409 && attempt.status === 404) expect(attempt.body?.code).toBe('PAYMENT_NOT_FOUND');
    else await untilPayment(unpaid, 'PAYMENT_REFUNDED', 40_000);

    const expired = await untilOrder(late, 'CANCELLED', EXPIRED_WITHIN_MS);
    expect(['PAYMENT_EXPIRED', 'RESERVATION_LOST']).toContain(expired.cancellationReason);
    await untilPayment(late, 'PAYMENT_REFUNDED', 40_000);

    await untilUnits(UNITS - 2, 0);
    await untilOrder(paid, 'PAID');
    await untilPayment(paid, 'PAYMENT_APPROVED');
  });
});

it('(aj) stock, money and orders agree after every test of the stack', { timeout: 120_000 }, async () => {
  const now = await snapshotAtRest(composeSource(loadConfig().kafkaBrokers));
  console.log(summary(now));
  // Without the file, the cases of e2e/ did not run on this stack: the units in the stores are not compared
  const baseline = existsSync(BASELINE) ? (JSON.parse(readFileSync(BASELINE, 'utf8')) as Snapshot) : undefined;
  console.log(baseline ? 'The units in the stores are compared too.' : `Without ${BASELINE}: the units in the stores are not compared.`);
  expect(findProblems(now, baseline, ADJUSTED)).toEqual([]);
});
