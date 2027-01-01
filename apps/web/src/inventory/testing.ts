type Json = Record<string, unknown>;

/** 12 units of the bread, and 2 more in orders, as inventory-service answers them to the store. */
export const levelJson = (changes: Json = {}): Json => ({
  sku: 'SKU-PAN-YUCA',
  onHand: 14,
  reserved: 2,
  available: 12,
  soldOut: false,
  updatedAt: '2027-01-01T12:00:00.123456Z',
  ...changes,
});
