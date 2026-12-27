// padplay.js: the game by controller. A highlight moves over whatever can be
// chosen now (people, things and exits; replies; battle commands; menus), and
// pressing it is the same as clicking it. The command line is typed on the
// "Say or do…" sheet.
// It changes nothing until a controller is used, and steps aside as soon as a
// key, the mouse or a finger is. Reading the controller is in gamepad.js.
import { S } from './state.js';
import * as U from './ui.js';
import * as W from './world.js';
import { el } from './util.js';
import { sfx, unlock, gate, audioState } from './audio.js';
import { openBag, combineItems, itemDef, itemName } from './items.js';
import { openParty } from './party.js';
import { openJournal, openMap, settings } from './menus.js';
import { B } from './battle.js';
import { reportOpen, reportBlocks, showReport } from './report.js';
import { pad, button, buttonName } from './gamepad.js';

const $ = (s) => document.querySelector(s);
let on = false;          // a controller was the last thing used
let seen = false;        // one has been used since the page loaded
let input = 'keyboard';
let cur = null;          // the highlighted button
let last = { id: null, kind: null };   // the scope it's in
let guardUntil = 0;      // choices that have only just appeared can't be picked yet
let silent = false;      // begun by controller, which browsers don't let start the sound
let createDown = false;  // Create went down where it opens the journal: it does as it's let go
let pauseGame = null;    // the game's own way to pause (main.js)
let toDetail = 0;        // the bag has just opened an item: go to what can be done with it
let cmd = null;          // the "Say or do…" sheet, while it's open
let bar = null, note = null, barHTML = '', noteText = '';
const places = new Map();   // scope -> where the highlight was, to come back to

export function initPad(pause) {
  pauseGame = pause;
  bar = el('div', { id: 'padbar', 'aria-hidden': 'true' });
  note = el('p', { id: 'padnote' });
  $('#app').append(bar);
  $('#title-inner').append(note);
  U.ui.pad = { on: () => on, words: padWords, howTo };
  // Browsers let a key or a click start the sound, but not a controller.
  gate.hold = () => (silent = on && !!navigator.userActivation && !navigator.userActivation.hasBeenActive);
  addEventListener('keydown', e => { if (!reportBlocks(e) && e.isTrusted && !['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) away('keyboard'); }, true);
  addEventListener('pointerdown', e => { if (!reportBlocks(e) && e.isTrusted) away(e.pointerType === 'touch' ? 'touch' : 'keyboard'); }, true);
  for (const ev of ['keydown', 'pointerup']) addEventListener(ev, e => { if (silent && e.isTrusted) { silent = false; unlock(); } }, true);
  requestAnimationFrame(tick);
}
export function padState() { return { input, controller: pad.connected ? pad.id : null }; }

// ---------- on and off ----------
function take() {
  input = 'gamepad';
  document.body.dataset.pad = pad.family;
  if (on) return;
  on = seen = true;
  document.body.classList.add('pad');
  $('#cmd-input').blur();
  startLabel();
  U.layout();
}
function away(how) {
  input = how;
  document.querySelectorAll('.pad-lost').forEach(e => e.remove());
  if (!on) return;
  on = false;
  if (cmdOpen()) U.closeModal();
  mark(null);
  document.body.classList.remove('pad');
  startLabel();
  U.layout();
}
// The few lines of text that name a way to press things
function startLabel() {
  const b = $('[data-act="title:start"]');
  if (b) b.textContent = on ? 'Begin' : (!/Windows NT/.test(navigator.userAgent) && matchMedia('(pointer: coarse)').matches) ? 'Tap to begin' : 'Click, or press any button';
}
function padWords(s) {
  return String(s).replace('Choose a target (or tap it in the picture)', 'Choose a target')
    .replace('tap Stop to take over', `press ${buttonName('top')} to take over`)
    .replace('until you tap Stop', 'until you stop it')
    .replace('Tap again to buy', 'Press again to buy')
    .replace(/\bTap (to equip|anything here|one to|an item)/, 'Choose $1');
}
// Pulled out or out of battery: pause, and say so.
function lost() {
  if (!on || !$('#game').classList.contains('on')) return;
  if (cmdOpen()) U.closeModal();
  if (!$('#card').classList.contains('hidden')) { U.toast('Controller disconnected'); return; }   // a story card waits anyway
  if (!U.modalOpen()) pauseGame();
  if (!document.querySelector('.pad-lost')) $('#modal-body').prepend(el('p', { class: 'pad-lost', text: 'Controller disconnected. Reconnect it, or use the keyboard or mouse.' }));
}

// ---------- what can be chosen now ----------
// -> { id (a change of it means a new screen or question), kind, els, scroll, first }
const shown = (e) => !!e && e.getClientRects().length > 0 && !e.disabled;
const all = (sel) => [...document.querySelectorAll(sel)].filter(shown);
let uid = 0; const ids = new WeakMap();
const idOf = (o) => { if (!ids.has(o)) ids.set(o, ++uid); return ids.get(o); };
const SHEET = 'Say or do…';
const title = () => $('#modal-title').textContent;
const inDock = (act) => all(`#dock-body [data-act="${act}"]`)[0];
function cmdOpen() {
  if (cmd && !(U.modalOpen() && title() === SHEET)) { cmd = null; $('#modal').classList.remove('padcmd'); }
  return !!cmd;
}

function scope() {
  const card = $('#card');
  if (!card.classList.contains('hidden') && card.firstChild) return { id: 'card' + idOf(card.lastChild), kind: 'card', els: all('#card .btns .btn'), scroll: card };
  if (U.modalOpen()) {
    const c = cmdOpen(), els = all('#modal-body button');
    return { id: 'modal ' + title() + (c ? cmd.step + cmd.verb : ''), kind: c ? 'cmd' : 'modal', els, scroll: $('#modal-body'), first: all('#modal-body .list button')[0] || all('#modal-body .seg:first-child .on')[0] };
  }
  if ($('#title').classList.contains('on')) return { id: 'title', kind: $('[data-act="title:start"]') ? 'begin' : 'title', els: all('#title-menu button') };
  if (!$('#game').classList.contains('on')) return { id: 'none', kind: 'none', els: [] };
  const els = all('#dock-body .btn'), scroll = $('#log');
  if (B.on) {
    const act = els[0]?.dataset.act || '';
    const who = act === 'battle:attack' ? $('.pm.active')?.dataset.id : els.map(b => b.dataset.act).join();
    return { id: 'battle ' + who, kind: els.length ? 'battle' : 'busy', els, scroll };
  }
  if (W.W.busy || W.W.mode !== 'explore') {
    if (!els.length) return { id: 'busy', kind: 'busy', els, scroll };
    return { id: 'ask' + els.map(b => b.dataset.act + b.textContent).join('|'), kind: els.length === 1 && els[0].dataset.act === 'continue' ? 'told' : 'ask', els, scroll };
  }
  const w = W.W, id = w.usingOn ? 'use ' + w.usingOn.id : w.selected ? 'verbs ' + w.selected.id : w.holdDock ? 'again' : 'room ' + w.tab;
  return { id: S.room + ' ' + id, kind: 'room', els: [...all('#scene-toggle, #tabs .tab'), ...els], scroll, first: id.startsWith('room') ? all('#dock-body .chip[data-act^="thing:"]')[0] || all('#dock-body .exit')[0] || els[0] : els[0] };
}

// ---------- the highlight ----------
// Lists are rebuilt all the time, so a place is remembered by what its button does.
const placeOf = (e) => e.dataset.act || e.getAttribute('aria-label') || e.textContent;
function mark(e) {
  if (cur && cur !== e) cur.classList.remove('pad-at');
  cur = e;
  e?.classList.add('pad-at');
}
function keep(sc, e) { places.set(sc.id, { place: placeOf(e), index: sc.els.indexOf(e) }); }
function goTo(e, sc) {
  mark(e); keep(sc, e); intoView(e);
  if (sc.els.indexOf(e) === 0 && ['modal', 'cmd'].includes(sc.kind)) sc.scroll.scrollTop = 0;   // the top of a list shows what's above it, too
}
function intoView(e) {
  const box = e.closest('#dock-body, #modal-body');
  if (!box) return;
  const r = e.getBoundingClientRect(), b = box.getBoundingClientRect(), top = b.top + (cmd ? 62 : 6);
  if (r.top < top) box.scrollTop -= top - r.top;
  else if (r.bottom > b.bottom - 6) box.scrollTop += Math.min(r.bottom - b.bottom + 6, r.top - top);
}
function settle(sc) {
  if (cur && cur.isConnected && shown(cur) && sc.els.includes(cur)) { if (!cur.classList.contains('pad-at')) mark(cur); return; }
  const was = places.get(sc.id), els = sc.els;
  const e = (was && (els.find(x => placeOf(x) === was.place) || els[Math.min(was.index, els.length - 1)])) || (els.includes(sc.first) ? sc.first : els[0]) || null;
  mark(e);
  if (e) { keep(sc, e); intoView(e); }
}
function move(dir, sc) {
  const side = dir === 'left' || dir === 'right', fwd = dir === 'right' || dir === 'down';
  let best = null, least = Infinity;
  if (cur) {
    const a = cur.getBoundingClientRect();
    for (const e of sc.els) {
      if (e === cur) continue;
      const b = e.getBoundingClientRect();
      const [a0, a1, b0, b1] = side ? [a.left, a.right, b.left, b.right] : [a.top, a.bottom, b.top, b.bottom];
      const [c0, c1, d0, d1] = side ? [a.top, a.bottom, b.top, b.bottom] : [a.left, a.right, b.left, b.right];
      if (fwd ? b0 + b1 <= a0 + a1 + 4 : b0 + b1 >= a0 + a1 - 4) continue;
      const ahead = fwd ? b0 - a1 : a0 - b1;
      const off = Math.max(0, d0 - c1, c0 - d1);
      if (side ? off > 0 : ahead < -8) continue;   // left and right stay in the row
      const cost = Math.max(0, ahead) + off * 2 + Math.abs(d0 + d1 - c0 - c1) * 0.1;
      if (cost < least) { least = cost; best = e; }
    }
    if (!best && side && cur.matches('.pc-key')) { const row = [...cur.parentElement.children]; best = row[fwd ? 0 : row.length - 1]; }   // a keyboard's row goes round
  }
  if (best) goTo(best, sc);
  else if (!side) scrollBy(sc, fwd ? 60 : -60);
  else if (sc.kind === 'modal') { const wide = $('#modal-body .map')?.parentElement; if (wide) wide.scrollLeft += fwd ? 60 : -60; }
}
function press(e, sc) {
  if (!e) return;
  keep(sc, e);
  if (/^bag:/.test(e.dataset.act || '') && !e.classList.contains('sel')) toDetail = 8;
  e.click();
}
function scrollBy(sc, d, behavior = 'instant') {
  if (!sc.scroll || !d) return;
  if (sc.scroll.id === 'log') sc.scroll.dispatchEvent(new Event('wheel'));   // the reader is scrolling: the log stays where they put it
  sc.scroll.scrollBy({ top: d, behavior });
}

// ---------- each frame ----------
let lastMs = 0;
function tick(ms) {
  requestAnimationFrame(tick);
  const dt = Math.min(50, ms - lastMs); lastMs = ms;
  const ev = pad.poll(ms);
  if (ev.lost) lost();
  if (reportOpen() || !on || ev.lost) createDown = false;
  if (reportOpen()) {   // "Report a bug" reads the controller itself (but not one without the standard layout: ○ still closes it there)
    if (!pad.standard && ev.pressed.includes(1)) window.gameReport.close();
    return;
  }
  if (ev.used) { take(); document.querySelectorAll('.pad-lost').forEach(e => e.remove()); }
  if (!on) return;
  const sc = scope();
  if (sc.id !== last.id) {
    pad.waitLetGo = true;   // a menu that opens while the stick is held waits for it
    // and choices, for a thumb still hurrying the story along
    guardUntil = ['told', 'busy', 'card', 'none', 'battle'].includes(last.kind) && sc.kind !== 'battle' || sc.kind === 'card' || sc.kind === 'battle' && last.kind !== 'battle' ? ms + 300 : 0;
    if (last.kind === 'modal' && sc.kind !== 'modal') for (const k of places.keys()) if (k.startsWith('modal')) places.delete(k);
    if (last.kind === 'title' && sc.kind !== 'modal') places.delete('title');   // the title starts at the top: Continue, never a New Game left over
    if (last.kind === 'modal' && sc.kind === 'card') places.delete('title');
    last = { id: sc.id, kind: sc.kind };
    mark(null);
  }
  if (toDetail && toDetail--) {
    const b = all('#modal-body .detail .actions .btn')[0];
    if (b) { toDetail = 0; goTo(b, sc); }
  }
  settle(sc);
  if (ev.dir && !pad.waitLetGo) move(ev.dir, sc);
  else if (ev.pressed.length) pressed(ev.pressed[0], sc, ms);
  // Create: a tap is the journal, as it's let go; a hold opens "Report a bug" (vendor/report.js).
  if (createDown && !pad.held[8]) { createDown = false; const tab = tabOf(scope()); if (tab) openTab(tab === 'Journal' ? 'play' : 'Journal'); }
  if (ev.scroll) scrollBy(sc, ev.scroll * dt * 0.8);
  hints(ev.pressed.length ? scope() : sc);
}

const TABS = ['play', 'Bag', 'Party', 'Journal', 'Map'];
function tabAt() {   // which of those is open
  if (!U.modalOpen()) return 'play';
  const t = title();
  return TABS.includes(t) ? t : /^Combine .*…$/.test(t) ? 'Bag' : /: (Weapon|Sidearm|Body|Head|Off|Trinket)/i.test(t) ? 'Party' : null;
}
// The one open, where the controller can turn between them
const tabOf = (sc) => (sc.kind === 'room' || sc.kind === 'modal' && !W.W.busy && !B.on && $('#game').classList.contains('on')) && tabAt();
function openTab(name) {
  if (U.modalOpen()) U.closeModal();
  ({ Bag: openBag, Party: openParty, Journal: openJournal, Map: openMap })[name]?.();
}

function pressed(i, sc, ms) {
  const k = sc.kind;
  if (k === 'begin') { if (i < 4 || i === 9) sc.els[0].click(); return; }
  if (k === 'title') { if (i === 0) press(cur, sc); return; }
  if (i === 6 || i === 7) { scrollBy(sc, (i === 6 ? -0.8 : 0.8) * (sc.scroll?.clientHeight || 0), 'smooth'); return; }
  if (i === 0) { if (ms >= guardUntil || k === 'told') press(cur, sc); return; }
  if (k === 'card') return;
  if (k === 'cmd') { cmdPressed(i, sc); return; }
  const tab = tabOf(sc);
  if (tab && (i === 4 || i === 5)) { openTab(TABS[(TABS.indexOf(tab) + (i === 4 ? -1 : 1) + TABS.length) % TABS.length]); return; }
  if (tab && i === 8) { createDown = true; return; }   // see tick
  if (k === 'modal') {
    if (i === 9) U.closeModal();
    if (i !== 1) return;
    const back = all('#modal-body [data-act="back"]')[0], item = cur?.closest('.detail') && $('#modal-body .row.sel');
    if (back) back.click(); else if (item) { press(item, sc); } else U.closeModal();
    return;
  }
  if (i === 9) { $('#btn-menu').click(); return; }
  if (i === 1) { inDock('back')?.click(); return; }
  if (k === 'battle') {
    if (i === 2) inDock('battle:repeat')?.click();
    else if (i === 3) (inDock('battle:stop-auto') || inDock('battle:auto-all'))?.click();
    else if (i === 4 || i === 5) {
      const ts = sc.els.filter(e => e.dataset.act.startsWith('target:'));
      if (ts.length) goTo(ts[(ts.indexOf(cur) + (i === 4 ? -1 : 1) + ts.length) % ts.length], sc);
    }
    return;
  }
  if (k === 'room' && i === 3) openBag();
  else if (k === 'room' && i === 2) openCmd();
}

// ---------- which button does what ----------
const hint = (pos, what) => `<span class="ph">${[].concat(pos).map(button).join('')} ${what}</span>`;
const typing = () => settings().typing !== false;
function hints(sc) {
  if (sc.kind === 'begin' || sc.kind === 'title') {
    if (sc.kind === 'begin' && sc.els[0] && sc.els[0].textContent !== 'Begin') startLabel();
    const n = [audioState().context === 'none' && silent ? 'For sound, click or press a key once.' : '', pad.standard ? '' : 'Controllers work best in Chrome or Edge.'].filter(Boolean).join(' ');
    if (n !== noteText) { noteText = n; note.textContent = n; }
  }
  const L1R1 = ['l1', 'r1'], scroll = hint('rstick', 'Scroll'), menu = hint('options', 'Menu');
  let h = '';
  switch (sc.kind) {
    case 'cmd': h = cmd.step === 'letters'
      ? hint('bottom', 'Letter') + hint('left', 'Delete') + hint('top', 'Space') + hint('options', 'Send') + hint(L1R1, 'Words') + hint('right', 'Back')
      : hint('bottom', 'Choose') + hint('right', 'Back') + hint(L1R1, 'Letters'); break;
    case 'modal': h = hint('bottom', 'Choose') + hint('right', 'Back') + (tabAt() && !W.W.busy ? hint(L1R1, 'Bag, Party…') : '') + scroll; break;
    case 'battle': h = hint('bottom', 'Choose') + (inDock('back') ? hint('right', 'Back') : '')
      + (sc.els.some(e => e.dataset.act.startsWith('target:')) ? hint(L1R1, 'Target') : '') + (inDock('battle:repeat') ? hint('left', 'Repeat') : '')
      + (inDock('battle:stop-auto') ? hint('top', 'Take over') : inDock('battle:auto-all') ? hint('top', 'Auto all') : '') + scroll + menu; break;
    case 'told': h = hint('bottom', 'Continue') + scroll + menu; break;
    case 'ask': h = hint('bottom', 'Choose') + (inDock('back') ? hint('right', 'Cancel') : '') + scroll + menu; break;
    case 'busy': h = scroll + menu; break;
    case 'room': h = hint('bottom', 'Choose') + (inDock('back') ? hint('right', 'Back') : '') + (typing() ? hint('left', 'Say or do…') : '') + hint('top', 'Bag') + hint(L1R1, 'Bag, Party…') + scroll + menu;
  }
  if (h !== barHTML) { barHTML = h; bar.innerHTML = h; }
}

// The controller's part of "How to play", once one has been used.
function howTo() {
  if (!seen) return null;
  const line = (pos, what) => hint(pos, `<span>${what}</span>`);
  return el('div', { class: 'how-pad', html: '<p><em>Controller</em>: the left stick or d-pad moves the highlight.</p>' + [
    line('bottom', 'choose, or continue'), line('right', 'back, or cancel'), line('left', 'say or do: build a command, or spell one out (in battle: Repeat)'),
    line('top', 'bag (in battle: Auto all, or take over)'), line(['l1', 'r1'], 'Bag, Party, Journal, Map (in battle: change target)'),
    line('rstick', 'scroll the story'), line(['l2', 'r2'], 'scroll a page'), line('create', 'Journal'), ...(showReport() ? [line('create', 'held: report a bug')] : []), line('options', 'menu')].join('')
    + (pad.standard ? '' : '<p>Controllers work best in Chrome or Edge.</p>') });
}

// ---------- "Say or do…": the command line ----------
// A command from everyday verbs and what the game's own buttons already show,
// or one spelled out letter by letter.
const VERBS = [['look', 'Look at'], ['talk', 'Talk to'], ['take', 'Take'], ['use', 'Use'], ['give', 'Give'], ['combine', 'Combine'], ['go', 'Go'], ['', 'Something else…']];
const SAY = { look: 'look at', talk: 'talk to', take: 'take', use: 'use', give: 'give', combine: 'combine', go: 'go' };
const JOIN = { use: 'on', give: 'to', combine: 'with' };
const ROWS = ['qwertyuiop', "asdfghjkl'", 'zxcvbnm-'];

function openCmd() {
  if (!typing()) return;
  cmd = { step: 'verb', verb: '', first: null, text: '' };
  $('#modal').classList.add('padcmd');
  U.openModal(SHEET, drawCmd, () => { cmd = null; $('#modal').classList.remove('padcmd'); });
}
function setCmd(o) { Object.assign(cmd, o); if (o.step) $('#modal-body').scrollTop = 0; U.refreshModal(null, drawCmd); }
// Close the sheet, then do it.
function act(f) { U.closeModal(); f(); }
function send() { const t = cmd.text; if (t.trim()) act(() => W.command(t)); }

const carried = (types) => Object.keys(S.inv).filter(id => S.inv[id] > 0 && types.includes(itemDef(id)?.type)).sort((a, b) => (itemDef(b).type === 'key') - (itemDef(a).type === 'key') || (S.order[b] || 0) - (S.order[a] || 0));
const HANDY = ['key', 'consumable', 'junk'];
function choices() {
  const { verb, step, first } = cmd, things = W.visibleThings();
  const thing = (t, v) => ({ label: W.chipName(t.name), go: () => act(() => W.doVerb(t, v)) });
  const item = (id) => ({ label: itemName(id), go: () => setCmd({ step: 'second', first: id }) });
  if (step === 'verb') return VERBS.map(([v, label]) => ({ label, go: () => setCmd(v ? { step: 'first', verb: v } : { step: 'letters', text: '' }) }));
  if (step === 'second') {
    if (verb === 'combine') return carried(['key']).filter(id => id !== first).map(id => ({ label: itemName(id), go: () => act(async () => { U.logYou(soFarOf('combine', first) + itemName(id)); await combineItems(first, id); W.renderDock(); }) }));
    const on_ = verb === 'give' ? things.filter(t => t.kind === 'person') : [...things, W.PARTY_THING];
    return on_.map(t => ({ label: W.chipName(t.name), go: () => act(() => W.useItemOn(first, t)) }));
  }
  switch (verb) {
    case 'look': return [{ label: 'Everything here', go: () => act(W.lookAround) }, ...things.map(t => thing(t, 'Look')),
      ...carried(['key', 'consumable', 'junk', 'weapon', 'body', 'head', 'offhand', 'trinket']).map(id => ({ label: itemName(id), go: () => act(() => { U.logYou('Look at ' + itemName(id)); U.logSay(itemDef(id).desc || itemName(id)); }) }))];
    case 'talk': return things.filter(t => t.talk).map(t => thing(t, 'Talk'));
    case 'take': return things.filter(t => t.kind !== 'person' && !t.noTake && t.take !== undefined).map(t => thing(t, 'Take'));
    case 'go': return W.exitsForKeys().map(x => { const l = W.exitLabel(x); return { label: `${l.dirName}: ${l.name}`, go: () => act(() => W.go(x)) }; });
    default: return carried(verb === 'combine' ? ['key'] : HANDY).map(item);
  }
}
const soFarOf = (verb, first) => `${SAY[verb]} ${itemName(first).toLowerCase()} ${JOIN[verb]} `;
function soFar() {
  const { step, verb, first, text } = cmd;
  return step === 'letters' ? text : step === 'verb' ? '' : step === 'first' ? SAY[verb] + ' ' : soFarOf(verb, first);
}
function drawCmd(body) {
  const key = (label, go, cls = '') => el('button', { class: 'pc-key ' + cls, 'aria-label': label, onclick: go }, label);
  body.append(el('div', { class: 'pc-line' }, el('span', { class: 'pc-prompt', text: '›' }), el('span', { class: 'pc-text' }, soFar(), el('i', { class: 'pc-caret' }))));
  if (cmd.step === 'letters') {
    const type = (c) => setCmd({ text: cmd.text + c });
    body.append(el('div', { class: 'pc-keys' }, ROWS.map(r => el('div', { class: 'pc-row' }, [...r].map(c => key(c, () => type(c))))),
      el('div', { class: 'pc-row' }, key('space', () => type(' '), 'pc-wide'), key('delete', () => setCmd({ text: cmd.text.slice(0, -1) }), 'pc-wide'), key('send', send, 'pc-wide'))));
    return;
  }
  const list = choices();
  body.append(list.length ? el('div', { class: 'pc-words' }, list.map(c => el('button', { class: 'btn', onclick: () => { sfx('click'); c.go(); } }, c.label))) : el('p', { text: 'Nothing for that just now.' }));
}
function cmdPressed(i) {
  const letters = cmd.step === 'letters', start = { step: 'verb', verb: '', first: null, text: '' };
  if (i === 4 || i === 5) setCmd(letters ? start : { step: 'letters', text: soFar() });
  else if (i === 1) {
    if (cmd.step === 'verb') U.closeModal();
    else setCmd(cmd.step === 'second' ? { step: 'first', first: null } : start);
  } else if (letters && i === 2) setCmd({ text: cmd.text.slice(0, -1) });
  else if (letters && i === 3) setCmd({ text: cmd.text + ' ' });
  else if (letters && i === 9) send();
  else if (i === 9) U.closeModal();
}
