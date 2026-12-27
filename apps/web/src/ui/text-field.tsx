'use client';

import { type InputHTMLAttributes, type TextareaHTMLAttributes, useId, useState } from 'react';
import { Icon } from './icon';
import styles from './text-field.module.css';

interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id' | 'className' | 'onChange' | 'type'> {
  label: string;
  onValue: (value: string) => void;
  /** Hides the text and adds the button that shows it */
  password?: boolean;
}

interface TextAreaProps extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'id' | 'className' | 'onChange' | 'value'> {
  label: string;
  value: string;
  maxLength: number;
  onValue: (value: string) => void;
}

/** Several lines, with how much of the limit is used. */
export function TextArea({ label, value, maxLength, onValue, ...textarea }: TextAreaProps) {
  const id = useId();
  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={id}>
        {label}
      </label>
      <textarea
        {...textarea}
        id={id}
        value={value}
        maxLength={maxLength}
        aria-describedby={`${id}-count`}
        className={styles.area}
        onChange={(event) => onValue(event.target.value)}
      />
      <span id={`${id}-count`} className={styles.count}>
        {value.length} de {maxLength}
      </span>
    </div>
  );
}

export function TextField({ label, onValue, password = false, ...input }: TextFieldProps) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={id}>
        {label}
      </label>
      <div className={styles.box}>
        <input
          {...input}
          id={id}
          type={password && !visible ? 'password' : 'text'}
          className={styles.input}
          onChange={(event) => onValue(event.target.value)}
        />
        {password && (
          <button
            type="button"
            className={styles.toggle}
            aria-label="Mostrar contraseña"
            aria-pressed={visible}
            onClick={() => setVisible(!visible)}
          >
            <Icon name={visible ? 'eye-off' : 'eye'} size={20} />
          </button>
        )}
      </div>
    </div>
  );
}
