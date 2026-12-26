import NextLink from 'next/link';
import type { ComponentProps } from 'react';

/**
 * Link that loads the next screen when it is used, not when it is seen. Kong allows 100 requests per
 * second to each IP, and the early loads were a quarter of the requests of a visit to the store.
 */
export default function Link(props: Omit<ComponentProps<typeof NextLink>, 'prefetch'>) {
  return <NextLink {...props} prefetch={false} />;
}
