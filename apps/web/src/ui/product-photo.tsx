'use client';

import { useState } from 'react';
import { serverUrl } from '../config/server-url';
import styles from './product-photo.module.css';

const SIZE = 88;
const LARGE = { width: 480, height: 200 };

/** Decorative: the name of the product is next to it. Without a photo, or if it fails, all of them have the same drawing. */
export function ProductPhoto({ url, large = false }: { url?: string; large?: boolean }) {
  const [failed, setFailed] = useState<string>();
  const className = large ? `${styles.photo} ${styles.large}` : styles.photo;
  if (url === undefined || failed === url) {
    return (
      <svg className={className} viewBox="0 0 88 88" aria-hidden="true" data-fallback>
        <path className={styles.handle} d="M34 32v-6a10 10 0 0 1 20 0v6" />
        <path className={styles.bag} d="M24 32h40l4 38a3 3 0 0 1-3 3H23a3 3 0 0 1-3-3z" />
        <path className={styles.fold} d="M24 32h40l.6 6H23.4z" />
        <rect className={styles.label} x="33" y="47" width="22" height="14" rx="3" />
      </svg>
    );
  }
  return (
    // The build is static, without the optimizer of next/image. The catalog already gives the photos in their size
    // eslint-disable-next-line @next/next/no-img-element
    <img
      className={className}
      src={new URL(url, serverUrl()).href}
      alt=""
      width={large ? LARGE.width : SIZE}
      height={large ? LARGE.height : SIZE}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(url)}
    />
  );
}
