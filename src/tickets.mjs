import {brakeAt, shaftAt, shiftShaft} from './shaft.mjs';
import {loadMap, loadWeight, transferCargo} from './cargo.mjs';
import {applyWork, initialEnergy} from './drive.mjs';
import {
  COOL_PER_WAIT,
  HEAT_LATCH_LIMIT,
  HOT_CARD,
  VENT_FLOOR,
  addStrokeHeat,
  coolWait,
  initialGate,
  ordinaryLockGate,
  planAutoDock,
  plateLockGate,
  quotePlans,
} from './hotbrake.mjs';

export const cards = Object.freeze({
  down: Object.freeze({title: 'Lower the stone', a: 6, battery: 4, targetA: 4, cargo: Object.freeze({stone: 'A:4'})}),
  up: Object.freeze({title: 'Raise the glass', a: 2, battery: 4, targetA: 4, cargo: Object.freeze({glass: 'A:4', spool: 'B:2'})}),
  // 「热闸下放」关: the original Lower-the-stone opening plus the hot brake gate.
  hotdown: Object.freeze({
    title: 'Lower the stone · Hot-brake gate / 热闸下放',
    a: 6, battery: 4, targetA: 4, hot: true,
    heatLimit: HEAT_LATCH_LIMIT, coolPerWait: COOL_PER_WAIT, ventFloor: VENT_FLOOR,
    cargo: Object.freeze({stone: 'A:4'}),
  }),
});

const CARD_ALIASES = new Set([
  HOT_CARD, 'hot', 'hotgate', 'hot-gate', 'hot-brake', 'hot-brake-down', 'hot-down', 'rezhaxiafang',
]);

export function normalizeCardId(id) {
  if (CARD_ALIASES.has(id)) return HOT_CARD;
  if (Object.hasOwn(cards, id)) return id;
  throw new RangeError('Choose an original shift ticket.');
}

function prepare(id) {
  const cardId = normalizeCardId(id);
  const card = cards[cardId];
  const state = {
    card: cardId,
    shaft: shaftAt(card.a, true),
    cargo: loadMap(cardId === HOT_CARD ? 'down' : cardId),
    energy: initialEnergy(card.battery),
    steps: [],
    adopted: false,
  };
  if (card.hot) {
    const gate = initialGate();
    // `gate` is canonical; `hot` is an alias and the scalar mirrors stay in
    // sync through every gate transition via gatePatch().
    state.gate = gate;
    state.hot = gate;
    state.heat = gate.heat;
    state.brakeHeat = gate.heat;
    state.sparePlates = gate.platesLeft;
    state.platesUsed = gate.platesUsed;
    state.gateBeats = gate.beats;
  }
  return state;
}

export function newShift() {
  return {...prepare('down'), actions: [], proofs: [], selected: ''};
}

// The same original Lower-the-stone opening with the hot-brake gate armed.
export function newHotShift() {
  return {...prepare(HOT_CARD), actions: [], proofs: [], selected: ''};
}

export function assess(state) {
  const card = cards[state.card] ?? cards.down;
  const missing = Object.keys(card.cargo).filter(key => state.cargo[key] !== card.cargo[key]);
  const parked = state.shaft.A === card.targetA && state.shaft.braked;
  return {parked, missing, qualified: parked && missing.length === 0};
}

function gatePatch(gate) {
  return {
    gate, hot: gate, heat: gate.heat, brakeHeat: gate.heat,
    sparePlates: gate.platesLeft, platesUsed: gate.platesUsed, gateBeats: gate.beats,
  };
}

const isHot = state => state.card === HOT_CARD && Boolean(state.gate);

function freezeProof(state) {
  if (state.adopted) throw new RangeError('This ticket already has an adopted delivery.');
  if (!assess(state).qualified) throw new RangeError('Park at the receiving floor and unload this ticket’s actual cargo.');
  const id = `${state.card.toUpperCase()}-${state.proofs.length + 1}`;
  const accepted = Object.freeze({...cards[state.card].cargo});
  const gate = state.gate ? Object.freeze({
    heat: state.gate.heat,
    platesLeft: state.gate.platesLeft,
    platesUsed: state.gate.platesUsed,
    beats: state.gate.beats,
  }) : null;
  const proof = Object.freeze({
    id, card: state.card, shaft: state.shaft, cargo: state.cargo, energy: state.energy,
    steps: Object.freeze([...state.steps]), accepted, gate,
    platesUsed: state.gate ? state.gate.platesUsed : 0,
    brakeHeat: state.gate ? state.gate.heat : 0,
    gateBeats: state.gate ? state.gate.beats : null,
  });
  return {...state, selected: id, adopted: true, proofs: [...state.proofs, proof]};
}

// Execute one of the two quoted docking plans with REAL beats / plate use.
// Used both by the manual quote buttons (`dockPlan`) and by `autoDock` after
// the system planner has made its own decision.
function runDockPlan(state, planId) {
  const quote = quotePlans(state, {deadline: 999, keepPlateHard: false});
  const plan = quote.plans.find(item => item.id === planId);
  if (!plan) throw new RangeError('Choose a real docking quote: cool or plate.');
  if (!plan.physicallyAvailable) {
    if (state.shaft.braked) throw new RangeError('The brake is already latched. Unload the stone and adopt the delivery.');
    if (state.shaft.A !== VENT_FLOOR) throw new RangeError('The docking plans start at the A4 ventilation position.');
    throw new RangeError('The quoted plan is not physically available right now.');
  }
  const steps = [...state.steps];
  let shaft = state.shaft;
  let gate = state.gate;
  let seq = state.steps.length;
  const push = step => steps.push(Object.freeze({number: ++seq, ...step}));

  if (plan.id === 'cool') {
    for (let i = 0; i < plan.waits; i += 1) {
      const heatBefore = gate.heat;
      const cooled = coolWait(gate);
      gate = cooled.gate;
      push({type: 'wait', shaft: state.shaft, heatBefore, heatAfter: gate.heat,
        cooled: cooled.cooled, store: state.energy});
    }
    const heatBeforeLock = gate.heat;
    gate = ordinaryLockGate(gate); // the quote guarantees heat <= 4 here
    shaft = brakeAt(state.shaft, true);
    push({type: 'brake', on: true, shaft, route: 'ordinary',
      heatBefore: heatBeforeLock, heatAfter: gate.heat, store: state.energy});
  } else {
    const heatBefore = gate.heat;
    gate = plateLockGate(gate); // throws if the unique plate is already spent
    shaft = brakeAt(state.shaft, true);
    push({type: 'plateLock', shaft, route: 'plate', heatBefore, heatAfter: gate.heat,
      plateConsumed: 1, platesLeft: gate.platesLeft, store: state.energy});
  }

  return {next: {...state, shaft, ...gatePatch(gate), steps, lastDock: undefined}, plan};
}

export function dispatch(state, input) {
  let next;
  let action;
  switch (input?.type) {
    case 'card':
      action = {type: 'card', id: normalizeCardId(input.id)};
      next = {...state, ...prepare(input.id)};
      break;

    case 'brake': {
      const shaft = brakeAt(state.shaft, input.on);
      if (shaft === state.shaft) return state;

      // Hot gate: a latched brake is either an ordinary heat-limited latch or
      // the emergency spare-plate lock (via the plate flag alias).
      if (isHot(state) && input.on && (input.plate === true || input.route === 'plate')) {
        const heatBefore = state.gate.heat;
        const gate = plateLockGate(state.gate);
        const lockedShaft = brakeAt(state.shaft, true);
        action = {type: 'plateLock'};
        const step = Object.freeze({number: state.steps.length + 1, ...action,
          shaft: lockedShaft, route: 'plate', heatBefore, heatAfter: gate.heat,
          plateConsumed: 1, platesLeft: gate.platesLeft, store: state.energy});
        next = {...state, shaft: lockedShaft, ...gatePatch(gate), steps: [...state.steps, step]};
        break;
      }

      if (isHot(state) && input.on) {
        const heatBefore = state.gate.heat;
        const gate = ordinaryLockGate(state.gate); // throws when heat > 4; state untouched
        action = {type: 'brake', on: true};
        const step = Object.freeze({number: state.steps.length + 1, ...action, shaft,
          route: 'ordinary', heatBefore, heatAfter: gate.heat, store: state.energy});
        next = {...state, shaft, ...gatePatch(gate), steps: [...state.steps, step]};
        break;
      }

      action = {type: 'brake', on: input.on};
      const step = Object.freeze({number: state.steps.length + 1, ...action, shaft});
      next = {...state, shaft, steps: [...state.steps, step]};
      break;
    }

    case 'wait':
    case 'cool':
    case 'vent':
    case 'waitBeat':
    case 'ventilate': {
      if (!isHot(state)) throw new RangeError('The ventilation wait belongs to the Hot-brake descent gate.');
      if (state.shaft.A !== VENT_FLOOR) {
        throw new RangeError('A4 的通风位才能等拍冷却：Ventilation cooling is only available at the A4 platform.');
      }
      if (state.shaft.braked) {
        throw new RangeError('先松闸再通风等待；等待只降闸温，不会顺便驻闸或卸货。');
      }
      const heatBefore = state.gate.heat;
      const cooled = coolWait(state.gate);
      const gate = cooled.gate;
      action = {type: 'wait'};
      const step = Object.freeze({number: state.steps.length + 1, ...action, shaft: state.shaft,
        heatBefore, heatAfter: gate.heat, cooled: cooled.cooled, store: state.energy});
      next = {...state, ...gatePatch(gate), steps: [...state.steps, step]};
      break;
    }

    case 'plateLock':
    case 'plateBrake':
    case 'sacrificePlate':
    case 'sacrificeSparePlate':
    case 'sacrifice':
    case 'usePlate':
    case 'useSparePlate':
    case 'emergencyLock':
    case 'emergencyBrake':
    case 'hotLock':
    case 'hotPlateLock': {
      if (!isHot(state)) throw new RangeError('The spare-plate lock belongs to the Hot-brake descent gate.');
      if (state.shaft.A !== VENT_FLOOR) throw new RangeError('只能在 A4 牺牲唯一备用闸片立即锁闸。');
      if (state.shaft.braked) throw new RangeError('The brake is already latched.');
      const heatBefore = state.gate.heat;
      const gate = plateLockGate(state.gate);
      const shaft = brakeAt(state.shaft, true);
      action = {type: 'plateLock'};
      const step = Object.freeze({number: state.steps.length + 1, ...action, shaft, route: 'plate',
        heatBefore, heatAfter: gate.heat, plateConsumed: 1, platesLeft: gate.platesLeft,
        store: state.energy});
      next = {...state, shaft, ...gatePatch(gate), steps: [...state.steps, step]};
      break;
    }

    case 'dockPlan': {
      const planned = runDockPlan(state, input.plan);
      action = {type: 'dockPlan', plan: planned.plan.id};
      next = planned.next;
      break;
    }

    case 'autoDock':
    case 'auto':
    case 'autodock':
    case 'autoPark':
    case 'dockAuto': {
      if (!isHot(state)) throw new RangeError('Auto-dock is part of the Hot-brake descent gate.');
      const decision = planAutoDock(state, {deadline: input.deadline, keepPlateHard: input.keepPlateHard});
      if (decision.status === 'blocked') {
        const error = new RangeError(decision.rationale);
        error.code = 'DOCK_BLOCKED';
        error.decision = decision;
        throw error;
      }
      const planned = runDockPlan(state, decision.chosen.id);
      action = {
        type: 'autoDock', plan: decision.chosen.id,
        deadline: decision.deadline, keepPlateHard: decision.keepPlateHard,
      };
      next = {...planned.next, lastDock: decision};
      break;
    }

    case 'drive': {
      const shaft = shiftShaft(state.shaft, input.direction);
      const massA = loadWeight(state.cargo, 'A');
      const massB = loadWeight(state.cargo, 'B');
      const result = applyWork(state.energy, input.direction, massA, massB);
      if (!result.accepted) {
        throw new RangeError(`This stroke needs ${result.work} units. The store is short by ${result.short}.`);
      }
      action = {type: 'drive', direction: input.direction};
      let patch = {};
      let gateInfo = {};
      if (isHot(state)) {
        const heatBefore = state.gate.heat;
        const gate = addStrokeHeat(state.gate, result.generated);
        gateInfo = {heatBefore, heatAfter: gate.heat};
        patch = gatePatch(gate);
      }
      const step = Object.freeze({
        number: state.steps.length + 1, ...action, before: state.shaft, shaft, massA, massB,
        energyBefore: state.energy.stored, ...result, ...gateInfo,
      });
      next = {...state, shaft, energy: result.store, ...patch, steps: [...state.steps, step]};
      break;
    }

    case 'load':
    case 'unload': {
      const cargo = transferCargo(state.cargo, state.shaft, input.id, input.car, input.type);
      action = {type: input.type, car: input.car, id: input.id};
      const step = Object.freeze({number: state.steps.length + 1, ...action, shaft: state.shaft,
        from: state.cargo[input.id], to: cargo[input.id]});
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
