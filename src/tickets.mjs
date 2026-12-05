import {brakeAt, shaftAt, shiftShaft} from './shaft.mjs';
import {loadMap, loadWeight, transferCargo} from './cargo.mjs';
import {applyWork, initialEnergy} from './drive.mjs';

export const cards = Object.freeze({
  down: Object.freeze({title: 'Lower the stone', a: 6, battery: 4, targetA: 4, cargo: Object.freeze({stone: 'A:4'})}),
  up: Object.freeze({title: 'Raise the glass', a: 2, battery: 4, targetA: 4, cargo: Object.freeze({glass: 'A:4', spool: 'B:2'})}),
});

function prepare(id) {
  if (!Object.hasOwn(cards, id)) throw new RangeError('Choose an original shift ticket.');
  const card = cards[id];
  return {card: id, shaft: shaftAt(card.a, true), cargo: loadMap(id), energy: initialEnergy(card.battery), steps: [], adopted: false};
}

export function newShift() {
  return {...prepare('down'), actions: [], proofs: [], selected: ''};
}

export function assess(state) {
  const card = cards[state.card];
  const missing = Object.keys(card.cargo).filter(key => state.cargo[key] !== card.cargo[key]);
  const parked = state.shaft.A === card.targetA && state.shaft.braked;
  return {parked, missing, qualified: parked && missing.length === 0};
}

function freezeProof(state) {
  if (state.adopted) throw new RangeError('This ticket already has an adopted delivery.');
  if (!assess(state).qualified) throw new RangeError('Park at the receiving floor and unload this ticket’s actual cargo.');
  const id = `${state.card.toUpperCase()}-${state.proofs.length + 1}`;
  const accepted = Object.freeze({...cards[state.card].cargo});
  const proof = Object.freeze({id, card: state.card, shaft: state.shaft, cargo: state.cargo, energy: state.energy,
    steps: Object.freeze([...state.steps]), accepted});
  return {...state, selected: id, adopted: true, proofs: [...state.proofs, proof]};
}

export function dispatch(state, input) {
  const number = state.actions.length + 1;
  let next;
  let action;
  switch (input?.type) {
    case 'card':
      action = {type: 'card', id: input.id};
      next = {...state, ...prepare(input.id)};
      break;
    case 'brake': {
      const shaft = brakeAt(state.shaft, input.on);
      if (shaft === state.shaft) return state;
      action = {type: 'brake', on: input.on};
      const step = Object.freeze({number, ...action, shaft});
      next = {...state, shaft, steps: [...state.steps, step]};
      break;
    }
    case 'drive': {
      const shaft = shiftShaft(state.shaft, input.direction);
      const massA = loadWeight(state.cargo, 'A');
      const massB = loadWeight(state.cargo, 'B');
      const result = applyWork(state.energy, input.direction, massA, massB);
      if (!result.accepted) throw new RangeError(`This stroke needs ${result.work} units. The store is short by ${result.short}.`);
      action = {type: 'drive', direction: input.direction};
      const step = Object.freeze({number, ...action, before: state.shaft, shaft, massA, massB,
        energyBefore: state.energy.stored, ...result});
      next = {...state, shaft, energy: result.store, steps: [...state.steps, step]};
      break;
    }
    case 'load':
    case 'unload': {
      const cargo = transferCargo(state.cargo, state.shaft, input.id, input.car, input.type);
      action = {type: input.type, car: input.car, id: input.id};
      const step = Object.freeze({number, ...action, shaft: state.shaft, from: state.cargo[input.id], to: cargo[input.id]});
      next = {...state, cargo, steps: [...state.steps, step]};
      break;
    }
    case 'adopt':
      action = {type: 'adopt'};
      next = freezeProof(state);
      break;
    case 'pick':
      if (!state.proofs.some(item => item.id === input.id)) throw new RangeError('Select a real adopted shift.');
      if (state.selected === input.id) return state;
      action = {type: 'pick', id: input.id};
      next = {...state, selected: input.id};
      break;
    default:
      throw new RangeError('Choose a regular lift control.');
  }
  return {...next, actions: [...state.actions, Object.freeze(action)]};
}

export const selectedProof = state => state.proofs.find(proof => proof.id === state.selected);
