'use client';

import { type FormEvent, type HTMLAttributes, type KeyboardEvent, type ReactNode, type RefObject, useEffect, useId, useRef, useState } from 'react';
import { type Card, digitsOf, expiryOf, expiryYears, groupDigits, isCvc, isOver, isTestCard, mayBeTestCard, MONTHS, SAMPLE, TEST_CARDS } from '../payment/test-cards';
import { Button } from '../ui/button';
import field from '../ui/text-field.module.css';
import styles from './card-form.module.css';
import page from './page.module.css';

const ERRORS = {
  'not-test': 'Esa no es una tarjeta de prueba y la borramos. Usa una de las de la lista.',
  number: 'Escribe el número de una tarjeta de prueba.',
  expiry: 'Elige el mes y el año del vencimiento.',
  over: 'Ese vencimiento ya pasó. Elige otro.',
  cvc: 'El CVC tiene 3 dígitos.',
} as const;
type CardError = keyof typeof ERRORS;

/** The shortest number of a real card */
const SHORTEST_CARD = 13;

interface CardFormProps {
  /** Text of the button */
  action: string;
  busy: boolean;
  disabled: boolean;
  /** Sends the card. False when what was written has to go away */
  onPay: (card: Card) => Promise<boolean>;
}

/**
 * The values are only in the fields, which React does not control, and in the card that onPay gets: they are in no
 * state, attribute or storage. It is not a <form>, so the browser has nothing to send and no reason to offer to save it.
 * Edge remembers the month and the year on its own, also with autocomplete off (ADR-017).
 */
export function CardForm({ action, busy, disabled, onPay }: CardFormProps) {
  const number = useRef<HTMLInputElement>(null);
  const month = useRef<HTMLSelectElement>(null);
  const year = useRef<HTMLSelectElement>(null);
  const cvc = useRef<HTMLInputElement>(null);
  const sending = useRef(false);
  const [errors, setErrors] = useState<CardError[]>([]);
  const [years] = useState(() => expiryYears(new Date()));
  const expiryErrorId = useId();

  useEffect(() => {
    const fields = [number.current, month.current, year.current, cvc.current];
    const clear = () => fields.forEach((control) => control && (control.value = ''));
    // The browser can keep the page, or what is in its fields, to show it again
    window.addEventListener('pagehide', clear);
    return () => {
      window.removeEventListener('pagehide', clear);
      clear();
    };
  }, []);

  function write(card?: { number: string; month: string; year: string; cvc: string }) {
    if (number.current) number.current.value = card ? groupDigits(card.number) : '';
    if (month.current) month.current.value = card?.month ?? '';
    if (year.current) year.current.value = card?.year ?? '';
    if (cvc.current) cvc.current.value = card?.cvc ?? '';
  }

  /** It may be the number of a real card: it does not stay, not even to be corrected. */
  function refuseNumber() {
    if (number.current) number.current.value = '';
    setErrors(['not-test']);
  }

  function checkNumber({ currentTarget: input, nativeEvent }: FormEvent<HTMLInputElement>) {
    const typed = (nativeEvent as InputEvent).inputType === 'insertText';
    const { length } = digitsOf(input.value);
    if (length >= (typed ? 16 : SHORTEST_CARD) && !isTestCard(input.value)) refuseNumber();
    else if (length > 0) setErrors((before) => before.filter((error) => error !== 'not-test' && error !== 'number'));
  }

  async function pay() {
    if (sending.current || busy || disabled || !number.current || !month.current || !year.current || !cvc.current) return;
    const card = { number: digitsOf(number.current.value), month: month.current.value, year: year.current.value, cvc: cvc.current.value.trim() };
    const found: CardError[] = [];
    if (!isTestCard(card.number)) {
      found.push(number.current.value ? 'not-test' : 'number');
      number.current.value = '';
    }
    if (!card.month || !card.year) found.push('expiry');
    else if (isOver(card.month, card.year, new Date())) found.push('over');
    if (!isCvc(card.cvc)) found.push('cvc');
    setErrors(found);
    const [first] = found;
    if (first) {
      const wrong = { 'not-test': number, number, expiry: card.month ? year : month, over: month, cvc }[first];
      wrong.current?.focus();
      return;
    }
    sending.current = true;
    const keep = await onPay({ number: card.number, expiry: expiryOf(card.month, card.year), cvc: card.cvc });
    sending.current = false;
    if (keep) return;
    write();
    number.current?.focus();
  }

  const errorOf = (...names: CardError[]) => names.find((name) => errors.includes(name));
  const off = busy || disabled;
  const expiryError = errorOf('expiry', 'over');
  const choice = {
    disabled: off,
    invalid: expiryError !== undefined,
    describedBy: expiryError && expiryErrorId,
    onChange: () => setErrors((before) => before.filter((error) => error !== 'expiry' && error !== 'over')),
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && event.target instanceof HTMLInputElement) void pay();
  };

  return (
    <div role="group" aria-label="Tarjeta" className={styles.form} onKeyDown={onKeyDown}>
      <section className={page.card} aria-labelledby="tarjetas">
        <h2 id="tarjetas" className={page.overline}>
          Tarjetas de prueba
        </h2>
        <ul className={styles.cards}>
          {TEST_CARDS.map(({ number: value, result }) => (
            <li key={value} className={styles.sample}>
              <span>
                <b className={styles.digits}>{groupDigits(value)}</b>
                <span className={page.muted}>{result}</span>
              </span>
              <Button
                size="sm"
                tone="neutral"
                disabled={off}
                aria-label={`Usar la que termina en ${value.slice(-4)}: ${result}`}
                onClick={() => {
                  setErrors([]);
                  write({ number: value, ...SAMPLE });
                }}
              >
                Usar
              </Button>
            </li>
          ))}
        </ul>
      </section>
      <section className={page.card}>
        <Field input={number} label="Número de tarjeta de prueba" maxLength={32} disabled={off} error={errorOf('not-test', 'number')} onInput={checkNumber}
          onBlur={() => number.current && !mayBeTestCard(number.current.value) && refuseNumber()} />
        <fieldset className={styles.expiry}>
          <legend className={`${field.label} ${styles.legend}`}>Vencimiento</legend>
          <div className={styles.pair}>
            <Choice {...choice} select={month} label="Mes" options={MONTHS} />
            <Choice {...choice} select={year} label="Año" options={years} />
          </div>
          {expiryError && <ErrorText id={expiryErrorId} error={expiryError} />}
        </fieldset>
        <Field input={cvc} label="CVC" maxLength={3} disabled={off} error={errorOf('cvc')} />
      </section>
      <div className={page.foot}>
        <Button wide busy={busy} disabled={disabled} onClick={() => void pay()}>
          {action}
        </Button>
      </div>
    </div>
  );
}

interface FieldProps extends Pick<HTMLAttributes<HTMLInputElement>, 'onInput' | 'onBlur'> {
  input: RefObject<HTMLInputElement | null>;
  label: ReactNode;
  maxLength: number;
  disabled: boolean;
  error?: CardError;
}

/** Without name and without value: only the DOM knows what is written. */
function Field({ input, label, error, ...rest }: FieldProps) {
  const id = useId();
  return (
    <div className={field.field}>
      <label className={field.label} htmlFor={id}>
        {label}
      </label>
      <div className={error ? `${field.box} ${styles.invalid}` : field.box}>
        <input
          {...rest}
          ref={input}
          id={id}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          className={field.input}
          aria-invalid={error !== undefined}
          aria-describedby={error && `${id}-error`}
        />
      </div>
      {error && <ErrorText id={`${id}-error`} error={error} />}
    </div>
  );
}

interface ChoiceProps {
  select: RefObject<HTMLSelectElement | null>;
  label: string;
  options: readonly string[];
  disabled: boolean;
  invalid: boolean;
  describedBy?: string;
  onChange: () => void;
}

/** As the fields: without name, and what is chosen is only in the DOM. */
function Choice({ select, label, options, invalid, describedBy, ...rest }: ChoiceProps) {
  const id = useId();
  return (
    <div className={field.field}>
      <label className={styles.part} htmlFor={id}>
        {label}
      </label>
      <div className={invalid ? `${field.box} ${styles.invalid}` : field.box}>
        <select {...rest} ref={select} id={id} autoComplete="off" className={`${field.input} ${styles.choice}`} aria-invalid={invalid} aria-describedby={describedBy}>
          <option value="">Elige</option>
          {options.map((option) => (
            <option key={option}>{option}</option>
          ))}
        </select>
      </div>
    </div>
  );
}

const ErrorText = ({ id, error }: { id: string; error: CardError }) => (
  <span id={id} className={styles.error} role="alert">
    {ERRORS[error]}
  </span>
);
