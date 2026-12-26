import { Icon } from './icon';
import styles from './stepper.module.css';

interface StepperProps {
  /** What is counted, for the labels of the buttons */
  name: string;
  value: number;
  max: number;
  /** At 1, the minus button removes the product instead of being disabled */
  removable?: boolean;
  onChange: (value: number) => void;
}

export function Stepper({ name, value, max, removable = false, onChange }: StepperProps) {
  return (
    <div className={styles.stepper} role="group" aria-label={`Cantidad de ${name}`}>
      <button
        type="button"
        className={styles.step}
        aria-label={removable && value === 1 ? `Quitar ${name}` : `Uno menos de ${name}`}
        disabled={value <= 1 && !removable}
        onClick={() => onChange(value - 1)}
      >
        <Icon name="minus" size={18} stroke={2.6} />
      </button>
      <span className={styles.value} aria-live="polite">
        {value}
      </span>
      <button
        type="button"
        className={styles.step}
        aria-label={`Uno más de ${name}`}
        disabled={value >= max}
        onClick={() => onChange(value + 1)}
      >
        <Icon name="plus" size={18} stroke={2.6} />
      </button>
    </div>
  );
}
