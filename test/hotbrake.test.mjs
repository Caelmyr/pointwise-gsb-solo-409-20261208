import test from 'node:test';
import assert from 'node:assert/strict';
import {loadWeight} from '../src/cargo.mjs';
import {dispatch, newHotShift, newShift, selectedProof} from '../src/tickets.mjs';
import {verifyReceipt, receiptCsv} from '../src/receipt.mjs';
import {decode, encode, open, save} from '../src/session.mjs';
import {
  COOL_PER_WAIT,
  DEFAULT_DEADLINE,
  HEAT_LATCH_LIMIT,
  VENT_FLOOR,
  coolWait,
  initialGate,
  ordinaryLockGate,
  planAutoDock,
  plateLockGate,
  quotePlans,
  reconcileGate,
  waitsToCool,
} from '../src/hotbrake.mjs';

const run = (state, ...actions) => actions.reduce(dispatch, state);
const brake = on => ({type: 'brake', on});
const drive = direction => ({type: 'drive', direction});
const waitAction = {type: 'wait'};
const plateAction = {type: 'plateLock'};
const unloadStone = {type: 'unload', id: 'stone', car: 'A'};
const adopt = {type: 'adopt'};
const cardHot = {type: 'card', id: 'hotdown'};

const releaseAndLower = () => run(newHotShift(), brake(false), drive(-1), drive(-1));
const OBS_A4 = {cargo: 'stone', floorA: 4, floorB: 2, stored: 6, spill: 6};

function memoryStorage() {
  const entries = new Map();
  return {getItem: key => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, value)};
}

test('hot gate | opening is the original Lower the stone board with heat 0 and one plate', () => {
  const state = newHotShift();
  assert.equal(state.card, 'hotdown');
  assert.deepEqual(state.shaft, {A: 6, B: 0, braked: true});
  assert.deepEqual(state.energy, {stored: 4, spill: 0, generated: 0, spent: 0});
  assert.equal(state.cargo.stone, 'A');
  assert.equal(loadWeight(state.cargo, 'A'), 5);
  assert.equal(loadWeight(state.cargo, 'B'), 0);
  assert.deepEqual(state.gate, {heat: 0, platesLeft: 1, platesUsed: 0, beats: 0});
  assert.equal(state.heat, 0);
  assert.equal(state.sparePlates, 1);
});

test('hot gate | first real stroke to A5 emits 4, store 6, spill 2, heat 4', () => {
  const state = run(newHotShift(), brake(false), drive(-1));
  const stroke = state.steps.at(-1);
  assert.equal(stroke.work, -4);
  assert.equal(stroke.generated, 4);
  assert.equal(stroke.kept, 2);
  assert.equal(stroke.spill, 2);
  assert.deepEqual(state.shaft, {A: 5, B: 1, braked: false});
  assert.deepEqual(state.energy, {stored: 6, spill: 2, generated: 4, spent: 0});
  assert.equal(state.gate.heat, 4); // the whole emitted energy counts, spill included
  assert.equal(state.gate.beats, 1);
  assert.equal(stroke.heatBefore, 0);
  assert.equal(stroke.heatAfter, 4);
});

test('hot gate | second stroke to A4 keeps store 6, cumulative spill 6, heat 8', () => {
  const a5 = run(newHotShift(), brake(false), drive(-1));
  const state = dispatch(a5, drive(-1));
  assert.deepEqual(state.shaft, {A: 4, B: 2, braked: false});
  assert.equal(state.energy.stored, 6);
  assert.equal(state.energy.spill, 6);
  assert.equal(state.energy.generated, 8);
  assert.equal(state.gate.heat, 8);
  assert.equal(state.gate.beats, 2);
  assert.equal(state.steps.at(-1).spill, 4);
});

test('hot gate | the UI card-switch path reaches the same A4 point with gate armed', () => {
  const state = run(newShift(), cardHot, brake(false), drive(-1), drive(-1));
  assert.equal(state.card, 'hotdown');
  assert.deepEqual(state.actions[0], cardHot);
  assert.equal(state.shaft.A, 4);
  assert.equal(state.gate.heat, 8);
  assert.equal(state.gate.platesLeft, 1);
});

test('hot gate | one A4 wait cools 8 to 6 and costs one beat; ordinary latch is refused and keeps the board', () => {
  const a4 = releaseAndLower();
  const waited = dispatch(a4, waitAction);
  assert.equal(waited.steps.at(-1).type, 'wait');
  assert.equal(waited.steps.at(-1).cooled, 2);
  assert.equal(waited.gate.heat, 6);
  assert.equal(waited.gate.beats, 3);
  assert.equal(waited.shaft.braked, false);

  const snapshot = {shaft: {...waited.shaft}, gate: {...waited.gate},
    steps: waited.steps.length, actions: waited.actions.length};
  assert.throws(() => dispatch(waited, brake(true)), /普通驻闸被拒|Ordinary latch refused/);

  // The rejected action must not change the original board or append a record.
  assert.deepEqual(waited.shaft, snapshot.shaft);
  assert.deepEqual(waited.gate, snapshot.gate);
  assert.equal(waited.steps.length, snapshot.steps);
  assert.equal(waited.actions.length, snapshot.actions);
  assert.equal(waited.shaft.braked, false);
  assert.equal(waited.gate.heat, 6);
  assert.equal(waited.gate.platesUsed, 0);
});

test('hot gate | a second wait brings heat to 4 where the ordinary latch locks', () => {
  const state = run(releaseAndLower(), waitAction, waitAction, brake(true));
  assert.deepEqual(state.shaft, {A: 4, B: 2, braked: true});
  assert.equal(state.gate.heat, 4);
  assert.equal(state.gate.platesUsed, 0);
  assert.equal(state.gate.beats, 5); // 2 descents + 2 waits + 1 lock
  assert.equal(state.steps.at(-1).route, 'ordinary');
});

test('hot gate | the heat boundary is exactly 4 for an ordinary lock', () => {
  assert.doesNotThrow(() => ordinaryLockGate({...initialGate(), heat: HEAT_LATCH_LIMIT}));
  assert.throws(() => ordinaryLockGate({...initialGate(), heat: HEAT_LATCH_LIMIT + 1}), /HOT_BRAKE_TOO_HOT|heat 5/);
  assert.equal(waitsToCool(8), 2);
  assert.equal(waitsToCool(4), 0);
  assert.equal(waitsToCool(5), 1);
  const clamp = coolWait({...initialGate(), heat: 1});
  assert.equal(clamp.cooled, 1);
  assert.equal(clamp.gate.heat, 0);
  assert.equal(COOL_PER_WAIT, 2);
  assert.equal(VENT_FLOOR, 4);
});

test('hot gate | waiting is only legal at released A4 and never locks or unloads', () => {
  const atA5 = run(newHotShift(), brake(false), drive(-1));
  assert.throws(() => dispatch(atA5, waitAction), /A4/);
  const lockedCool = run(releaseAndLower(), waitAction, waitAction, brake(true));
  assert.throws(() => dispatch(lockedCool, waitAction), /先松闸|Release the brake/);
  const plateLocked = dispatch(releaseAndLower(), plateAction);
  assert.throws(() => dispatch(plateLocked, waitAction), /先松闸|Release the brake/);
});

test('hot gate | sacrificing the unique plate locks immediately at A4 with heat retained', () => {
  const state = dispatch(releaseAndLower(), plateAction);
  assert.deepEqual(state.shaft, {A: 4, B: 2, braked: true});
  assert.equal(state.gate.heat, 8); // truthfully retained, not cooled
  assert.deepEqual({left: state.gate.platesLeft, used: state.gate.platesUsed, beats: state.gate.beats},
    {left: 0, used: 1, beats: 3});
  assert.equal(state.steps.at(-1).type, 'plateLock');
  assert.equal(state.steps.at(-1).plateConsumed, 1);

  assert.throws(() => dispatch(releaseAndLower(), {type: 'teleport'}), /regular lift control/);
  const atA5 = run(newHotShift(), brake(false), drive(-1));
  assert.throws(() => dispatch(atA5, plateAction), /A4/);

  // The one plate cannot be spent twice, even after releasing the lock.
  const released = dispatch(state, brake(false));
  assert.throws(() => dispatch(released, plateAction), /已经耗过|NO_SPARE_PLATE/);
});

test('hot gate | an unlocked brake still cannot unload the stone crate', () => {
  const a4 = releaseAndLower();
  assert.throws(() => dispatch(a4, unloadStone), /hold the station brake/i);
  const waited = dispatch(a4, waitAction);
  assert.throws(() => dispatch(waited, unloadStone), /hold the station brake/i);
});

test('hot gate | cooling route delivers through the original unload and adopt keys', () => {
  const delivered = run(releaseAndLower(), waitAction, waitAction, brake(true), unloadStone, adopt);
  const proof = selectedProof(delivered);
  assert.equal(proof.id, 'HOTDOWN-1');
  assert.deepEqual(proof.accepted, {stone: 'A:4'});
  assert.deepEqual(proof.shaft, {A: 4, B: 2, braked: true});
  assert.equal(proof.platesUsed, 0);
  assert.equal(proof.brakeHeat, 4);
  assert.equal(proof.gate.beats, 5);
  const observed = {...OBS_A4, plates: '0'};
  assert.deepEqual(verifyReceipt(proof, observed), {status: 'accepted', wrong: [], missing: []});
});

test('hot gate | plate route proof is accepted by the desk only with independent read 1', () => {
  const delivered = run(releaseAndLower(), plateAction, unloadStone, adopt);
  const proof = selectedProof(delivered);
  assert.equal(proof.platesUsed, 1);
  assert.equal(proof.brakeHeat, 8);
  assert.deepEqual(verifyReceipt(proof, {...OBS_A4, plates: '1'}), {status: 'accepted', wrong: [], missing: []});
  assert.deepEqual(verifyReceipt(proof, {...OBS_A4, plates: '0'}),
    {status: 'refused', wrong: ['plates'], missing: []});
  assert.deepEqual(verifyReceipt(proof, {...OBS_A4, plates: ''}),
    {status: 'waiting', wrong: [], missing: ['plates']});
  assert.deepEqual(verifyReceipt(proof, {...OBS_A4, plates: '2'}),
    {status: 'refused', wrong: ['plates'], missing: []});
  // A cooling-wait ticket reading 0 is accepted (covered above too).
  const coolProof = selectedProof(run(releaseAndLower(), waitAction, waitAction, brake(true), unloadStone, adopt));
  assert.equal(verifyReceipt(coolProof, {...OBS_A4, plates: '0'}).status, 'accepted');
  assert.equal(verifyReceipt(coolProof, {...OBS_A4, plates: '1'}).status, 'refused');
});

test('hot gate | the original five-field receipt check stays byte-for-byte compatible', () => {
  const coolProof = selectedProof(run(releaseAndLower(), waitAction, waitAction, brake(true), unloadStone, adopt));
  assert.deepEqual(verifyReceipt(coolProof, OBS_A4), {status: 'accepted', wrong: [], missing: []});
  const plateProof = selectedProof(run(releaseAndLower(), plateAction, unloadStone, adopt));
  // Without the independent field there is no plate verdict at all.
  assert.deepEqual(verifyReceipt(plateProof, OBS_A4), {status: 'accepted', wrong: [], missing: []});
});

test('hot gate | a refused plate read never changes the real delivery or consumption', () => {
  const state = run(releaseAndLower(), plateAction, unloadStone, adopt);
  const proof = selectedProof(state);
  const frozen = JSON.stringify({proof, state: {cargo: state.cargo, gate: state.gate, steps: state.steps}});
  const result = verifyReceipt(proof, {...OBS_A4, plates: '0'});
  assert.equal(result.status, 'refused');
  assert.equal(JSON.stringify({proof, state: {cargo: state.cargo, gate: state.gate, steps: state.steps}}), frozen);
  assert.equal(state.gate.platesUsed, 1);
  assert.equal(state.cargo.stone, 'A:4');
});

test('hot gate | the quote planner quotes the 5-beat cooling and 3-beat plate plans', () => {
  const quote = quotePlans(releaseAndLower());
  const [cool, plate] = quote.plans;
  assert.equal(cool.id, 'cool');
  assert.deepEqual([cool.waits, cool.totalBeats, cool.heatAtLock, cool.platesUsed], [2, 5, 4, 0]);
  assert.equal(plate.id, 'plate');
  assert.deepEqual([plate.totalBeats, plate.heatAtLock, plate.platesUsed], [3, 8, 1]);
  assert.equal(plate.meetsFastWish, true);
  assert.equal(cool.meetsFastWish, false);
  assert.equal(quote.deadline, DEFAULT_DEADLINE);
  assert.equal(DEFAULT_DEADLINE, 5);
});

test('hot gate | default Auto-dock decides the cooling plan and executes every real beat', () => {
  const a4 = releaseAndLower();
  const result = dispatch(a4, {type: 'autoDock'});
  assert.equal(result.lastDock.status, 'ready');
  assert.equal(result.lastDock.chosen.id, 'cool');
  assert.match(result.lastDock.rationale, /系统自动决定/);
  assert.match(result.lastDock.rationale, /3 拍速卸/);
  assert.deepEqual(result.steps.map(step => step.type),
    ['brake', 'drive', 'drive', 'wait', 'wait', 'brake']);
  assert.deepEqual(result.shaft, {A: 4, B: 2, braked: true});
  assert.equal(result.gate.heat, 4);
  assert.equal(result.gate.platesUsed, 0);
  assert.equal(result.gate.beats, 5);
  assert.deepEqual(result.actions.at(-1),
    {type: 'autoDock', plan: 'cool', deadline: 5, keepPlateHard: false});

  // The feature still ends with the original transfer and adopt keys' model path.
  const proof = selectedProof(run(result, unloadStone, adopt));
  assert.equal(proof.id, 'HOTDOWN-1');
  assert.deepEqual(verifyReceipt(proof, {...OBS_A4, plates: '0'}), {status: 'accepted', wrong: [], missing: []});
});

test('hot gate | tightening the hard deadline to 3 makes Auto choose the plate plan', () => {
  const result = dispatch(releaseAndLower(), {type: 'autoDock', deadline: 3});
  assert.equal(result.lastDock.chosen.id, 'plate');
  assert.match(result.lastDock.rationale, /留备用闸片|spare plate/);
  assert.deepEqual(result.steps.map(step => step.type), ['brake', 'drive', 'drive', 'plateLock']);
  assert.equal(result.gate.heat, 8);
  assert.equal(result.gate.platesUsed, 1);
  assert.equal(result.gate.beats, 3);
  assert.deepEqual(result.actions.at(-1),
    {type: 'autoDock', plan: 'plate', deadline: 3, keepPlateHard: false});
  const proof = selectedProof(run(result, unloadStone, adopt));
  assert.deepEqual(verifyReceipt(proof, {...OBS_A4, plates: '1'}), {status: 'accepted', wrong: [], missing: []});
});

test('hot gate | deadline 2 blocks both plans; the board stays at A4 untouched', () => {
  const a4 = releaseAndLower();
  assert.throws(() => dispatch(a4, {type: 'autoDock', deadline: 2}), /硬条件冲突/);
  assert.equal(a4.shaft.braked, false);
  assert.equal(a4.gate.heat, 8);
  assert.equal(a4.gate.platesUsed, 0);
  assert.equal(a4.steps.length, 3);
  assert.equal(a4.actions.length, 3);
});

test('hot gate | deadline 3 plus hard keep-plate conflicts and stays in place', () => {
  const a4 = releaseAndLower();
  let error;
  try {
    dispatch(a4, {type: 'autoDock', deadline: 3, keepPlateHard: true});
  } catch (caught) {
    error = caught;
  }
  assert.ok(error, 'the conflicting auto-dock must throw');
  assert.match(error.message, /硬条件冲突/);
  assert.equal(error.code, 'DOCK_BLOCKED');
  assert.equal(error.decision.status, 'blocked');
  assert.equal(a4.shaft.A, 4);
  assert.equal(a4.shaft.braked, false);
  assert.equal(a4.gate.heat, 8);
  assert.equal(a4.gate.platesUsed, 0);
  assert.equal(a4.gate.platesLeft, 1);
  assert.equal(a4.steps.length, 3);
  assert.equal(a4.actions.length, 3);
});

test('hot gate | hard keep-plate alone with the default 5-beat cap still chooses cooling', () => {
  const result = dispatch(releaseAndLower(), {type: 'autoDock', keepPlateHard: true});
  assert.equal(result.lastDock.status, 'ready');
  assert.equal(result.lastDock.chosen.id, 'cool');
  assert.equal(result.gate.platesUsed, 0);
  assert.equal(result.shaft.braked, true);
});

test('hot gate | Auto-dock refuses to start away from released A4', () => {
  const atA5 = run(newHotShift(), brake(false), drive(-1));
  assert.throws(() => dispatch(atA5, {type: 'autoDock'}), /A4|Ventilation/);
  const locked = run(releaseAndLower(), plateAction);
  assert.throws(() => dispatch(locked, {type: 'autoDock'}), /already latched|A4/);
});

test('hot gate | manual quote buttons run dockPlan without replacing the system decision', () => {
  const cool = dispatch(releaseAndLower(), {type: 'dockPlan', plan: 'cool'});
  assert.equal(cool.actions.at(-1).type, 'dockPlan');
  assert.equal(cool.lastDock, undefined);
  assert.equal(cool.shaft.braked, true);
  assert.equal(cool.gate.heat, 4);
  assert.equal(cool.gate.platesUsed, 0);

  const plate = dispatch(releaseAndLower(), {type: 'dockPlan', plan: 'plate'});
  assert.deepEqual(plate.actions.at(-1), {type: 'dockPlan', plan: 'plate'});
  assert.equal(plate.gate.platesUsed, 1);
  assert.throws(() => dispatch(releaseAndLower(), {type: 'dockPlan', plan: 'teleport'}), /real docking quote/);
});

test('hot gate | saving after one wait reopens with heat and consumed parts reconciled', () => {
  const storage = memoryStorage();
  const mid = dispatch(releaseAndLower(), waitAction); // heat 6, beats 3, plate unused
  save(storage, mid);
  const reopened = open(storage);
  assert.deepEqual(reopened.shaft, {A: 4, B: 2, braked: false});
  assert.deepEqual(reopened.gate, {heat: 6, platesLeft: 1, platesUsed: 0, beats: 3});
  assert.deepEqual(reconcileGate(reopened.steps), reopened.gate);

  const continued = run(reopened, waitAction, brake(true), unloadStone, adopt);
  const proof = selectedProof(continued);
  assert.equal(proof.brakeHeat, 4);
  assert.equal(proof.platesUsed, 0);
  assert.equal(proof.gate.beats, 5);
  assert.deepEqual(verifyReceipt(proof, {...OBS_A4, plates: '0'}), {status: 'accepted', wrong: [], missing: []});
});

test('hot gate | an auto-cool log survives encode/decode and replays identical gate records', () => {
  const auto = dispatch(releaseAndLower(), {type: 'autoDock'});
  const reopened = decode(encode(auto));
  assert.deepEqual(reopened.gate, auto.gate);
  assert.deepEqual(reopened.shaft, auto.shaft);
  assert.deepEqual(reopened.steps.map(step => step.type), auto.steps.map(step => step.type));
  assert.equal(selectedProof(reopened) === undefined, true);
});

test('hot gate | an auto-plate log survives save/reopen and keeps the consumed plate', () => {
  const storage = memoryStorage();
  const auto = dispatch(releaseAndLower(), {type: 'autoDock', deadline: 3});
  save(storage, auto);
  const reopened = open(storage);
  assert.deepEqual(reopened.gate, {heat: 8, platesLeft: 0, platesUsed: 1, beats: 3});
  assert.equal(reopened.shaft.braked, true);
  const proof = selectedProof(run(reopened, unloadStone, adopt));
  assert.equal(proof.platesUsed, 1);
  assert.deepEqual(verifyReceipt(proof, {...OBS_A4, plates: '1'}), {status: 'accepted', wrong: [], missing: []});
});

test('hot gate | reconciliation reads drives, waits, and plate locks from the real log', () => {
  const state = run(newHotShift(), brake(false), drive(-1), drive(-1), waitAction, waitAction);
  assert.deepEqual(reconcileGate(state.steps), {heat: 4, platesLeft: 1, platesUsed: 0, beats: 4});
  const plateState = run(releaseAndLower(), plateAction);
  assert.deepEqual(reconcileGate(plateState.steps), {heat: 8, platesLeft: 0, platesUsed: 1, beats: 3});
});

test('hot gate | the receipt CSV carries heat and plate evidence for the new steps', () => {
  const plateProof = selectedProof(run(releaseAndLower(), plateAction, unloadStone, adopt));
  const csv = receiptCsv(plateProof);
  assert.match(csv, /HOTDOWN-1,4,plateLock,4,2,true/);
  const plateRow = csv.split('\n').find(line => line.includes(',plateLock,'));
  assert.ok(plateRow.endsWith(',8,1'));
  assert.match(csv, /,brake_heat_after,plate_consumed/);

  const coolProof = selectedProof(run(releaseAndLower(), waitAction, waitAction, brake(true), unloadStone, adopt));
  const waitRows = receiptCsv(coolProof).split('\n').filter(line => line.includes(',wait,'));
  assert.equal(waitRows.length, 2);
  assert.ok(waitRows[0].endsWith(',6,')); // first wait ends heat 6, no plate
  assert.ok(waitRows[1].endsWith(',4,'));
});

test('hot gate | the ordinary Lower the stone ticket keeps its original latch and proof', () => {
  const ordinary = run(newShift(), brake(false), drive(-1), drive(-1), brake(true), unloadStone, adopt);
  const proof = selectedProof(ordinary);
  assert.equal(proof.id, 'DOWN-1');
  assert.equal(proof.platesUsed, 0);
  assert.equal(proof.brakeHeat, 0);
  assert.equal(ordinary.energy.spill, 6);
  assert.deepEqual(verifyReceipt(proof, {...OBS_A4, plates: '0'}), {status: 'accepted', wrong: [], missing: []});
  assert.deepEqual(verifyReceipt(proof, OBS_A4), {status: 'accepted', wrong: [], missing: []});
});

test('hot gate | the Raise the glass ticket is untouched by gate rules', () => {
  const raise = state => run(state, {type: 'card', id: 'up'}, brake(false), drive(1), drive(1), brake(true),
    {type: 'unload', id: 'glass', car: 'A'}, {type: 'unload', id: 'spool', car: 'B'}, adopt);
  const proof = selectedProof(raise(newShift()));
  assert.equal(proof.id, 'UP-1');
  assert.deepEqual(proof.accepted, {glass: 'A:4', spool: 'B:2'});
  assert.equal(proof.platesUsed, 0);
  assert.equal(proof.gate, null);
});
