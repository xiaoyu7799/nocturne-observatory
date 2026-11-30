import './style.css';
import { getAddress } from 'viem';
import { client, read, explorer, execution, refusal, chainHex, studioFees } from './chain.js';
import { configureWallet } from './wallet.js';

const $ = id => document.getElementById(id);
const targets = { 301: 'Moon', 499: 'Mars', 599: 'Jupiter', 699: 'Saturn' };
const statusName = { OPEN: 'Applications open', OFFERED: 'Offer pending', RESERVED: 'Reserved', UNALLOCATED: 'Unallocated' };
const roundMessages = {
  OPEN: 'Applicants can nominate distinct targets. The scheduler can allocate when at least one application is recorded.',
  OFFERED: 'One application qualified for the offer. The selected wallet can confirm the reservation.',
  RESERVED: 'The selected applicant confirmed this hour. The observing plan is ready to export.',
  UNALLOCATED: 'No application qualified for this observing hour.',
};
const colors = ['#d98878', '#e7c18d', '#91b0d4'];
const storageKey = 'nocturne.transaction.v1';
let windows = [];
let selected;
let address;
let publicReceipts = {};
let current;
let pendingAction;
let busy = false;
let generation = 0;
let chartObserver;
const wallet = configureWallet(() => render());
const element = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const link = (text, href) => Object.assign(element('a', text), { href, target: '_blank', rel: 'noopener noreferrer' });
const control = (text, onclick, className = 'outline') => Object.assign(element('button', text, className), { onclick });
const utc = date => date.replace('T', ' · ') + ':00 UTC';
const same = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

function note(message, hash, action) {
  $('notice').replaceChildren(document.createTextNode(message));
  if (hash) $('notice').append(link('Transaction receipt', explorer + '/tx/' + hash));
  if (action) $('notice').append(action);
}

function horizonUrl(body, start) {
  const date = new Date(start + ':00:00Z');
  const end = new Date(date.getTime() + 3600000);
  const time = value => "'" + value.toISOString().slice(0, 16).replace('T', ' ') + "'";
  return 'https://ssd.jpl.nasa.gov/api/horizons.api?' + new URLSearchParams({
    format: 'json', COMMAND: body, MAKE_EPHEM: 'YES', EPHEM_TYPE: 'OBSERVER', OBJ_DATA: 'NO',
    CENTER: 'coord@399', COORD_TYPE: 'GEODETIC', SITE_COORD: "'-155.4681,19.825,4.205'",
    START_TIME: time(date), STOP_TIME: time(end), STEP_SIZE: "'15 m'", QUANTITIES: '4',
    CSV_FORMAT: 'YES', ANG_FORMAT: 'DEG',
  });
}

function chart(canvas, series, floor) {
  if (!canvas.clientWidth) return;
  const ratio = devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  const c = canvas.getContext('2d');
  c.scale(ratio, ratio);
  const left = 35, right = width - 12, top = 12, bottom = height - 18;
  const x = i => left + (right - left) * i / 4;
  const y = a => top + (bottom - top) * (9000 - a) / 18000;
  c.font = '10px monospace';
  for (const tick of [90, 45, 0, -45, -90]) {
    c.fillStyle = '#b3b8c3';
    c.fillText(tick + '°', 0, y(tick * 100) + 3);
    c.strokeStyle = '#2a303b';
    c.beginPath();
    c.moveTo(left, y(tick * 100));
    c.lineTo(right, y(tick * 100));
    c.stroke();
  }
  const floorY = y(floor * 100);
  c.setLineDash([3, 4]);
  c.strokeStyle = '#ad8c57';
  c.beginPath();
  c.moveTo(left, floorY);
  c.lineTo(right, floorY);
  c.stroke();
  c.setLineDash([]);
  series.forEach((row, index) => {
    c.beginPath();
    row.values.forEach((elevation, i) => i ? c.lineTo(x(i), y(elevation)) : c.moveTo(x(i), y(elevation)));
    c.strokeStyle = colors[index];
    c.lineWidth = 2;
    c.stroke();
    c.fillStyle = colors[index];
    row.values.forEach((elevation, i) => { c.beginPath(); c.arc(x(i), y(elevation), 2.5, 0, 2 * Math.PI); c.fill(); });
  });
  c.fillStyle = '#b3b8c3';
  c.fillText('00m', left, height - 2);
  c.fillText('60m', right - 18, height - 2);
}

function trajectory(data) {
  chartObserver?.disconnect();
  const panel = element('section', undefined, 'trajectory');
  panel.append(element('h4', 'Verified elevation profile'));
  const series = data.candidates.filter(c => c.samples && c.solar).map(c => ({ name: targets[c.target], values: c.samples, solar: c.solar }));
  if (!series.length) {
    panel.append(element('p', 'Five verified samples will appear with each nomination.'));
    return panel;
  }
  const canvas = element('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  const table = element('table', undefined, 'series-table');
  const head = table.createTHead().insertRow();
  for (const label of ['UTC + min', '00', '15', '30', '45', '60']) head.append(element('th', label));
  const tbody = table.createTBody();
  series.forEach((row, index) => {
    const tr = tbody.insertRow();
    const name = element('th', row.name);
    name.style.color = colors[index];
    name.scope = 'row';
    tr.append(name, ...row.values.map(value => element('td', (value / 100).toFixed(2) + '°')));
  });
  const conditions = series.map(row => row.name + ' · ' + row.solar.map(marker =>
    ({ NIGHT: 'Night', '*': 'Day', C: 'Civil', N: 'Nautical', A: 'Astronomical' })[marker]).join(' / '));
  panel.append(canvas, table, element('p', conditions.join(' · '), 'conditions'));
  chartObserver = new ResizeObserver(() => chart(canvas, series, data.floor));
  chartObserver.observe(canvas);
  return panel;
}

function calendar(data) {
  const start = new Date(data.start + ':00:00Z');
  const stop = new Date(start.getTime() + 3600000);
  const icsDate = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  const title = data.title.replace(/\\/g, '\\\\').replace(/[,;]/g, '\\$&').replace(/\r\n|\r|\n/g, '\\n');
  const target = data.candidates.find(c => same(c.wallet, data.winner));
  const url = new URL(location.href);
  url.searchParams.set('window', data.id);
  url.hash = 'ledger';
  const contents = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Nocturne Observatory//EN', 'BEGIN:VEVENT',
    'UID:' + data.id + '-' + address + '@nocturne-observatory',
    'DTSTAMP:' + icsDate(new Date()), 'DTSTART:' + icsDate(start), 'DTEND:' + icsDate(stop),
    'SUMMARY:' + title + ' — ' + targets[target.target], 'URL:' + url.href, 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
  const objectUrl = URL.createObjectURL(new Blob([contents], { type: 'text/calendar;charset=utf-8' }));
  Object.assign(element('a'), { href: objectUrl, download: 'nocturne-window-' + data.id + '.ics' }).click();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

function render() {
  $('new-window').disabled = !address || busy;
  const data = selected;
  if (!data) return;
  const active = wallet.active();
  const coordinator = same(active?.address, data.scheduler);
  const applicant = data.candidates.find(c => same(c.wallet, active?.address));
  const winner = same(active?.address, data.winner);
  const locked = busy || (active && active.network !== chainHex);
  const heading = element('div', undefined, 'detail-heading');
  const title = element('div');
  title.append(element('p', 'Window #' + data.id + ' · ' + utc(data.start)), element('h3', data.title));
  heading.append(title, element('span', statusName[data.state], 'badge ' + data.state));
  const facts = element('dl', undefined, 'record-facts');
  for (const [key, value] of [['Scheduler', data.scheduler], ['Elevation floor', data.floor + '° at each checkpoint'],
    ['Your role', coordinator ? 'Scheduler' : applicant ? 'Applicant' : active ? 'Observer / prospective applicant' : 'Read-only visitor'],
    ['Selected wallet', data.winner || 'Pending or unallocated']]) {
    facts.append(element('dt', key), element('dd', value));
  }
  let message = roundMessages[data.state];
  if (data.reason === 'TWILIGHT') message = 'At least one checkpoint was classified as twilight or daylight. The window closed without an offer.';
  if (data.reason === 'TARGET_BELOW_FLOOR') message = 'Every target missed the minimum elevation. The window closed without an offer.';
  const columns = element('div', undefined, 'detail-columns');
  const applications = element('section');
  applications.append(element('h4', 'Applications · ' + data.candidates.length + ' / 2'));
  if (!data.candidates.length) applications.append(element('p', 'No targets nominated yet.'));
  for (const candidate of data.candidates) {
    const card = element('div', undefined, 'candidate');
    const qualification = data.state === 'OPEN' ? 'Ephemeris verified' : candidate.eligible ? 'Eligible' : 'Ineligible';
    const result = candidate.samples ? qualification + ' · minimum ' + (candidate.floor / 100).toFixed(2) + '°' : 'Awaiting verification';
    card.append(element('strong', targets[candidate.target]), element('p', candidate.wallet), element('p', result),
      link('JPL source', horizonUrl(candidate.target, data.start)));
    applications.append(card);
  }
  columns.append(trajectory(data), applications);
  const actions = element('div', undefined, 'button-row record-actions');
  if (!coordinator && !applicant && data.state === 'OPEN' && data.candidates.length < 2) {
    const nominate = control('Nominate a target', () => {
      if (!needWallet()) return;
      $('nomination-target').replaceChildren(...Object.entries(targets).filter(([id]) => !data.candidates.some(c => c.target === id))
        .map(([id, name]) => Object.assign(element('option', name), { value: id })));
      $('nomination').showModal();
    }, 'gold-button');
    nominate.disabled = locked;
    actions.append(nominate);
  }
  if (coordinator && data.state === 'OPEN' && data.candidates.length) {
    const allocate = control('Allocate observing hour', () => preview('allocate', [BigInt(data.id)], 'Allocate from verified ephemerides for window #' + data.id), 'gold-button');
    allocate.disabled = locked;
    actions.append(allocate);
  }
  if (winner && data.state === 'OFFERED') {
    const claim = control('Confirm reservation', () => preview('claim', [BigInt(data.id)], 'Confirm reservation for window #' + data.id), 'gold-button');
    claim.disabled = locked;
    actions.append(claim);
  }
  if (data.state === 'RESERVED') actions.append(control('Export observing calendar', () => calendar(data), 'gold-button'));
  const permalink = new URL(location.href);
  permalink.searchParams.set('window', data.id);
  permalink.hash = 'ledger';
  actions.append(link('Permalink', permalink.href));
  const hash = current?.window === data.id ? current.hash : publicReceipts[data.id];
  if (hash) actions.append(link('Window receipt', explorer + '/tx/' + hash));
  $('window').replaceChildren(heading, facts, element('p', message, 'detail-copy'), columns, actions);
}

async function load(preferred, opened) {
  if (!address) throw Error('No deployed observatory is configured.');
  const id = ++generation;
  const count = BigInt(await read(address, 'count'));
  const target = preferred ? BigInt(preferred) : count;
  if (preferred && (target < 1n || target > count)) throw Error('No finalized record for that window.');
  const recent = Array.from({ length: Number(count > 6n ? 6n : count) }, (_, i) => count - BigInt(i));
  if (target && !recent.includes(target)) recent.push(target);
  const records = await Promise.all(recent.map(async key => ({ ...JSON.parse(await read(address, 'window', [key])), id: String(key) })));
  if (id !== generation) throw Error('Another window was selected while the ledger was loading.');
  const match = opened ? records.find(r => same(r.scheduler, opened.scheduler) && r.start === opened.start)
    : records.find(r => BigInt(r.id) === target);
  if (opened && !match) throw Error('The new window is outside the recent registry. Search for it by ID.');
  windows = records;
  selected = match;
  $('window-list').replaceChildren(...windows.map(row => {
    const button = control('', () => choose(row.id), 'window-item');
    button.append(element('strong', '#' + row.id + ' · ' + row.title), element('span', utc(row.start) + ' · ' + statusName[row.state]));
    button.setAttribute('aria-current', String(row.id === match?.id));
    return button;
  }));
  if (!selected) $('window').replaceChildren(element('p', 'The ledger is empty. Schedule an observing hour to begin.'));
  render();
}

async function choose(id) {
  if (busy) return;
  try { await load(id); }
  catch (error) { note(error.message, current?.hash); }
}

function needWallet() {
  const selectedWallet = wallet.active();
  if (!selectedWallet || selectedWallet.network !== chainHex) {
    note(selectedWallet ? 'Switch to Stable Studionet before signing.' : 'Connect a wallet to sign this action.', current?.hash);
    $('wallet-open').click();
    return false;
  }
  return true;
}

function preview(fn, args, explanation) {
  if (busy || !needWallet()) return;
  const active = wallet.active();
  pendingAction = { fn, args, active, signer: active.address, window: selected?.id };
  $('sign-details').textContent = explanation + '\n' + active.name + ' · ' + active.address + '\nStable Studionet · 61999';
  $('sign').showModal();
}

function remember(entry) {
  current = entry;
  try { localStorage.setItem(storageKey, JSON.stringify({ ...entry, contract: address })); } catch { /* Storage is optional. */ }
}

async function readback(entry) {
  try {
    await load(entry.window, entry.opened);
    remember({ ...entry, window: entry.window ?? selected?.id, phase: 'complete' });
    render();
    note('Execution succeeded. Finalized window read back.', entry.hash);
  } catch {
    note('Execution succeeded. Finalized state could not be read. Retry the read before submitting again.', entry.hash,
      control('Retry finalized read', () => readback(entry)));
  }
}

async function settle(entry) {
  try {
    const receipt = await client.waitForTransactionReceipt({ hash: entry.hash, waitUntil: 'finalized', fullTransaction: true, interval: 4500, retries: 70 });
    if (receipt.statusName !== 'FINALIZED') throw Error('Finality unconfirmed');
    const consensus = receipt.result_name ?? receipt.resultName;
    if (execution(receipt) !== 'SUCCESS' || consensus !== 'MAJORITY_AGREE') {
      remember({ ...entry, phase: 'failed' });
      await load(entry.window).catch(() => {});
      note(refusal(receipt) || (consensus !== 'MAJORITY_AGREE'
        ? 'The validators did not agree. The window state was refreshed. Check the receipt before retrying.'
        : 'Finalized without successful execution. Check the receipt and window state before retrying.'), entry.hash);
      return;
    }
    remember({ ...entry, phase: 'executed' });
    await readback(entry);
  } catch {
    note('Finality is still unconfirmed. Check this receipt before signing another write.', entry.hash, control('Check receipt', () => settle(entry)));
  }
}

$('sign-confirm').onclick = async () => {
  $('sign').close();
  if (busy || !pendingAction) return;
  if (current?.phase === 'pending') { await settle(current); return; }
  if (current?.phase === 'executed') { await readback(current); return; }
  const { fn, args, active, signer, window: id } = pendingAction;
  busy = true;
  wallet.lock(true);
  try {
    note('Checking selected wallet and fee quote…', current?.hash);
    const fees = await studioFees(signer);
    const signerClient = await wallet.signer(active, signer);
    note('Waiting for wallet signature…', current?.hash);
    const hash = await signerClient.writeContract({ address, functionName: fn, args, fees });
    const opened = fn === 'open_window' ? { start: args[1], scheduler: signer } : undefined;
    const entry = { hash, phase: 'pending', window: opened ? undefined : id, opened };
    remember(entry);
    note('Submitted. Waiting for consensus and finality…', hash);
    await settle(entry);
  } catch (error) {
    note(error.code === 4001 || error.cause?.code === 4001 ? 'Signature declined.' : error.message || 'Transaction submission failed.', current?.hash);
  } finally { busy = false; wallet.lock(false); }
};

$('new-window').onclick = () => { if (needWallet()) $('schedule').showModal(); };
$('schedule-form').onsubmit = event => {
  event.preventDefault();
  const input = new FormData(event.currentTarget);
  const title = String(input.get('title')).trim();
  if (!title) return;
  const start = input.get('date') + 'T' + String(input.get('hour')).padStart(2, '0');
  $('schedule').close();
  preview('open_window', [title, start, BigInt(input.get('floor'))], 'Schedule “' + title + '” at ' + utc(start));
};
$('nomination-form').onsubmit = event => {
  event.preventDefault();
  const target = new FormData(event.currentTarget).get('target');
  $('nomination').close();
  if (selected && targets[target]) preview('nominate', [BigInt(selected.id), target], 'Nominate ' + targets[target] + ' for window #' + selected.id);
};
$('find').onsubmit = event => { event.preventDefault(); choose($('lookup').value); };
$('refresh').onclick = () => choose(selected?.id);
for (const button of document.querySelectorAll('[data-close]')) button.onclick = () => $(button.dataset.close).close();

try {
  const response = await fetch(import.meta.env.BASE_URL + 'deployment.json');
  if (!response.ok) throw Error('No deployed observatory is configured.');
  const config = await response.json();
  address = getAddress(config.address);
  publicReceipts = config.receipts ?? {};
  $('contract-link').href = explorer + '/address/' + address;
  $('contract-link').hidden = false;
  const requested = new URLSearchParams(location.search).get('window');
  if (requested && /^[1-9][0-9]{0,77}$/.test(requested)) {
    try { await load(requested); } catch (error) { note(error.message); await load(); }
  } else {
    const windowCount = BigInt(await read(address, 'count'));
    await load(windowCount ? '1' : undefined);
  }
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (same(saved?.contract, address) && /^0x[0-9a-f]{64}$/i.test(saved?.hash)) {
      current = saved;
      render();
      if (saved.phase === 'pending') note('A previously submitted transaction needs a finalized receipt.', saved.hash, control('Check receipt', () => settle(saved)));
      if (saved.phase === 'executed') note('Execution succeeded. Retry the finalized read.', saved.hash, control('Retry finalized read', () => readback(saved)));
    }
  } catch { /* Corrupt session markers do not affect the ledger. */ }
} catch (error) {
  $('window').replaceChildren(element('p', error.message));
  note('The observing ledger could not load. Refresh to retry.');
}
render();
