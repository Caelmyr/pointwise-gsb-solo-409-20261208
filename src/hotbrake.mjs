// 「热闸下放」 Hot-brake descent gate for the original Lower the stone ticket.
//
// Physical numbers are reused verbatim from the original drive model:
//   A6 stone crate (A load 5) / B0 cabin empty (B load 0), store starts at 4.
//   One A-down stroke is work = -1 * (5 - 0) + 1 = -4 -> generated 4.
//   Stroke 1 (A6 -> A5): keeps 2, spills 2, store 6, brake heat += 4.
//   Stroke 2 (A5 -> A4): keeps 0, spills 4, store 6, cumulative spill 6, heat 8.
//
// Brake heat is ticket-scoped and starts at 0. Every stroke adds the energy it
// REALLY generated (the full `generated` value, spilled part included) to the
// gate temperature; the six-unit store still settles exactly as before.

export const HOT_CARD = 'hotdown';
export const HOT_CARD_ALIASES = Object.freeze({
  hotdown: HOT_CARD,
  hot: HOT_CARD,
  hotgate: HOT_CARD,
  'hot-gate': HOT_CARD,
  'hot-brake': HOT_CARD,
  'hot-brake-down': HOT_CARD,
  'hot-down': HOT_CARD,
  rezhaxiafang: HOT_CARD,
});

export const HEAT_LATCH_LIMIT = 4; // ordinary station brake locks only at heat <= 4
export const VENT_FLOOR = 4;       // A4 is the ventilation position
export const COOL_PER_WAIT = 2;    // one waiting beat removes two heat units
export const SPARE_PLATES_START = 1; // the one unique spare brake plate
export const DEFAULT_DEADLINE = 5; // default maximum counted beats from shift start
export const FAST_WISH_BEATS = 3;  // the hoped-for 3-beat unload

export function initialGate() {
  return Object.freeze({
    heat: 0,
    platesLeft: SPARE_PLATES_START,
    platesUsed: 0,
    beats: 0,
  });
}

export function normalizeDeadline(value) {
  if (value === undefined || value === null || value === '') return DEFAULT_DEADLINE;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1 || number > 1000) {
    throw new RangeError('The hard deadline must be a positive whole number of beats.');
  }
  return number;
}

// A descent stroke contributes its real generated energy to the gate heat and
// costs one counted descent beat.
export function addStrokeHeat(gate, generated) {
  if (!gate || !Number.isSafeInteger(generated) || generated < 0) {
    throw new RangeError('A stroke must report its real non-negative generated energy.');
  }
  return Object.freeze({...gate, heat: gate.heat + generated, beats: gate.beats + 1});
}

// One genuine ventilation wait at A4: cool by two (never below zero), one beat.
export function coolWait(gate) {
  if (!gate) throw new RangeError('The hot-brake gate is not active.');
  const cooled = Math.min(COOL_PER_WAIT, gate.heat);
  return {
    cooled,
    gate: Object.freeze({...gate, heat: gate.heat - cooled, beats: gate.beats + 1}),
  };
}

// Ordinary (regular station) latch: allowed only while heat is at most four.
// The gate is returned unchanged on rejection by the caller (this throws).
export function ordinaryLockGate(gate) {
  if (!gate) throw new RangeError('The hot-brake gate is not active.');
  if (gate.heat > HEAT_LATCH_LIMIT) {
    const error = new RangeError(
      `普通驻闸被拒：闸温 ${gate.heat} > ${HEAT_LATCH_LIMIT}（热度超限）。` +
      `可在 A4 通风位每等一拍降 ${COOL_PER_WAIT}，或牺牲唯一备用闸片立即锁闸。` +
      ` Ordinary latch refused: brake heat ${gate.heat} exceeds ${HEAT_LATCH_LIMIT}.`);
    error.code = 'HOT_BRAKE_TOO_HOT';
    error.heat = gate.heat;
    error.limit = HEAT_LATCH_LIMIT;
    throw error;
  }
  return Object.freeze({...gate, beats: gate.beats + 1});
}

// Emergency lock by sacrificing the unique spare plate. Heat is kept truthfully.
export function plateLockGate(gate) {
  if (!gate) throw new RangeError('The hot-brake gate is not active.');
  if (gate.platesLeft < 1) {
    const error = new RangeError('唯一的备用闸片已经耗过，不能再牺牲第二片。');
    error.code = 'NO_SPARE_PLATE';
    throw error;
  }
  return Object.freeze({
    ...gate,
    platesLeft: gate.platesLeft - 1,
    platesUsed: gate.platesUsed + 1,
    beats: gate.beats + 1,
  });
}

// Number of A4 ventilation waits needed to bring heat down to the latch limit.
export function waitsToCool(heat) {
  if (heat <= HEAT_LATCH_LIMIT) return 0;
  return Math.ceil((heat - HEAT_LATCH_LIMIT) / COOL_PER_WAIT);
}

function planShape(id, labelZh, labelEn, extra) {
  return {id, labelZh, labelEn, ...extra};
}

// Build the two real docking quotes from the current physical state. No state is
// mutated; every number is derived from the recorded gate counters.
export function quotePlans(state, options = {}) {
  const gate = state?.gate ?? state?.hot;
  if (!gate) throw new RangeError('The hot-brake gate is not active on this ticket.');
  const deadline = normalizeDeadline(options.deadline);
  const keepPlateHard = options.keepPlateHard === true;
  const atVent = state.shaft?.A === VENT_FLOOR;
  const released = state.shaft?.braked === false;
  const waits = waitsToCool(gate.heat);
  const heatAfterCool = Math.max(0, gate.heat - waits * COOL_PER_WAIT);

  const cool = planShape('cool', 'A4 通风冷却后普通驻闸',
    'Ventilate at A4, then use the ordinary brake latch', {
      kind: 'cool',
      waits,
      lock: 'ordinary',
      addedBeats: waits + 1,
      totalBeats: gate.beats + waits + 1,
      heatAtLock: heatAfterCool,
      platesUsed: 0,
      physicallyAvailable: atVent && released,
    });
  const plate = planShape('plate', '牺牲唯一备用闸片立即锁闸',
    'Sacrifice the unique spare plate and lock immediately', {
      kind: 'plate',
      waits: 0,
      lock: 'plate',
      addedBeats: 1,
      totalBeats: gate.beats + 1,
      heatAtLock: gate.heat, // heat is retained exactly
      platesUsed: 1,
      physicallyAvailable: atVent && released && gate.platesLeft >= 1,
    });

  for (const plan of [cool, plate]) {
    plan.deadlineOK = plan.totalBeats <= deadline;
    plan.plateHardOK = !keepPlateHard || plan.platesUsed === 0;
    plan.hardFeasible = plan.physicallyAvailable && plan.deadlineOK && plan.plateHardOK;
    plan.meetsFastWish = plan.totalBeats <= FAST_WISH_BEATS;
  }

  return Object.freeze({
    deadline,
    keepPlateHard,
    gate,
    atVent,
    released,
    plans: Object.freeze([Object.freeze(cool), Object.freeze(plate)]),
  });
}

const SACRIFICE = {
  cool: {
    wishZh: '3 拍速卸',
    wishEn: 'the 3-beat fast unload',
    detailZh: '系统选择冷却方案：到锁闸共 5 拍（2 次下降 + 2 次等拍 + 1 次锁闸），达不到「3 拍卸到」，但保住了唯一备用闸片。',
  },
  plate: {
    wishZh: '留备用闸片给下一趟',
    wishEn: 'keeping the spare plate for the next trip',
    detailZh: '系统选择耗片方案：3 拍即可锁闸（2 次下降 + 1 次耗片锁闸），达成 3 拍速卸，但唯一备用闸片被真实耗掉。',
  },
};

// The system's own automatic decision. Hard constraints filter the quotes first;
// among feasible plans the system preserves the unique spare plate first (it is
// reserved for the next trip), then prefers fewer beats. With the default
// 5-beat deadline from the canonical A4 point this chooses the cooling route
// (exactly 5 beats, plate kept) and explicitly reports the sacrificed wish.
export function planAutoDock(state, options = {}) {
  const quote = quotePlans(state, options);
  const feasible = quote.plans.filter(plan => plan.hardFeasible);
  if (feasible.length === 0) {
    const reasons = [];
    if (!quote.atVent || !quote.released) {
      reasons.push('自动停靠只能从已真实到达的 A4 通风位、且闸未锁住的状态开始。');
    }
    for (const plan of quote.plans) {
      if (!plan.physicallyAvailable) continue;
      if (!plan.deadlineOK) {
        reasons.push(`${plan.labelZh}需 ${plan.totalBeats} 拍，超过硬截止 ${quote.deadline} 拍。`);
      }
      if (!plan.plateHardOK) {
        reasons.push(`${plan.labelZh}会耗备用闸片，与「留闸片」硬条件冲突。`);
      }
    }
    return Object.freeze({
      status: 'blocked',
      ...quote,
      chosen: null,
      reasons: Object.freeze(reasons),
      rationale: `硬条件冲突，在 A4 原位停留：${reasons.join(' ')}` +
        ' 不偷锁、不卸货、不耗片。 Hard constraints conflict; holding at A4 without locking, unloading, or consuming a plate.',
    });
  }
  const chosen = [...feasible].sort((a, b) =>
    (a.platesUsed - b.platesUsed) || (a.totalBeats - b.totalBeats))[0];
  const sacrifice = SACRIFICE[chosen.id];
  const rationale = `系统自动决定采用「${chosen.labelZh}」：真实等 ${chosen.waits} 拍` +
    (chosen.lock === 'plate' ? '并真实耗掉 1 片备用闸片' : '后按普通驻闸锁紧') +
    `；锁闸完成于开班后第 ${chosen.totalBeats} 拍，锁时闸温照实为 ${chosen.heatAtLock}，实耗备用片 ${chosen.platesUsed}。` +
    `实际舍弃：${sacrifice.wishZh}（${sacrifice.detailZh}）` +
    ` System chose ${chosen.labelEn}; sacrificed ${sacrifice.wishEn}.`;
  return Object.freeze({
    status: 'ready',
    ...quote,
    chosen,
    sacrificed: Object.freeze({id: chosen.id, ...sacrifice}),
    rationale,
  });
}

// Recompute gate counters from the real step record (original up/down strokes,
// cooling waits, and plate locks). Used by Save/Reopen to 核回 heat and parts.
export function reconcileGate(steps) {
  const gate = {heat: 0, platesLeft: SPARE_PLATES_START, platesUsed: 0, beats: 0};
  for (const step of steps ?? []) {
    if (!step || typeof step.type !== 'string') continue;
    if (step.type === 'drive') {
      gate.heat += Number.isSafeInteger(step.generated) ? step.generated : 0;
      gate.beats += 1;
    } else if (step.type === 'wait') {
      const cooled = Number.isInteger(step.cooled) ? step.cooled : COOL_PER_WAIT;
      gate.heat = Math.max(0, gate.heat - cooled);
      gate.beats += 1;
    } else if (step.type === 'plateLock' || step.type === 'plateBrake') {
      gate.platesUsed += 1;
      gate.platesLeft = Math.max(0, gate.platesLeft - 1);
      gate.beats += 1;
    } else if (step.type === 'brake' && step.on) {
      gate.beats += 1;
      if (step.plateConsumed === 1 || step.route === 'plate' || step.gate?.viaPlate === true) {
        gate.platesUsed += 1;
        gate.platesLeft = Math.max(0, gate.platesLeft - 1);
      }
    }
  }
  return Object.freeze(gate);
}

export function gateMatchesRecord(state) {
  if (!state?.gate) return true;
  const recon = reconcileGate(state.steps);
  return recon.heat === state.gate.heat &&
    recon.platesUsed === state.gate.platesUsed &&
    recon.platesLeft === state.gate.platesLeft &&
    recon.beats === state.gate.beats;
}
