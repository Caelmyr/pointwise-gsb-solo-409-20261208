import {dispatch, newShift} from './tickets.mjs';

export const storageKey = 'return-lift/shift-v1';

export function encode(state) {
  return JSON.stringify({version: 1, actions: state.actions}, null, 2);
}

export function decode(text) {
  const record = JSON.parse(text);
  if (record?.version !== 1 || !Array.isArray(record.actions) || record.actions.length > 2048) {
    throw new RangeError('Select a version 1 Return Lift shift log.');
  }
  return record.actions.reduce((state, action, index) => {
    try {
      return dispatch(state, action);
    } catch (error) {
      throw new RangeError(`Could not replay step ${index + 1}. ${error.message}`, {cause: error});
    }
  }, newShift());
}

export function save(storage, state) {
  storage.setItem(storageKey, encode(state));
}

export function open(storage) {
  const original = storage.getItem(storageKey);
  if (original === null) throw new RangeError('No shift has been saved.');
  return decode(original);
}
