import test from 'node:test';
import assert from 'node:assert/strict';
import {atPlatform, brakeAt, shaftAt, shiftShaft} from '../src/shaft.mjs';
import {loadMap, loadWeight, transferCargo} from '../src/cargo.mjs';
import {applyWork, initialEnergy} from '../src/drive.mjs';
import {assess, dispatch, newShift, selectedProof} from '../src/tickets.mjs';
import {imageProof, meter, receiptCsv, verifyReceipt} from '../src/receipt.mjs';
import {decode, encode, open, save} from '../src/session.mjs';

const run = (state, ...actions) => actions.reduce(dispatch, state);
const brake = on => ({type: 'brake', on});
const drive = direction => ({type: 'drive', direction});
const card = id => ({type: 'card', id});
const unload = (id, car) => ({type: 'unload', id, car});
const adopt = {type: 'adopt'};
const lower = () => run(newShift(), brake(false), drive(-1), drive(-1), brake(true), unload('stone', 'A'), adopt);
const raise = state => run(state, card('up'), brake(false), drive(1), drive(1), brake(true), unload('glass', 'A'), unload('spool', 'B'), adopt);

function memoryStorage() {
  const entries = new Map();
  return {getItem: key => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, value)};
}

test('shaft | one actual stroke moves the paired cabins together', () => {
  const first = shiftShaft(shaftAt(6, false), -1);
  assert.deepEqual(first, {A: 5, B: 1, braked: false});
  assert.deepEqual(shiftShaft(first, -1), {A: 4, B: 2, braked: false});
});
test('shaft | an already latched brake does not create a stroke', () => {
  const shaft = shaftAt(4, true);
  assert.equal(brakeAt(shaft, true), shaft);
  assert.equal(atPlatform(shaft.B), true);
});
test('shaft | an odd floor rejects a direct attempt to latch', () => {
  const between = shaftAt(5, false);
  assert.throws(() => brakeAt(between, true), /only at a platform/);
  assert.equal(between.braked, false);
});
test('shaft | a live brake refuses drive even in the downhill direction', () => {
  const held = shaftAt(6, true);
  assert.throws(() => shiftShaft(held, -1), /release the station brake/i);
  assert.deepEqual(held, {A: 6, B: 0, braked: true});
});
test('shaft | zero, repeated, and out-of-shaft motion are refused', () => {
  const bottom = shaftAt(0, false);
  assert.throws(() => shiftShaft(bottom, 0), /exactly one floor/);
  assert.throws(() => shiftShaft(bottom, 2), /exactly one floor/);
  assert.throws(() => shiftShaft(bottom, -1), /real floor/);
});

test('cargo | unloading the real stone transfers its one identity to A4', () => {
  const original = loadMap('down');
  const moved = transferCargo(original, shaftAt(4, true), 'stone', 'A', 'unload');
  assert.equal(moved.stone, 'A:4');
  assert.equal(loadWeight(moved, 'A'), 0);
  assert.equal(original.stone, 'A');
});
test('cargo | changing one car preserves the other source identity', () => {
  const original = loadMap('down');
  const moved = transferCargo(original, shaftAt(6, true), 'plate', 'B', 'load');
  assert.equal(loadWeight(moved, 'A'), 5);
  assert.equal(loadWeight(moved, 'B'), 3);
  assert.equal(moved.glass, 'A:2');
});
test('cargo | a braked platform cannot take cargo from a different floor', () => {
  assert.throws(() => transferCargo(loadMap('down'), shaftAt(6, true), 'glass', 'A', 'load'), /not at this loading point/);
});
test('cargo | a moving cabin cannot transfer cargo through a platform', () => {
  assert.throws(() => transferCargo(loadMap('down'), shaftAt(4, false), 'stone', 'A', 'unload'), /hold the station brake/i);
  assert.throws(() => transferCargo(loadMap('down'), shaftAt(5, false), 'stone', 'A', 'unload'), /hold the station brake/i);
});
test('cargo | loading beyond the rating blocks the entire transfer', () => {
  const original = loadMap('down');
  assert.throws(() => transferCargo(original, shaftAt(2, true), 'glass', 'A', 'load'), /six-unit load rating/);
  assert.equal(loadWeight(original, 'A'), 5);
  assert.equal(original.glass, 'A:2');
});

test('drive | signed uphill work uses the cargo difference and friction', () => {
  const first = applyWork(initialEnergy(4), 1, 2, 1);
  assert.equal(first.work, 2);
  assert.equal(first.store.stored, 2);
  const second = applyWork(first.store, 1, 2, 1);
  assert.equal(second.store.stored, 0);
  assert.equal(second.store.spent, 4);
});
test('drive | a full store sheds an entire downhill generated stroke', () => {
  const result = applyWork(initialEnergy(6), -1, 5, 0);
  assert.equal(result.work, -4);
  assert.deepEqual([result.kept, result.spill, result.store.stored], [0, 4, 6]);
});
test('drive | a partial store keeps only the energy that fits', () => {
  const first = applyWork(initialEnergy(4), -1, 5, 0);
  const second = applyWork(first.store, -1, 5, 0);
  assert.deepEqual([first.work, first.kept, first.spill, second.work, second.kept, second.spill], [-4, 2, 2, -4, 0, 4]);
  const total = second.store;
  assert.equal(total.stored - 4 + total.spill + total.spent, total.generated);
  assert.deepEqual(total, {stored: 6, spill: 6, generated: 8, spent: 0});
});
test('drive | insufficient energy returns the unchanged store', () => {
  const store = initialEnergy(1);
  const result = applyWork(store, 1, 2, 1);
  assert.deepEqual(result, {accepted: false, store, work: 2, short: 1});
  assert.equal(result.store, store);
});
test('drive | invalid stroke direction, weights, and initial charge reject', () => {
  assert.throws(() => applyWork(initialEnergy(3), 0, 5, 0), /unit stroke/);
  assert.throws(() => applyWork(initialEnergy(3), 1, -1, 0), /nonnegative whole/);
  assert.throws(() => initialEnergy(7), /fit/);
});

test('tickets | the normal downhill delivery adopts its real unloading', () => {
  const state = lower();
  assert.deepEqual(selectedProof(state).accepted, {stone: 'A:4'});
  assert.deepEqual(assess(state), {parked: true, missing: [], qualified: true});
  assert.throws(() => dispatch(state, adopt), /already has an adopted delivery/);
});
test('tickets | even a braked stop without unload stays due', () => {
  const state = run(newShift(), brake(false), drive(-1), drive(-1), brake(true));
  assert.deepEqual(assess(state), {parked: true, missing: ['stone'], qualified: false});
  assert.throws(() => dispatch(state, adopt), /actual cargo/);
});
test('tickets | passing the receiving floor cannot adopt cargo', () => {
  const state = run(newShift(), brake(false), drive(-1), drive(-1));
  assert.equal(state.shaft.A, 4);
  assert.equal(assess(state).parked, false);
  assert.throws(() => dispatch(state, adopt), /park at the receiving floor/i);
  assert.equal(state.proofs.length, 0);
});
test('tickets | a ticket with paired cabin drops preserves the earlier proof', () => {
  const previous = lower();
  const next = raise(previous);
  assert.deepEqual(selectedProof(next).accepted, {glass: 'A:4', spool: 'B:2'});
  assert.equal(selectedProof(next).energy.stored, 0);
  assert.equal(next.proofs[0], selectedProof(previous));
  assert.equal(next.proofs[0].energy.spill, 6);
});
test('tickets | a real underpowered return preserves the accepted stroke log', () => {
  const state = run(newShift(), card('up'), brake(false), drive(1), drive(1));
  const coast = dispatch(state, drive(-1));
  assert.deepEqual([coast.shaft.A, coast.energy.stored, coast.steps.at(-1).work], [3, 0, 0]);
  assert.throws(() => dispatch(state, drive(1)), /short by 2/);
  assert.equal(state.shaft.A, 4);
  assert.equal(state.steps.length, 3);
});

test('receipt | the receiving meter accepts independently observed real values', () => {
  const proof = selectedProof(lower());
  const observed = {cargo: 'stone', floorA: 4, floorB: 2, stored: 6, spill: 6};
  assert.deepEqual(meter(proof), observed);
  assert.deepEqual(verifyReceipt(proof, observed), {status: 'accepted', wrong: [], missing: []});
});
test('receipt | omitting a real zero waits for the missing field', () => {
  const proof = selectedProof(raise(newShift()));
  assert.deepEqual(verifyReceipt(proof, {...meter(proof), spill: ''}), {status: 'waiting', wrong: [], missing: ['spill']});
  assert.equal(verifyReceipt(proof, {...meter(proof), cargo: 'spool, glass', spill: '0'}).status, 'accepted');
});
test('receipt | equal floors and store cannot hide the wrong real spill', () => {
  const proof = selectedProof(lower());
  assert.deepEqual(verifyReceipt(proof, {...meter(proof), spill: 0}), {status: 'refused', wrong: ['spill'], missing: []});
});
test('receipt | the CSV and image model use the adopted real strokes', () => {
  const proof = selectedProof(lower());
  assert.match(receiptCsv(proof), /DOWN-1,2,drive,5,1,false,,,,5,0,-4,4,6,4,2,2/);
  assert.match(receiptCsv(proof), /DOWN-1,5,unload,4,2,true,stone,A,A:4/);
  assert.deepEqual(imageProof(proof).stations, [{a: 5, b: 1, stored: 6}, {a: 4, b: 2, stored: 6}]);
});
test('receipt | the public exports refuse a shift without delivery evidence', () => {
  assert.throws(() => receiptCsv(selectedProof(newShift())), /adopt an actual receiving ticket/i);
  assert.throws(() => verifyReceipt(null, {cargo: 'stone'}), /adopt an actual receiving ticket/i);
});

test('session | a saved midstroke shift resumes from the actual position and charge', () => {
  const store = memoryStorage();
  const state = run(newShift(), brake(false), drive(-1));
  save(store, state);
  const reopened = open(store);
  assert.deepEqual(reopened.shaft, {A: 5, B: 1, braked: false});
  assert.deepEqual(reopened.energy, {stored: 6, spill: 2, generated: 4, spent: 0});
  assert.equal(dispatch(reopened, drive(-1)).energy.spill, 6);
});
test('session | a new or empty encoded shift has no adopted evidence', () => {
  const state = decode(encode(newShift()));
  assert.deepEqual(state.actions, []);
  assert.equal(selectedProof(state), undefined);
});
test('session | the public decoder rejects a bad replay, version, and empty local slot', () => {
  assert.throws(() => decode('{"version":2,"actions":[]}'), /version 1/);
  assert.throws(() => decode('{"version":1,"actions":[{"type":"drive","direction":-1}]}'), /step 1.*brake/i);
  assert.throws(() => decode('{"version":1,"actions":[{"type":"teleport"}]}'), /step 1.*regular lift/i);
  assert.throws(() => open(memoryStorage()), /no shift has been saved/i);
});
test('session | saved delivery evidence retains the selected original after a new ticket', () => {
  const state = run(raise(lower()), {type: 'pick', id: 'DOWN-1'}, card('up'));
  const reopened = decode(encode(state));
  assert.equal(reopened.card, 'up');
  assert.equal(selectedProof(reopened).id, 'DOWN-1');
  assert.equal(receiptCsv(selectedProof(reopened)), receiptCsv(state.proofs[0]));
});
test('session | nested action properties cannot replace the physical replay', () => {
  const state = decode('{"version":1,"actions":[{"type":"brake","on":false},{"type":"drive","direction":-1,"energy":{"stored":120}}]}');
  assert.equal(state.energy.stored, 6);
  assert.deepEqual(state.actions.at(-1), {type: 'drive', direction: -1});
});
