// The lists of contents and threads, the highlighted passages, and going from one to the other.
import {$, main, h, button, narrow, on} from './dom.js';
import {writtenHeadings, firstLine} from './markdown.js';
import {headings, cellTitle} from './cells.js';
import {passage} from './passages.js';
import {shown, threadTitle, openThread, closeThread} from './threads.js';
import {toggleNav} from './layout.js';

const mainCells = () => [...main.querySelectorAll(':scope > .cell')];
const isEditing = el => el.text.querySelector('textarea');

// ---- where the cursor is: a cell and the index of the heading above it (-1: before any heading) ----
let here = null;
const headingAbove = (el, node) => headings(el).findLastIndex(e =>
  e.contains(node) || e.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING);

function setHere(el, head) {
  if (here?.el === el && here.head === head) return;
  here = {el, head};
  updateNav();
}

function locate(e) {
  const el = e.target.closest?.('main > .cell');
  if (!el) return;
  if (e.target.tagName === 'TEXTAREA' && el.cell.type === 'note')
    setHere(el, writtenHeadings(e.target.value.slice(0, e.target.selectionStart)).length - 1);
  else if (e.type === 'pointerdown') setHere(el, headingAbove(el, e.target));
  else if (here?.el !== el) setHere(el, -1);   // reached with the keyboard
}
for (const type of ['pointerdown', 'focusin', 'keyup', 'click']) main.addEventListener(type, locate);

// ---- drawing ----
let timer;
function updateNav() { timer ||= setTimeout(() => { timer = null; drawNav(); }, 150); }
on('changed', updateNav);
on('rendered', updateNav);

function drawNav() {
  const contents = [], threads = [], passages = [];
  mainCells().forEach((el, i) => {
    const own = el.cell.threads || [], heads = headings(el), entries = outline(el, i, heads);
    if (own.length) threads.push({title: cellTitle(el) || 'Untitled cell'});
    own.forEach((t, j) => {
      const range = passage(el, t);
      if (range) passages.push(range);
      // Count the thread at the heading it falls under, or else at the cell's first entry.
      const under = range ? heads.findLastIndex(e => range.comparePoint(e, 0) <= 0) : -1;
      const entry = entries.find(e => e.head === under) || entries[0];
      if (entry) entry.threads++;
      threads.push({i, j, title: threadTitle(t), cells: t.cells.length, open: shown?.thread === t});
    });
    contents.push(...entries);
    el.classList.toggle('threaded', own.length > 0);
  });
  highlight('threads', passages);
  highlight('thread-open', shown ? [passage(shown.parent, shown.thread)] : []);
  $('#toggleThreads').textContent = `Threads (${threads.filter(t => 'j' in t).length})`;
  drawList('#toc', 'Contents', 'Questions and headings appear here.', contents, contentsEntry);
  markHere(contents);
  drawList('#threadNav', 'Threads', 'Select text and choose “Discuss in thread” to start one.', threads, threadEntry);
}

// The contents entries of the i-th cell: {i, head, level, title, threads}. head is the index of the heading, or -1 for the cell itself.
function outline(el, i, heads) {
  const {cell} = el, isNote = cell.type === 'note', title = cellTitle(el);
  const found = isNote && isEditing(el) ? writtenHeadings(cell.text) : heads.map(e => ({level: +e.tagName[1], title: firstLine(e)}));
  const top = isNote ? 1 : Math.min(...found.map(f => f.level)) - 1;
  const entries = found.map((f, head) => ({i, head, level: f.level - top, title: f.title, threads: 0}));
  if (isNote ? !found.length && cell.threads?.length : title) entries.unshift({i, head: -1, level: 0, title, threads: 0});
  return entries;
}

function highlight(name, ranges) {
  if (window.Highlight) CSS.highlights.set(name, new Highlight(...ranges.filter(Boolean)));
}

const drawn = {};
function drawList(id, title, empty, data, entry) {   // redraw only on a real change, to keep focus and scroll
  const key = JSON.stringify(data);
  if (drawn[id] === key) return;
  drawn[id] = key;
  $(id).replaceChildren(h('h2', {textContent: title}), ...(data.length ? data.map(entry) : [h('p', {textContent: empty})]));
}

function navButton(label, note, onclick) {
  const b = button('', onclick);
  b.append(h('span', {textContent: label}), ...(note ? [note] : []));
  b.title = label;
  return b;
}

function contentsEntry(e) {
  const note = e.threads && h('small', {textContent: e.threads, title: e.threads === 1 ? '1 thread' : e.threads + ' threads'});
  const b = navButton(e.title, note, () => {
    const el = mainCells()[e.i];
    if (narrow()) toggleNav('Toc', false);
    setHere(el, e.head);
    (headings(el)[e.head] || el).scrollIntoView({block: 'start'});
    el.focus({preventScroll: true});
  });
  b.style.paddingLeft = 8 + 14 * e.level + 'px';
  b.classList.toggle('marked', e.threads > 0);
  return b;
}

function threadEntry(e) {
  if (e.j === undefined) return h('p', {textContent: e.title, title: e.title});
  const b = navButton(e.title, h('small', {textContent: e.cells === 1 ? '1 cell' : e.cells + ' cells'}), () => {
    const el = mainCells()[e.i];
    if (narrow()) toggleNav('Threads', false);
    openThread(el.cell.threads[e.j], el);
  });
  b.classList.toggle('open', e.open);
  return b;
}

function markHere(contents) {   // mark the entry for the cursor, or the nearest one above if its cell has none
  const at = here ? mainCells().indexOf(here.el) : -1;
  let current = contents.findIndex(e => e.i === at && e.head === here.head);
  if (current < 0) current = contents.findIndex(e => e.i === at);
  if (current < 0) current = contents.findLastIndex(e => e.i < at);
  $('#toc').querySelectorAll('button').forEach((b, k) => {
    if (k !== current) b.removeAttribute('aria-current');
    else if (!b.hasAttribute('aria-current')) { b.setAttribute('aria-current', 'location'); b.scrollIntoView({block: 'nearest'}); }
  });
}

// ---- from the open thread to what it is about ----
function jumpToThread(always) {
  const {thread, parent} = shown, range = passage(parent, thread), page = $('#page').getBoundingClientRect();
  setHere(parent, range ? headingAbove(parent, range.startContainer) : -1);
  range?.startContainer.parentElement.closest('details')?.setAttribute('open', '');   // the answer to a study question
  const {top, bottom} = (range || parent).getBoundingClientRect();
  highlight('thread-open', [range]);
  if (always || top < page.top || Math.min(bottom, top + 60) > page.bottom)
    $('#page').scrollBy({top: top - page.top - (range ? page.height / 3 : 12)});
}
on('thread-opened', () => jumpToThread(false));

$('#quote').onclick = () => {
  if (!narrow()) return jumpToThread(true);
  const {parent, thread} = shown;
  closeThread();
  (passage(parent, thread)?.startContainer.parentElement || parent).scrollIntoView({block: 'center'});
};
