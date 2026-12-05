export const bottom = 0;
export const top = 6;
export const platforms = Object.freeze([0, 2, 4, 6]);
export const atPlatform = level => platforms.includes(level);

export function shaftAt(a, braked) {
  if (!Number.isInteger(a) || a < bottom || a > top) throw new RangeError('Choose a real floor of the shaft.');
  if (typeof braked !== 'boolean' || (braked && !atPlatform(a))) {
    throw new RangeError('The station brake can latch only at a platform.');
  }
  return Object.freeze({A: a, B: top - a, braked});
}

export function shiftShaft(shaft, direction) {
  if (![1, -1].includes(direction)) throw new RangeError('One stroke moves exactly one floor.');
  if (shaft.braked) throw new RangeError('Release the station brake before a stroke.');
  return shaftAt(shaft.A + direction, false);
}

export function brakeAt(shaft, braked) {
  if (typeof braked !== 'boolean') throw new TypeError('Set the station brake on or off.');
  if (shaft.braked === braked) return shaft;
  return shaftAt(shaft.A, braked);
}
