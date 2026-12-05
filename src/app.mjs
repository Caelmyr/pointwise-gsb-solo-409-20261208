import {atPlatform, top} from './shaft.mjs';
import {cars, cargo, loadWeight} from './cargo.mjs';
import {batteryCapacity} from './drive.mjs';
import {assess, cards, dispatch, newShift, selectedProof} from './tickets.mjs';
import {imageProof, meter, receiptCsv, verifyReceipt} from './receipt.mjs';
import {decode, encode, open, save} from './session.mjs';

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

const fieldLabels = {cargo: 'cargo IDs', floorA: 'cabin A floor', floorB: 'cabin B floor', stored: 'stored energy', spill: 'cumulative spill'};
const locationLabel = location => location.includes(':') ? `Platform ${location.replace(':', ' · floor ')}` : `Cabin ${location}`;

function describe(step) {
  if (step.type === 'drive') return step.direction < 0 ? 'A down' : 'A up';
  if (step.type === 'brake') return step.on ? 'Latch brake' : 'Release brake';
  return `${step.type === 'load' ? 'Load' : 'Unload'} ${step.id}`;
}

function renderShaft() {
  const shaft = byId('shaft');
  const levels = [element('div', 'shaft-label', 'F'), ...cars.map(car => element('div', 'shaft-label', `Cabin ${car}`))];
  for (let level = top; level >= 0; level--) {
    const platform = atPlatform(level) ? ' platform' : '';
    levels.push(element('div', `shaft-level${platform}`, String(level)));
    for (const car of cars) {
      const cell = element('div', `shaft-cell${platform}`);
      cell.dataset.floor = String(level);
      cell.dataset.car = car;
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
    set('proof-summary', `${observed.cargo} · A${observed.floorA} / B${observed.floorB} · store ${observed.stored} · spill ${observed.spill}`);
  } else {
    set('proof-summary', 'Adopt a delivery to receive its evidence.');
  }
  for (const id of ['proof', 'receipt-png', 'receipt-csv']) byId(id).disabled = !prove;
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

byId('ticket').addEventListener('change', event => apply({type: 'card', id: event.target.value}, 'Original ticket loaded.'));
byId('restart').addEventListener('click', () => apply({type: 'card', id: state.card}, 'Original ticket restarted.'));
byId('brake').addEventListener('click', () => apply({type: 'brake', on: !state.shaft.braked}, next =>
  next.shaft.braked ? 'Brake latched.' : 'Brake released.'));
for (const [id, direction] of [['down', -1], ['up', 1]]) {
  byId(id).addEventListener('click', () => apply({type: 'drive', direction}, next => {
    const last = next.steps.at(-1);
    return `A${next.shaft.A} / B${next.shaft.B} · work ${last.work} · held ${last.kept} · spill ${last.spill}.`;
  }));
}
byId('adopt').addEventListener('click', () => apply({type: 'adopt'}, next => `Delivery ${next.selected} adopted.`));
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
    const labels = keys => keys.map(key => fieldLabels[key]).join(', ');
    const messages = {accepted: 'Accepted. Observation matches the delivery.', waiting: `Waiting for ${labels(result.missing)}.`,
      refused: `Refused. Check ${labels(result.wrong)}.`};
    intakeResult(messages[result.status], result.status);
  } catch (error) {
    intakeResult(error.message, 'refused');
  }
});
byId('save').addEventListener('click', () => {
  try { save(localStorage, state); feedback('Shift saved on this device.'); }
  catch (error) { feedback(error.message, true); }
});
byId('reopen').addEventListener('click', () => {
  try { restore(open(localStorage), 'Saved shift reopened.'); }
  catch (error) { feedback(error.message, true); }
});
byId('export-shift').addEventListener('click', () => download('return-lift-shift.json', new Blob([encode(state)], {type: 'application/json'})));
byId('import-shift').addEventListener('click', () => byId('shift-file').click());
byId('shift-file').addEventListener('change', async event => {
  const input = event.target;
  if (!input.files.length) return;
  try { restore(decode(await input.files[0].text()), 'Shift log imported.'); }
  catch (error) { feedback(error.message, true); }
  finally { input.value = ''; }
});
render();
