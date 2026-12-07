import {dispatch, newShift} from './tickets.mjs';
import {gateMatchesRecord} from './hotbrake.mjs';

export const storageKey = 'return-lift/shift-v1';

export function encode(state) {
  return JSON.stringify({version: 1, card: state.card ?? 'down', actions: state.actions}, null, 2);
}

export function decode(text) {
  const record = JSON.parse(text);
  if (record?.version !== 1 || !Array.isArray(record.actions) || record.actions.length > 2048) {
    throw new RangeError('Select a version 1 Return Lift shift log.');
  }
  // Logs produced through the ticket selector already record their card switch.
  // Logs built from a ticket factory (or older callers) only carry `card`; seed
  // the matching opening so hot-gate state replays from the right manifest.
  const recordsCard = record.actions.some(action => action?.type === 'card');
  let initial = newShift();
  if (!recordsCard && typeof record.card === 'string' && record.card !== 'down') {
    initial = dispatch(initial, {type: 'card', id: record.card});
  }
  const state = record.actions.reduce((current, action, index) => {
    try {
      return dispatch(current, action);
    } catch (error) {
      throw new RangeError(`Could not replay step ${index + 1}. ${error.message}`, {cause: error});
    }
  }, initial);
  // Re-open cross-check: current brake temperature and consumed spare plates
  // must reconcile against the real ascent/descent, cooling, and lock records.
  if (state.gate && !gateMatchesRecord(state)) {
    throw new RangeError('The saved hot-brake record does not reconcile with its stroke and cooling log.');
  }
  return state;
}

export function save(storage, state) {
  storage.setItem(storageKey, encode(state));
}

export function open(storage) {
  const original = storage.getItem(storageKey);
  if (original === null) throw new RangeError('No shift has been saved.');
  return decode(original);
}
