// Side discussions about a cell or a passage in it, and the panel that shows one.
import {$, h, button, status, emit, on} from './dom.js';
import {changed, keepVersion} from './book.js';
import {restoreSource} from './markdown.js';
import {cellList, cellTitle, insert} from './cells.js';
import {occurrencesBefore} from './passages.js';

export let shown = null;           // {thread, parent: cell element} in the side panel
const threadViews = new WeakMap(); // thread -> its elements, kept so replies go on arriving while it is closed

export const threadTitle = t => t.quote || t.cells.find(c => c.text)?.text || 'New thread';
const isUsed = cell => cell.text || cell.reply;
const lastCell = view => [...view.querySelectorAll('.cell')].at(-1);

export function showThreads(el) {   // the list of threads at the bottom of a cell
  el.threads.replaceChildren(...(el.cell.threads || []).map(t => {
    const n = t.cells.length, title = threadTitle(t);
    return Object.assign(button(`${n} ${n === 1 ? 'cell' : 'cells'} · ${title}`, () => openThread(t, el)),
      {title, className: shown?.thread === t ? 'open' : ''});
  }));
  emit('rendered');
}
on('changed', () => { if (shown) showThreads(shown.parent); });

export function startThread(el, quote = '', place = {}) {
  const thread = {quote, ...place, cells: [{type: 'prompt', text: '', reply: ''}]};
  (el.cell.threads ||= []).push(thread);
  openThread(thread, el);
}

export function openThread(thread, parent) {
  if (shown?.thread !== thread) closeThread();
  shown = {thread, parent};
  if (!threadViews.has(thread)) threadViews.set(thread, h('div', {}, ...cellList(thread.cells, thread)));
  const view = threadViews.get(thread);
  $('#quote').textContent = thread.quote || 'Whole cell: ' + (cellTitle(parent) || 'untitled');
  $('#threadCells').replaceChildren(view);
  $('#thread').hidden = false;
  showThreads(parent);
  const last = lastCell(view);
  if (last) last.cell.text ? last.focus() : last.text.edit();
  emit('thread-opened');
}

export function closeThread() {
  if (!shown) return;
  const {thread, parent} = shown;
  hidePanel();
  if (thread.cells.some(isUsed)) showThreads(parent);
  else dropThread(thread, parent);
}

function hidePanel() {
  shown = null;
  $('#thread').hidden = true;
  $('#threadCells').replaceChildren();
}

function dropThread(thread, parent) {
  const {threads} = parent.cell;
  threads.splice(threads.indexOf(thread), 1);
  if (!threads.length) delete parent.cell.threads;
  showThreads(parent);
  changed();
}

$('#threadQuestions').onclick = () => {
  const {thread} = shown, view = threadViews.get(thread), last = lastCell(view);
  if (thread.cells.some(c => c.abort)) return status('Wait until the AI has finished replying', true);
  const gap = last && !isUsed(last.cell) ? last.previousElementSibling : view.lastElementChild;   // keep an empty prompt at the end
  const el = insert(gap, 'prompt',
    'Write 5 study questions with answers about this thread. That enforce intuitive understanding about the main concepts', {task: 'questions'});
  el.focus();
  el.run();
};
$('#closeThread').onclick = () => { const {parent} = shown; closeThread(); parent.focus(); };
$('#deleteThread').onclick = () => {
  const {thread, parent} = shown;
  if (thread.cells.some(isUsed)) {
    if (!confirm('Delete this thread?')) return;
    keepVersion();
    thread.cells.forEach(c => c.abort?.abort());
    hidePanel();
    dropThread(thread, parent);
  } else closeThread();
  parent.focus();
};

// ---- selecting text in the main notebook offers a thread about exactly that passage ----
let picked, pickTimer;   // picked: {el, quote, place}
const pick = button('Discuss in thread', () => {
  pick.hidden = true;
  getSelection().removeAllRanges();
  startThread(picked.el, picked.quote, picked.place);
});
pick.id = 'pick';
pick.hidden = true;
document.body.append(pick);
document.addEventListener('selectionchange', () => { clearTimeout(pickTimer); pickTimer = setTimeout(offerThread, 200); });
$('#page').addEventListener('scroll', () => pick.hidden = true);

function offerThread() {
  pick.hidden = true;
  const selection = getSelection();
  if (selection.isCollapsed || !selection.rangeCount) return;
  const range = selection.getRangeAt(0).cloneRange();
  const field = elementOf(range.startContainer).closest('main .field');
  if (!field || field.querySelector('textarea')) return;
  fitRange(range, field);
  const quote = quoteOf(range);
  if (!quote) return;
  picked = {el: field.closest('.cell'), quote,
    place: {part: field.closest('.reply') ? 'reply' : 'text', nth: occurrencesBefore(field, quote, range)}};
  const {left, bottom} = range.getBoundingClientRect();
  pick.style.left = Math.min(left, innerWidth - 160) + 'px';
  pick.style.top = Math.min(bottom + 6, innerHeight - 40) + 'px';
  pick.hidden = false;
}

const elementOf = node => node.nodeType === 1 ? node : node.parentElement;

function fitRange(range, field) {   // to whole formulas and diagrams inside the field
  if (!field.contains(range.endContainer)) range.setEnd(field, field.childNodes.length);   // triple click ends just outside
  const first = elementOf(range.startContainer).closest('[data-source]');
  if (first) range.setStartBefore(first);
  const last = elementOf(range.endContainer).closest('[data-source]');
  if (last) range.setEndAfter(last);
}

function quoteOf(range) {   // its text, with formulas and diagrams as their source
  const copy = h('div', {className: 'field'}, range.cloneContents());
  copy.style.cssText = 'position: fixed; left: -9999px; width: 800px';
  restoreSource(copy);
  document.body.append(copy);   // innerText needs layout to put line breaks between blocks
  const quote = copy.innerText.trim();
  copy.remove();
  return quote;
}
