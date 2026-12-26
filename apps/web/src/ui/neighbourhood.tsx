import styles from './neighbourhood.module.css';

/** Own drawing of the desktop sign-in: a shop, a house and the way between them. Decorative. */
export function Neighbourhood() {
  return (
    <svg className={styles.picture} viewBox="0 0 520 400" aria-hidden="true">
      <circle className={styles.sun} cx="410" cy="76" r="34" />
      <ellipse className={styles.ground} cx="260" cy="338" rx="250" ry="26" />

      {/* Shop with an awning */}
      <rect className={styles.wall} x="54" y="150" width="190" height="180" rx="10" />
      <rect className={styles.soft} x="76" y="226" width="82" height="62" rx="6" />
      <rect className={styles.brand} x="178" y="226" width="46" height="104" rx="6" />
      <path className={styles.brand} d="M44 150h42v40a21 21 0 01-42 0zM128 150h42v40a21 21 0 01-42 0zM212 150h42v40a21 21 0 01-42 0z" />
      <path className={styles.soft} d="M86 150h42v40a21 21 0 01-42 0zM170 150h42v40a21 21 0 01-42 0z" />
      <rect className={styles.dark} x="44" y="140" width="210" height="12" rx="6" />

      {/* House */}
      <rect className={styles.wall} x="344" y="216" width="120" height="114" rx="8" />
      <path className={styles.brand} d="M330 222l74-62 74 62z" />
      <rect className={styles.soft} x="362" y="244" width="34" height="34" rx="5" />
      <rect className={styles.dark} x="414" y="262" width="32" height="68" rx="5" />

      {/* Trees */}
      <rect className={styles.dark} x="290" y="282" width="8" height="48" rx="4" />
      <circle className={styles.leaf} cx="294" cy="262" r="30" />
      <rect className={styles.dark} x="24" y="300" width="6" height="32" rx="3" />
      <circle className={styles.leaf} cx="27" cy="288" r="19" />

      {/* The way of an order */}
      <path className={styles.route} d="M202 346c70 34 216 34 286 0" />
      <path className={styles.brand} d="M490 296a15 15 0 0115 15c0 11-15 27-15 27s-15-16-15-27a15 15 0 0115-15z" />
      <circle className={styles.wall} cx="490" cy="311" r="5" />
    </svg>
  );
}
