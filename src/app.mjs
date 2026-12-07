import {atPlatform, top} from './shaft.mjs';
import {cars, cargo, loadWeight} from './cargo.mjs';
import {batteryCapacity} from './drive.mjs';
import {assess, cards, dispatch, newShift, selectedProof} from './tickets.mjs';
import {imageProof, meter, receiptCsv, verifyReceipt} from './receipt.mjs';
import {decode, encode, open, save} from './session.mjs';
import {
  DEFAULT_DEADLINE,
  HEAT_LATCH_LIMIT,
  HOT_CARD,
  VENT_FLOOR,
  planAutoDock,
  quotePlans,
  reconcileGate,
} from './hotbrake.mjs';

const byId = id => document.getElementById(id);
const set = (id, value) => { byId(id).textContent = value; };
let state = newShift();

function element(tag, className, text = '') {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text !== '') item.textContent = text;
  return item;
}

function feedback(text, error = false) {
  set('feedback', text);
  byId('feedback').dataset.error = String(error);
}

const fieldLabels = {
  cargo: 'cargo IDs', floorA: 'cabin A floor', floorB: 'cabin B floor',
  stored: 'stored energy', spill: 'cumulative spill',
  plates: 'site read of actually used spare plates (0/1)',
};
const locationLabel = location => location.includes(':') ? `Platform ${location.replace(':', ' · floor ')}` : `Cabin ${location}`;

function describe(step) {
  if (step.type === 'drive') return step.direction < 0 ? 'A down' : 'A up';
  if (step.type === 'brake') {
    if (!step.on) return 'Release brake';
    return step.route === 'ordinary' ? 'Latch brake (heat-limited)' : 'Latch brake';
  }
  if (step.type === 'wait') return `Ventilate wait · cool −${step.cooled ?? 2}`;
  if (step.type === 'plateLock') return 'Sacrifice spare plate · latch';
  return `${step.type === 'load' ? 'Load' : 'Unload'} ${step.id}`;
}

function renderShaft() {
  const shaft = byId('shaft');
  const hot = state.card === HOT_CARD;
  const levels = [element('div', 'shaft-label', 'F'), ...cars.map(car => element('div', 'shaft-label', `Cabin ${car}`))];
  for (let level = top; level >= 0; level--) {
    const platform = atPlatform(level) ? ' platform' : '';
    const vent = hot && level === VENT_FLOOR ? ' vent-platform' : '';
    const levelLabel = element('div', `shaft-level${platform}${vent}`, hot && level === VENT_FLOOR ? '4·通风' : String(level));
    if (hot && level === VENT_FLOOR) levelLabel.setAttribute('aria-label', 'Floor 4, A-side ventilation position');
    levels.push(levelLabel);
    for (const car of cars) {
      const cell = element('div', `shaft-cell${platform}${vent}`);
      cell.dataset.floor = String(level);
      cell.dataset.car = car;
      if (hot && level === VENT_FLOOR) cell.dataset.vent = 'true';
      if (state.shaft[car] === level) {
        const cabin = element('span', `cabin ${car.toLowerCase()}`, car);
        cabin.setAttribute('aria-label', `Cabin ${car} at floor ${level}`);
        cell.append(cabin);
      }
      levels.push(cell);
    }
  }
  shaft.replaceChildren(...levels);
  set('brake-state', state.shaft.braked ? 'Brake latched' : 'Brake released');
  set('brake', state.shaft.braked ? 'Release brake' : 'Latch brake');
  byId('brake').dataset.heatBlocked = String(hot && state.gate && !state.shaft.braked && state.gate.heat > HEAT_LATCH_LIMIT);
}

function renderPower() {
  set('stored', `${state.energy.stored} / ${batteryCapacity}`);
  set('generated', state.energy.generated);
  set('spent', state.energy.spent);
  set('spill', state.energy.spill);
  byId('cells').replaceChildren(...Array.from({length: batteryCapacity}, (_, index) =>
    element('span', index < state.energy.stored ? 'charge full' : 'charge')));
}

function apply(input, success) {
  try {
    const lastProof = state.selected;
    state = dispatch(state, input);
    if (lastProof !== state.selected) {
      byId('intake').reset();
      intakeResult('', '');
    }
    if (typeof success === 'function') success = success(state);
    render();
    feedback(success);
  } catch (error) {
    feedback(error.message, true);
  }
}

function renderCargo() {
  set('load-weights', `A ${loadWeight(state.cargo, 'A')} · B ${loadWeight(state.cargo, 'B')}`);
  const rows = Object.entries(cargo).map(([id, item]) => {
    const row = element('div', 'cargo-row');
    const details = element('div');
    const location = state.cargo[id];
    const car = location[0];
    const direction = location.length > 1 ? 'load' : 'unload';
    details.append(element('strong', '', `${item.label} · ${item.weight}`), element('span', 'cargo-position', locationLabel(location)));
    const action = element('button', '', direction === 'load' ? `Load ${car}` : `Unload ${car}`);
    action.type = 'button';
    action.id = `cargo-${id}`;
    action.setAttribute('aria-label', `${direction === 'load' ? 'Load' : 'Unload'} ${item.label} ${car}`);
    action.addEventListener('click', () => apply({type: direction, id, car}, `${item.label} moved.`));
    row.append(details, action);
    return row;
  });
  byId('cargo-list').replaceChildren(...rows);
  const assessment = assess(state);
  byId('adopt').disabled = state.adopted;
  set('qualification', state.adopted ? 'Delivery adopted.' : assessment.qualified ? 'Ready to adopt.' : assessment.parked ?
    `Still due · ${assessment.missing.map(id => cargo[id].label).join(', ')}` : 'Park and latch the brake at the receiving floors.');
}

function renderLog() {
  const makeRow = values => {
    const row = element('tr');
    row.append(...values.map(value => element('td', '', String(value))));
    return row;
  };
  const rows = state.steps.map(step => makeRow([step.number, describe(step), `${step.shaft.A} / ${step.shaft.B}`,
    step.work ?? '—', step.store?.stored ?? '—', step.spill ?? '—']));
  if (!rows.length) {
    const row = makeRow(['The shift log is empty.']);
    row.firstChild.colSpan = 6;
    rows.push(row);
  }
  byId('log').replaceChildren(...rows);
}

function renderReceipt() {
  const prove = selectedProof(state);
  const select = byId('proof');
  select.replaceChildren(...(state.proofs.length ? state.proofs.map(item => {
    const option = element('option', '', `${item.id} · ${cards[item.card].title}`);
    option.value = item.id;
    return option;
  }) : [element('option', '', 'No adopted delivery')]));
  if (prove) {
    select.value = prove.id;
    const observed = meter(prove);
    const plateNote = prove.gate ? ` · heat ${prove.brakeHeat} · spare plates used ${prove.platesUsed}` : '';
    set('proof-summary', `${observed.cargo} · A${observed.floorA} / B${observed.floorB} · store ${observed.stored} · spill ${observed.spill}${plateNote}`);
  } else {
    set('proof-summary', 'Adopt a delivery to receive its evidence.');
  }
  for (const id of ['proof', 'receipt-png', 'receipt-csv']) byId(id).disabled = !prove;
}

function readDockPolicy() {
  const input = byId('hot-deadline');
  const raw = Number(input?.value);
  const deadline = Number.isSafeInteger(raw) && raw >= 1 ? raw : DEFAULT_DEADLINE;
  const keepPlateHard = Boolean(byId('hot-keep-hard')?.checked);
  return {deadline, keepPlateHard};
}

function planCard(plan, decision) {
  const card = element('article', `quote-card quote-${plan.id}${plan.hardFeasible ? '' : ' quote-unavailable'}`);
  const head = element('div', 'quote-head');
  head.append(element('h3', '', `${plan.id === 'cool' ? '①' : '②'} ${plan.labelZh}`));
  const tag = element('span', `quote-tag ${plan.hardFeasible ? 'tag-ok' : 'tag-no'}`,
    plan.hardFeasible ? '硬条件可行' : '当前不可行');
  head.append(tag);
  card.append(head);
  card.append(element('p', 'quote-en', plan.labelEn));
  const rows = [
    ['真实等拍 Real waits', `${plan.waits} 拍`],
    ['锁闸方式 Lock', plan.lock === 'plate' ? '牺牲备用闸片（1 片）' : '普通驻闸（热度 ≤ 4）'],
    ['锁闸时闸温 Heat at lock', String(plan.heatAtLock)],
    ['开班累计拍 Total beats', `${plan.totalBeats} 拍${plan.meetsFastWish ? ' · 达成 3 拍心愿' : ''}`],
    ['实耗备用片 Plates used', String(plan.platesUsed)],
    ['硬截止检查 Deadline', plan.deadlineOK ? `${plan.totalBeats} ≤ ${readDockPolicy().deadline} ✓` : `${plan.totalBeats} > ${readDockPolicy().deadline} ✗`],
  ];
  const dl = element('dl', 'quote-rows');
  for (const [label, value] of rows) {
    dl.append(element('dt', '', label), element('dd', '', value));
  }
  card.append(dl);
  if (decision?.status === 'ready' && decision.chosen?.id === plan.id) {
    card.append(element('p', 'quote-pick', '系统自动决定会采用此方案（点下方「自动停靠」执行）。'));
  }
  const button = element('button', 'quote-choose', `手动采用此报价方案 · Choose plan ${plan.id === 'cool' ? 'cool' : 'plate'}`);
  button.type = 'button';
  button.dataset.plan = plan.id;
  button.id = plan.id === 'cool' ? 'hot-choose-cool' : 'hot-choose-plate';
  button.disabled = !plan.physicallyAvailable;
  card.append(button);
  return card;
}

function renderHot() {
  const panel = byId('hot-panel');
  const active = state.card === HOT_CARD && state.gate;
  panel.hidden = !active;
  if (!active) return;
  const gate = state.gate;
  const policy = readDockPolicy();
  set('hot-heat', String(gate.heat));
  set('hot-plates', String(gate.platesLeft));
  set('hot-beats', String(gate.beats));
  set('hot-deadline-view', String(policy.deadline));
  const fill = byId('heat-fill');
  fill.style.width = `${Math.min(100, (gate.heat / 12) * 100)}%`;
  fill.dataset.hot = String(gate.heat > HEAT_LATCH_LIMIT);
  const atVent = state.shaft.A === VENT_FLOOR;
  const locked = state.shaft.braked;
  byId('hot-wait').disabled = locked || !atVent;
  byId('hot-plate-lock').disabled = locked || !atVent || gate.platesLeft < 1;
  byId('hot-auto').disabled = locked;
  const status = locked
    ? `Brake latched at A${state.shaft.A} · heat ${gate.heat} · plates ${gate.platesUsed} used`
    : atVent
      ? `At A4 ventilation · heat ${gate.heat}${gate.heat > HEAT_LATCH_LIMIT ? ' · ordinary latch blocked' : ' · ordinary latch allowed'}`
      : `At A${state.shaft.A} · descend to A4 with the original A down control`;
  set('hot-status', status);
  byId('hot-latch-hint').dataset.ready = String(atVent && !locked && gate.heat <= HEAT_LATCH_LIMIT);

  const quoteBox = byId('hot-quote');
  quoteBox.replaceChildren();

  if (locked) {
    const lastLock = [...state.steps].reverse().find(step => (step.type === 'brake' && step.on) || step.type === 'plateLock');
    const viaPlate = lastLock?.type === 'plateLock' || lastLock?.route === 'plate';
    const done = element('div', 'quote-locked');
    if (state.adopted) {
      done.append(element('p', '',
        `本关卸货票 ${state.selected} 已采用：闸温 ${gate.heat}、实耗备用片 ${gate.platesUsed} 已记入真实票证。请到下方 Receiving desk 核能量账并独立实读备用片数。 ` +
        `Delivery ${state.selected} adopted with heat ${gate.heat} and ${gate.platesUsed} spare plate(s) really consumed. Verify the energy account and the independent plate read at the Receiving desk below.`));
    } else {
      done.append(element('p', '',
        `闸已锁住（${viaPlate ? '牺牲备用闸片路线' : '冷却后普通驻闸'}）：闸温照实 ${gate.heat}，已耗备用片 ${gate.platesUsed}，计拍 ${gate.beats}。 ` +
        `Brake locked${viaPlate ? ' via the sacrificed spare plate' : ' via the cooled ordinary latch'}: heat ${gate.heat} retained, plates used ${gate.platesUsed}, beats ${gate.beats}.`));
      done.append(element('p', 'quote-next',
        '下一步用原货台「Unload A / 卸下 A」卸石箱，再用「Adopt delivery / 采用」出件；接件台会独立实读备用片数。 ' +
        'Next: use the original cargo row “Unload A” for the stone, then “Adopt delivery”; the Receiving desk independently reads the spare-plate count.'));
    }
    quoteBox.append(done);
    return;
  }

  if (!atVent) {
    quoteBox.append(element('p', 'quote-waiting',
      '先松闸，再用竖井区原「↓ A down」控制实走 A6→A5→A4；每格真实能量已计入闸温。到达 A4 后这里会给出两条真实报价与系统自动决定。 ' +
      'Release the brake and use the original “↓ A down” control for the real A6→A5→A4 descent; every stroke’s real energy is added to the heat. Two live quotes and the system auto-decision appear at A4.'));
    return;
  }

  const decision = planAutoDock(state, policy);
  if (decision.status === 'blocked') {
    quoteBox.append(element('p', 'quote-blocked', `硬条件冲突：${decision.rationale}`));
  } else {
    quoteBox.append(element('p', 'quote-decision',
      `系统决定（当前策略）：${decision.chosen.labelZh} —— 实际舍弃「${decision.sacrificed.wishZh}」。 ` +
      `System decision under the current policy: ${decision.chosen.labelEn}; sacrificed ${decision.sacrificed.wishEn}.`));
  }
  const cards = decision.status === 'ready'
    ? decision.plans.map(plan => planCard(plan, decision))
    : quotePlans(state, policy).plans.map(plan => planCard(plan, null));
  quoteBox.append(...cards);
}

function render() {
  byId('ticket').value = state.card;
  const card = cards[state.card];
  set('ticket-target', Object.entries(card.cargo).map(([id, location]) => `${cargo[id].label} → ${location.replace(':', '')}`).join(' · '));
  renderShaft();
  renderPower();
  renderCargo();
  renderLog();
  renderReceipt();
  renderHot();
}

function download(name, blob) {
  const url = URL.createObjectURL(blob);
  const link = element('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function png(proof) {
  const receipt = imageProof(proof);
  const canvas = element('canvas');
  canvas.width = 800;
  canvas.height = 480;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff4e0';
  ctx.fillRect(0, 0, 800, 480);
  ctx.fillStyle = '#24192c';
  ctx.fillRect(0, 0, 800, 126);
  ctx.fillStyle = '#f7b84c';
  ctx.fillRect(0, 126, 800, 6);
  ctx.font = '42px Georgia';
  ctx.fillText('Return Lift', 34, 64);
  ctx.fillStyle = '#fdf5e4';
  ctx.font = '21px monospace';
  ctx.fillText(`Adopted delivery ${receipt.id}`, 36, 101);
  ctx.fillStyle = '#24192c';
  ctx.fillText(`A${receipt.floorA} / B${receipt.floorB}    STORE ${receipt.stored}    SPILL ${receipt.spill}`, 36, 179);
  ctx.fillText(`Cargo ${receipt.cargo}`, 36, 223);
  ctx.font = '17px monospace';
  ctx.fillText(`Real strokes ${receipt.stations.length}`, 36, 276);
  const width = 716;
  const first = Math.max(0, receipt.stations.length - 28);
  const size = width / Math.max(1, receipt.stations.length - first);
  const tracks = [{key: 'a', color: '#92601e'}, {key: 'b', color: '#2c604a'}];
  for (const track of tracks) {
    ctx.fillStyle = track.color;
    receipt.stations.slice(first).forEach((step, index) => {
      ctx.fillRect(42 + index * size, 420 - step[track.key] * 18, Math.max(3, Math.min(size - 3, 14)), 9);
    });
  }
  ctx.fillStyle = '#655c67';
  ctx.fillText(first ? 'A amber / B green · last 28 positions' : 'A amber / B green', 36, 457);
  canvas.toBlob(blob => { if (blob) download(`${receipt.id}.png`, blob); }, 'image/png');
}

function intakeResult(message, result) {
  set('intake-result', message);
  byId('intake-result').dataset.result = result;
}

function restore(next, message) {
  state = next;
  byId('intake').reset();
  intakeResult('', '');
  render();
  feedback(message);
}

function ticketLoadedMessage(id) {
  if (id === HOT_CARD) {
    return 'Hot-brake gate loaded from the original Lower the stone opening: A6 stone hung, B0 cabin empty, store 4, brake heat 0, one spare plate.';
  }
  return 'Original ticket loaded.';
}

byId('ticket').addEventListener('change', event => apply({type: 'card', id: event.target.value}, () => ticketLoadedMessage(event.target.value)));
byId('enter-hot').addEventListener('click', () => apply({type: 'card', id: HOT_CARD}, () => ticketLoadedMessage(HOT_CARD)));
byId('restart').addEventListener('click', () => apply({type: 'card', id: state.card},
  () => state.card === HOT_CARD ? ticketLoadedMessage(HOT_CARD) : 'Original ticket restarted.'));
byId('brake').addEventListener('click', () => apply({type: 'brake', on: !state.shaft.braked}, next => {
  if (next.card === HOT_CARD && next.gate) {
    const last = next.steps.at(-1);
    if (next.shaft.braked) {
      const viaPlate = last?.type === 'plateLock' || last?.route === 'plate';
      return viaPlate
        ? `Spare plate sacrificed · brake latched at A${next.shaft.A} · heat kept at ${next.gate.heat} · plates used ${next.gate.platesUsed} · beats ${next.gate.beats}.`
        : `Ordinary brake latched at A${next.shaft.A} · heat ${next.gate.heat} (limit ${HEAT_LATCH_LIMIT}) · beats ${next.gate.beats}.`;
    }
    return `Brake released at A${next.shaft.A} · heat ${next.gate.heat} retained.`;
  }
  return next.shaft.braked ? 'Brake latched.' : 'Brake released.';
}));
for (const [id, direction] of [['down', -1], ['up', 1]]) {
  byId(id).addEventListener('click', () => apply({type: 'drive', direction}, next => {
    const last = next.steps.at(-1);
    const gateNote = next.gate ? ` · heat ${next.gate.heat} (added ${last.generated})` : '';
    return `A${next.shaft.A} / B${next.shaft.B} · work ${last.work} · held ${last.kept} · spill ${last.spill}${gateNote}.`;
  }));
}
byId('adopt').addEventListener('click', () => apply({type: 'adopt'}, next => `Delivery ${next.selected} adopted. Now check it at the Receiving desk.`));
byId('proof').addEventListener('change', event => apply({type: 'pick', id: event.target.value}, 'Adopted delivery selected.'));
byId('receipt-png').addEventListener('click', () => png(selectedProof(state)));
byId('receipt-csv').addEventListener('click', () => {
  const proof = selectedProof(state);
  download(`${proof.id}.csv`, new Blob([receiptCsv(proof)], {type: 'text/csv;charset=utf-8'}));
});
byId('intake').addEventListener('submit', event => {
  event.preventDefault();
  try {
    const result = verifyReceipt(selectedProof(state), Object.fromEntries(new FormData(event.target)));
    const labels = keys => keys.map(key => fieldLabels[key] ?? key).join(', ');
    const messages = {
      accepted: 'Accepted. Energy account, cargo, and the independent spare-plate read all match the real ticket.',
      waiting: `Waiting for ${labels(result.missing)}.`,
      refused: `Refused. Check ${labels(result.wrong)}. The real unloading and actual plate consumption are unchanged.`,
    };
    intakeResult(messages[result.status], result.status);
  } catch (error) {
    intakeResult(error.message, 'refused');
  }
});

// --- Hot Brake Gate controls -------------------------------------------------
byId('hot-wait').addEventListener('click', () => apply({type: 'wait'}, next => {
  const last = next.steps.at(-1);
  return `A4 ventilation wait: heat ${last.heatBefore} → ${last.heatAfter} (−${last.cooled}) · beats ${next.gate.beats}. Brake still released; nothing latched or unloaded.`;
}));
byId('hot-plate-lock').addEventListener('click', () => apply({type: 'plateLock'}, next => {
  const last = next.steps.at(-1);
  return `Unique spare plate sacrificed · brake locked at A4 · heat truthfully retained at ${last.heatAfter} · plates left ${next.gate.platesLeft} · beats ${next.gate.beats}.`;
}));
byId('hot-auto').addEventListener('click', () => {
  const policy = readDockPolicy();
  apply({type: 'autoDock', deadline: policy.deadline, keepPlateHard: policy.keepPlateHard},
    next => next.lastDock?.rationale ?? 'Auto-dock completed.');
});
byId('hot-quote').addEventListener('click', event => {
  const button = event.target.closest('button[data-plan]');
  if (!button) return;
  apply({type: 'dockPlan', plan: button.dataset.plan}, next => {
    const last = next.steps.at(-1);
    if (last?.type === 'plateLock') {
      return `Quote plan executed for real: spare plate consumed, brake locked at A4, heat ${next.gate.heat}.`;
    }
    return `Quote plan executed for real: ${next.steps.filter(step => step.type === 'wait').length} wait beat(s) and ordinary latch; heat ${next.gate.heat}, plate kept.`;
  });
});
byId('hot-deadline').addEventListener('input', () => renderHot());
byId('hot-keep-hard').addEventListener('change', () => renderHot());

// --- Save / reopen / export / import -----------------------------------------
function gateReopenNote(next) {
  if (!next.gate) return 'Saved shift reopened.';
  const recon = reconcileGate(next.steps);
  return `Saved shift reopened. Gate reconciled from the real stroke/cooling log: heat ${recon.heat}, spare plates used ${recon.platesUsed}, counted beats ${recon.beats}; continuing from A${next.shaft.A}${next.shaft.braked ? ' (brake latched)' : ' (brake released)'}.`;
}
byId('save').addEventListener('click', () => {
  try { save(localStorage, state); feedback('Shift saved on this device (action log replays the gate records).'); }
  catch (error) { feedback(error.message, true); }
});
byId('reopen').addEventListener('click', () => {
  try {
    const next = open(localStorage);
    restore(next, gateReopenNote(next));
  }
  catch (error) { feedback(error.message, true); }
});
byId('export-shift').addEventListener('click', () => download('return-lift-shift.json', new Blob([encode(state)], {type: 'application/json'})));
byId('import-shift').addEventListener('click', () => byId('shift-file').click());
byId('shift-file').addEventListener('change', async event => {
  const input = event.target;
  if (!input.files.length) return;
  try {
    const next = decode(await input.files[0].text());
    restore(next, gateReopenNote(next));
  }
  catch (error) { feedback(error.message, true); }
  finally { input.value = ''; }
});
render();
