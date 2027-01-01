/** "Quedan 3", and "Agotado" when there is none. Undefined when there are enough, or when nobody knows. */
export function unitsLeftText(left: number | undefined, prefix: '' | 'Solo ' = ''): string | undefined {
  if (left === undefined) return undefined;
  if (left === 0) return 'Agotado';
  const verb = left === 1 ? 'queda' : 'quedan';
  return prefix ? `${prefix}${verb} ${left}` : `${left === 1 ? 'Queda' : 'Quedan'} ${left}`;
}

/** Why an order cannot have what it asks for. */
export function shortageText(name: string, requested: number, available: number): string {
  if (available === 0) return `Se agotó ${name}.`;
  return `${unitsLeftText(available, 'Solo ')} de ${name} y pediste ${requested}.`;
}
