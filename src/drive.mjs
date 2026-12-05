export const batteryCapacity = 6;
export const friction = 1;

export function initialEnergy(stored) {
  if (!Number.isInteger(stored) || stored < 0 || stored > batteryCapacity) {
    throw new RangeError('Initial energy must fit in the six-unit store.');
  }
  return Object.freeze({stored, spill: 0, generated: 0, spent: 0});
}

export function applyWork(store, direction, massA, massB) {
  if (![1, -1].includes(direction) || ![massA, massB].every(value => Number.isSafeInteger(value) && value >= 0)) {
    throw new RangeError('Use a unit stroke and two nonnegative whole cargo weights.');
  }
  const work = direction * (massA - massB) + friction;
  const generated = Math.max(0, -work);
  const spent = Math.max(0, work);
  const kept = Math.min(batteryCapacity - store.stored, generated);
  const spill = generated - kept;
  if (spent > store.stored) return {accepted: false, store, work, short: spent - store.stored};
  const next = Object.freeze({stored: store.stored + kept - spent, spill: store.spill + spill,
    generated: store.generated + generated, spent: store.spent + spent});
  return Object.freeze({accepted: true, store: next, work, generated, kept, spill, spent});
}
