import { formatSeconds, type TimeToPay } from '../orders/time-left';

/** Said aloud when it starts to matter, and not every second. */
const SPOKEN = [300, 60];

/** "Te quedan 12:34 para pagar". Nothing when nobody knows how long there is. */
export function TimeLeft({ time: { seconds } }: { time: TimeToPay }) {
  if (seconds === undefined) return null;
  const spoken = SPOKEN.findLast((limit) => seconds <= limit);
  return (
    <>
      <span role="timer">
        Te quedan <b>{formatSeconds(seconds)}</b> para pagar.
      </span>
      <span className="visually-hidden" aria-live="polite">
        {spoken !== undefined && `${spoken === 60 ? 'Te queda 1 minuto' : 'Te quedan 5 minutos'} para pagar.`}
      </span>
    </>
  );
}
