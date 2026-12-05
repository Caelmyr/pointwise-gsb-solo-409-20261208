import {atPlatform} from './shaft.mjs';

export const cargo = Object.freeze({
  stone: Object.freeze({label: 'Stone crate', weight: 5}),
  glass: Object.freeze({label: 'Glass case', weight: 2}),
  spool: Object.freeze({label: 'Cord spool', weight: 1}),
  plate: Object.freeze({label: 'Setting plate', weight: 3}),
});
export const cars = Object.freeze(['A', 'B']);
const rating = 6;
const starts = Object.freeze({
  down: Object.freeze({stone: 'A', glass: 'A:2', spool: 'B:4', plate: 'B:0'}),
  up: Object.freeze({stone: 'A:0', glass: 'A', spool: 'B', plate: 'B:6'}),
});

export function loadMap(card) {
  if (!Object.hasOwn(starts, card)) throw new RangeError('Select an original cargo manifest.');
  return starts[card];
}

export function loadWeight(holdings, car) {
  return Object.keys(cargo).reduce((weight, id) => weight + (holdings[id] === car ? cargo[id].weight : 0), 0);
}

export function transferCargo(holdings, shaft, id, car, direction) {
  if (!Object.hasOwn(cargo, id) || !cars.includes(car) || !['load', 'unload'].includes(direction)) {
    throw new RangeError('Choose a known cargo, a cabin, and a transfer direction.');
  }
  const floor = shaft[car];
  if (!shaft.braked || !atPlatform(floor)) throw new RangeError('Hold the station brake at a platform before moving cargo.');
  const dock = `${car}:${floor}`;
  const source = direction === 'load' ? dock : car;
  const target = direction === 'load' ? car : dock;
  if (holdings[id] !== source) throw new RangeError('That cargo is not at this loading point.');
  if (target === car && loadWeight(holdings, car) + cargo[id].weight > rating) {
    throw new RangeError(`Cabin ${car} would exceed its six-unit load rating.`);
  }
  return Object.freeze({...holdings, [id]: target});
}
