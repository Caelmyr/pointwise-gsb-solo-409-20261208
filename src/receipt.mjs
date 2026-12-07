export const fields = Object.freeze(['cargo', 'floorA', 'floorB', 'stored', 'spill']);

// The Receiving desk independently re-reads the scene's "actually permitted /
// consumed spare brake plate count" (0 or 1). Several key spellings are accepted
// so the observation can be supplied by forms, scripts, or other clients.
export const plateReadKeys = Object.freeze(['plates', 'platesUsed', 'plateRead', 'plate_read', 'plate',
  'sparePlates', 'sparePlatesUsed', 'sparePlateRead', 'usedPlates', 'platesUsedRead', 'platesRead',
  'plateCount', 'actualPlates', 'consumedPlates']);

export function meter(proof) {
  if (!proof?.id || !proof.shaft || !proof.energy || !proof.accepted) {
    throw new RangeError('Adopt an actual receiving ticket before inspecting it.');
  }
  return {cargo: Object.keys(proof.accepted).join(', '), floorA: proof.shaft.A, floorB: proof.shaft.B,
    stored: proof.energy.stored, spill: proof.energy.spill};
}

function payload(text) {
  return text.split(',').map(id => id.trim()).filter(Boolean).sort().join(',');
}

export function proofPlatesUsed(proof) {
  if (typeof proof?.platesUsed === 'number') return proof.platesUsed;
  return proof?.gate?.platesUsed ?? 0;
}

// Read the independent plate observation. Returns:
//  {state:'absent'}  - caller supplied no plate field (original 5-field checks)
//  {state:'missing'} - field present but unreadable/blank -> wait for supplement
//  {state:'wrong'}   - value is not 0 or 1
//  {state:'read', value:0|1}
export function readPlateObservation(observed) {
  for (const key of plateReadKeys) {
    if (observed != null && Object.hasOwn(observed, key)) {
      const raw = String(observed[key] ?? '').trim();
      if (raw === '') return {state: 'missing', key: 'plates'};
      if (!/^[01]$/.test(raw)) return {state: 'wrong', key: 'plates', value: raw};
      return {state: 'read', key: 'plates', value: Number(raw)};
    }
  }
  return {state: 'absent'};
}

export function verifyReceipt(proof, observed) {
  const truth = meter(proof);
  const wrong = [];
  const missing = [];
  for (const key of fields) {
    const answer = String(observed?.[key] ?? '').trim();
    if (!answer) missing.push(key);
    else if (key === 'cargo' ? payload(answer) !== payload(truth[key]) : !/^\d+$/.test(answer) || Number(answer) !== truth[key]) {
      wrong.push(key);
    }
  }

  // The desk's second, independent现场 read of the real spare-plate consumption.
  // It is only activated when the observation actually carries the field, so the
  // original five-field verification keeps its exact semantics.
  const plate = readPlateObservation(observed);
  if (plate.state === 'missing') {
    missing.push('plates');
  } else if (plate.state === 'wrong') {
    wrong.push('plates');
  } else if (plate.state === 'read' && plate.value !== proofPlatesUsed(proof)) {
    wrong.push('plates');
  }

  return {status: wrong.length ? 'refused' : missing.length ? 'waiting' : 'accepted', wrong, missing};
}

const quoted = value => {
  const string = String(value ?? '');
  return /[,"\r\n]/.test(string) ? `"${string.replaceAll('"', '""')}"` : string;
};

export function receiptCsv(proof) {
  const observed = meter(proof);
  const rows = [['proof', 'step', 'action', 'real_A', 'real_B', 'braked', 'cargo', 'from', 'to', 'weight_A', 'weight_B',
    'work', 'energy_before', 'energy_after', 'generated', 'held', 'spill', 'brake_heat_after', 'plate_consumed']];
  for (const item of proof.steps) {
    rows.push([proof.id, item.number, item.type, item.shaft.A, item.shaft.B, item.shaft.braked,
      item.id, item.from, item.to, item.massA, item.massB, item.work, item.energyBefore,
      item.store?.stored, item.generated, item.kept, item.spill,
      item.heatAfter ?? '', item.plateConsumed ?? '']);
  }
  rows.push([proof.id, '', 'accepted', observed.floorA, observed.floorB, proof.shaft.braked, observed.cargo,
    '', '', '', '', '', '', observed.stored, proof.energy.generated, '', observed.spill,
    proof.brakeHeat ?? proof.gate?.heat ?? '', proofPlatesUsed(proof)]);
  return `${rows.map(row => row.map(quoted).join(',')).join('\n')}\n`;
}

export function imageProof(proof) {
  const observed = meter(proof);
  return {id: proof.id, ...observed, stations: proof.steps.filter(step => step.type === 'drive').map(step => ({
    a: step.shaft.A, b: step.shaft.B, stored: step.store.stored,
  }))};
}
