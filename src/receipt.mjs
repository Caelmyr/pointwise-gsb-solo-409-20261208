export const fields = Object.freeze(['cargo', 'floorA', 'floorB', 'stored', 'spill']);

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
  return {status: wrong.length ? 'refused' : missing.length ? 'waiting' : 'accepted', wrong, missing};
}

const quoted = value => {
  const string = String(value ?? '');
  return /[,"\r\n]/.test(string) ? `"${string.replaceAll('"', '""')}"` : string;
};

export function receiptCsv(proof) {
  const observed = meter(proof);
  const rows = [['proof', 'step', 'action', 'real_A', 'real_B', 'braked', 'cargo', 'from', 'to', 'weight_A', 'weight_B',
    'work', 'energy_before', 'energy_after', 'generated', 'held', 'spill']];
  for (const item of proof.steps) {
    rows.push([proof.id, item.number, item.type, item.shaft.A, item.shaft.B, item.shaft.braked,
      item.id, item.from, item.to, item.massA, item.massB, item.work, item.energyBefore,
      item.store?.stored, item.generated, item.kept, item.spill]);
  }
  rows.push([proof.id, '', 'accepted', observed.floorA, observed.floorB, proof.shaft.braked, observed.cargo,
    '', '', '', '', '', '', observed.stored, proof.energy.generated, '', observed.spill]);
  return `${rows.map(row => row.map(quoted).join(',')).join('\n')}\n`;
}

export function imageProof(proof) {
  const observed = meter(proof);
  return {id: proof.id, ...observed, stations: proof.steps.filter(step => step.type === 'drive').map(step => ({
    a: step.shaft.A, b: step.shaft.B, stored: step.store.stored,
  }))};
}
