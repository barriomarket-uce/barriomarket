/** Milliseconds that always go forward at the same pace, whatever the clock of the device says. */
export const monotonicNow = (): number => performance.now();
