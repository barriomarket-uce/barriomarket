import type { ReactNode } from 'react';
import type { Drawing } from '../shop/catalog';
import styles from './product-art.module.css';

const plate = <ellipse className={styles.shade} cx="44" cy="68" rx="30" ry="5" />;

/** Own drawings, 88 x 88. */
const DRAWINGS: Record<Drawing, ReactNode> = {
  loaf: (
    <>
      {plate}
      <path className={styles.crust} d="M16 40c-4-14 8-20 28-20s32 6 28 20v22a5 5 0 01-5 5H21a5 5 0 01-5-5z" />
      <path className={styles.crumb} d="M23 41c-3-10 6-14 21-14s24 4 21 14v17a3 3 0 01-3 3H26a3 3 0 01-3-3z" />
      <path className={styles.line} d="M34 40v10M44 37v10M54 40v10" />
    </>
  ),
  roll: (
    <>
      {plate}
      <path className={styles.crust} d="M14 52c0-17 13-29 30-29s30 12 30 29c0 9-6 14-14 14H28c-8 0-14-5-14-14z" />
      <path className={styles.light} d="M24 44c3-8 10-13 18-14" />
      <path className={styles.line} d="M34 36c6 3 14 3 20 0M30 47c9 4 19 4 28 0" />
    </>
  ),
  pastry: (
    <>
      {plate}
      <path className={styles.crust} d="M12 58c2-22 15-34 32-34s30 12 32 34c0 5-3 8-8 8H20c-5 0-8-3-8-8z" />
      <path className={styles.edge} d="M12 58a6 6 0 0110 0 6 6 0 0111 0 6 6 0 0111 0 6 6 0 0111 0 6 6 0 0111 0 6 6 0 0110 0" />
      <path className={styles.sugar} d="M34 38h.1M46 34h.1M54 42h.1M40 46h.1M50 49h.1M30 48h.1" />
    </>
  ),
  cake: (
    <>
      {plate}
      <path className={styles.cocoa} d="M14 38l46-15c8 2 14 8 14 15v24a4 4 0 01-4 4H18a4 4 0 01-4-4z" />
      <path className={styles.filling} d="M14 48h60v5H14z" />
      <path className={styles.glaze} d="M14 38l46-15c8 2 14 8 14 15v3H14z" />
      <circle className={styles.cherry} cx="53" cy="23" r="6" />
    </>
  ),
  cookie: (
    <>
      {plate}
      <path className={styles.crust} d="M44 18l9 9 13-1-1 13 9 9-9 9-3 9H26l-3-9-9-9 9-9-1-13 13 1z" />
      <circle className={styles.filled} cx="44" cy="46" r="14" />
    </>
  ),
  cup: (
    <>
      {plate}
      <path className={styles.handle} d="M62 42h5a8 8 0 010 16h-6" />
      <path className={styles.china} d="M20 36h44v16a14 14 0 01-14 14H34a14 14 0 01-14-14z" />
      <path className={styles.cocoa} d="M20 36h44v5H20z" />
      <path className={styles.steam} d="M34 29c-3-4 3-6 0-11M47 29c-3-4 3-6 0-11" />
    </>
  ),
  glass: (
    <>
      {plate}
      <path className={styles.steam} d="M50 28l6-13 7-2" />
      <path className={styles.china} d="M25 24h38l-4 43H29z" />
      <path className={styles.berry} d="M26.5 34h35l-3 30h-29z" />
      <circle className={styles.light} cx="38" cy="46" r="3" />
      <circle className={styles.light} cx="49" cy="54" r="2" />
    </>
  ),
  bag: (
    <>
      {plate}
      <path className={styles.crust} d="M28 34c-4-10 2-17 8-16s6 8 5 16zM42 34c-2-12 4-20 11-17s6 10 3 17z" />
      <path className={styles.paper} d="M20 32l6 4 6-4 6 4 6-4 6 4 6-4 6 4 6-4v32a4 4 0 01-4 4H24a4 4 0 01-4-4z" />
      <circle className={styles.filled} cx="44" cy="52" r="8" />
    </>
  ),
};

/** Decorative: the name of the product is always next to it. */
export function ProductArt({ drawing, large = false }: { drawing: Drawing; large?: boolean }) {
  return (
    <span className={large ? `${styles.art} ${styles.large}` : styles.art} data-drawing={drawing} aria-hidden="true">
      <svg viewBox="0 0 88 88">{DRAWINGS[drawing]}</svg>
    </span>
  );
}
