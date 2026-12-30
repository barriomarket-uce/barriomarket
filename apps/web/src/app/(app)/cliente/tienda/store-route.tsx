'use client';

import { useSearchParams } from 'next/navigation';
import { slugIn } from '../../../../customer/paths';
import { StoreNotFound, StoreScreen } from '../../../../customer/store-screen';
import { parseSlug } from '../../../../shop/catalog';

export function StoreRoute() {
  const slug = parseSlug(slugIn(useSearchParams()));
  return slug ? <StoreScreen key={slug} slug={slug} /> : <StoreNotFound />;
}
