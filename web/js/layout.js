// Showing, hiding and resizing the side columns.
import {$, narrow} from './dom.js';

// ---- show and hide ----
const navs = {Toc: '#toc', Threads: '#threadNav'};

function setNav(name, on) {
  $(navs[name]).hidden = !on;
  $('#toggle' + name).setAttribute('aria-expanded', on);
}

export function toggleNav(name, on = $(navs[name]).hidden) {
  setNav(name, on);
  if (!narrow()) localStorage['nav-' + name] = on ? 'open' : 'closed';
}

for (const name in navs) {
  $('#toggle' + name).onclick = () => toggleNav(name);
  setNav(name, !narrow() && localStorage['nav-' + name] !== 'closed');
}

// ---- widths ----
// Each is a CSS variable, remembered under the same name. The right column has one width for the list alone and one for an open thread.
const setWidth = (name, px) => document.documentElement.style.setProperty('--' + name, px + 'px');
for (const name of ['tocWidth', 'listWidth', 'threadWidth']) if (localStorage[name]) setWidth(name, localStorage[name]);

// grows: 1 if dragging the grip to the right makes the pane wider, -1 if narrower.
function makeResizable(grip, {pane, other, grows, min, name}) {
  const resize = px => {
    const max = $('#columns').clientWidth - other.offsetWidth - 320;   // always leave room for the notebook
    localStorage[name()] = Math.round(Math.max(min, Math.min(px, max)));
    setWidth(name(), localStorage[name()]);
  };
  grip.onmousedown = e => e.preventDefault();   // no text selection, and an open editor stays open
  grip.onpointerdown = e => {
    const from = e.clientX, width = pane.offsetWidth;
    grip.setPointerCapture(e.pointerId);
    grip.onpointermove = e => resize(width + grows * (e.clientX - from));
    grip.onpointerup = grip.onpointercancel = () => grip.onpointermove = null;
  };
  grip.ondblclick = () => { localStorage.removeItem(name()); document.documentElement.style.removeProperty('--' + name()); };
  grip.onkeydown = e => {
    const step = {ArrowLeft: -20, ArrowRight: 20}[e.key];
    if (step) { e.preventDefault(); resize(pane.offsetWidth + grows * step); }
  };
}
makeResizable($('#tocGrip'), {pane: $('#toc'), other: $('#side'), grows: 1, min: 140, name: () => 'tocWidth'});
makeResizable($('#sideGrip'), {pane: $('#side'), other: $('#toc'), grows: -1, min: 180,
  name: () => $('#thread').hidden ? 'listWidth' : 'threadWidth'});
