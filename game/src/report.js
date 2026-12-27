// "Report a bug": the gh-feedback form (vendor/gh-feedback.js), opened from the
// Menu and Settings, with Ctrl+Shift+F, or by holding Create on a controller.
// It files an issue in the game's repo. The plumbing (all but the menus'
// buttons) is vendor/report.js; this is what it needs to know of this game.
const report = window.gameReport;

export const showReport = () => !!report?.shown();
export const openReport = () => report?.open();

// While the form is open the player is typing: the game ignores every key, touch and button.
export const reportOpen = () => !!report?.isOpen();
export const reportBlocks = e => reportOpen() || !!e?.composedPath?.().some(n => n.id === 'report');

// The picture of the moment: the scene as it was when the game paused (the
// Menu or Settings opened over it), cleared when the game resumes.
export const snapshot = () => report?.snapshot();
export const clearShot = () => report?.resumed();
const png = cv => new Promise(r => cv.toBlob(r, 'image/png'));
function grab() {
  if (document.getElementById('game')?.classList.contains('on')) return png(document.getElementById('scene'));
  const img = document.querySelector('#title-art img');   // on the title: its painting
  if (!img?.naturalWidth) return null;
  const cv = document.createElement('canvas');
  cv.width = img.naturalWidth; cv.height = img.naturalHeight;
  cv.getContext('2d').drawImage(img, 0, 0);
  return png(cv);
}

function state() {
  const s = window.__game?.state?.();
  if (!s) return {};
  if (s.screen === 'title') return { at: 'title screen', input: s.input };
  return {
    at: `${s.screen}, ${s.chapter}, ${s.roomName || ''} (${s.room})`, gold: s.gold,
    party: (s.party || []).map(p => `${p.id} L${p.level} ${p.hp}hp ${p.mp}mp`).join(', '),
    battle: s.battle ? `round ${s.battle.round}: ${s.battle.enemies.filter(e => !e.dead).map(e => `${e.name} ${e.hp}hp`).join(', ')}` : 'none',
    card: s.card, busy: s.busy, input: s.input,
  };
}

// pause: the game's own way to pause, if it isn't already (main.js).
export function setupReport(pause) {
  report?.setup({ game: 'BarbarAIn', key: 'barbarain.v1', visibility: 'on', state, pause, grab });
}
