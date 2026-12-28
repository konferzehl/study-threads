// Notes and prompts: drawing, editing, running, adding and deleting them.
// This module and threads.js need each other, because cells have threads and threads have cells.
import {$, h, button, emit} from './dom.js';
import {streamReply} from './api.js';
import {nb, changed, keepVersion} from './book.js';
import {render, firstLine} from './markdown.js';
import {shown, showThreads, startThread, closeThread} from './threads.js';

// ---- the element of a cell: el.cell, el.text and el.reply (fields), el.threads, el.run ----
// list is where the cell is in: nb.cells, or the cells of the given thread.
export const cellList = (list, thread) => [inserter(list, thread), ...list.flatMap(c => [cellEl(c, list, thread), inserter(list, thread)])];
export const nextCell = el => el.nextElementSibling.nextElementSibling;   // skips the inserter in between
export const previousCell = el => el.previousElementSibling.previousElementSibling;
export const headings = el => [...((el.cell.type === 'note' ? el.text : el.reply).querySelectorAll('h1, h2, h3, h4'))];
export const cellTitle = el => (el.text.firstElementChild && !el.text.querySelector('textarea') ? firstLine(el.text.firstElementChild) : '')
  || el.cell.text.trim().split('\n')[0];

function cellEl(cell, list, thread) {
  const el = h('section', {className: 'cell ' + cell.type, tabIndex: -1, cell});
  const isNote = cell.type === 'note';
  el.text = field(cell, 'text', isNote ? 'Write a note (Markdown)' : 'Ask something');
  el.threads = h('div', {className: 'threads'});
  const tools = [button('Edit', () => el.text.edit()), button('Delete', () => deleteCell(el, list))];
  if (!thread) tools.unshift(button('Thread', () => startThread(el)));
  if (isNote) el.append(bar('Note', ...tools), el.text, el.threads);
  else addPromptParts(el, tools, list, thread);
  showThreads(el);
  return el;
}

const bar = (label, ...tools) => h('div', {className: 'bar'}, h('span', {textContent: label}), ...tools);

function addPromptParts(el, tools, list, thread) {
  const {cell} = el, book = nb;
  const runButton = button('Run', () => cell.abort ? cell.abort.abort() : el.run());
  const error = h('p', {className: 'error', hidden: true});
  el.reply = field(cell, 'reply', '');
  const replyTools = [button('Edit', el.reply.edit)];
  if (thread) replyTools.unshift(addToMainButton(cell, thread));
  const replyBar = bar('AI reply', ...replyTools);
  const replyBox = h('div', {className: 'reply'}, replyBar, el.reply);
  const refresh = () => {
    runButton.textContent = cell.abort ? 'Stop' : 'Run';
    replyBar.firstChild.textContent = cell.abort ? 'AI is replying…' : 'AI reply';
    replyBox.hidden = !cell.reply && !cell.abort;
  };
  el.run = async () => {
    if (cell.abort || !cell.text.trim()) return;
    const cells = cellsForAI(book, cell, list, thread), previous = cell.reply;
    if (previous) keepVersion(book);
    const abort = new AbortController();
    // Non-enumerable, so it is never written to the notebook file.
    Object.defineProperty(cell, 'abort', {value: abort, configurable: true});
    error.hidden = true;
    refresh();
    el.reply.show();
    try {
      let text = '';
      const request = {backend: $('#backend').value, model: $('#model').value.trim(), cells,
        summaryOf: cell.summaryOf, task: cell.task, sources: book.sources.filter(s => s.on)};
      for await (const piece of streamReply(request, abort.signal)) {
        cell.reply = text += piece;
        el.reply.show();
      }
      if (!text) throw new Error('The model returned an empty reply.');
    } catch (e) {
      if (e.name !== 'AbortError') {
        cell.reply = previous;   // a failed run never costs you the old reply
        error.textContent = e.message;
        error.hidden = false;
      }
    }
    delete cell.abort;
    el.reply.show();
    refresh();
    changed(book);
  };
  el.append(bar('Prompt', runButton, ...tools), el.text, error, replyBox, el.threads);
  refresh();
}

// What the AI sees: the cells down to this one. In a thread, those down to the cell it belongs to, then the thread's own.
function cellsForAI(book, cell, list, thread) {
  const upTo = (cells, last) => cells.slice(0, cells.indexOf(last) + 1).map(({type, text, reply}) => ({type, text, reply}));
  if (!thread) return upTo(list, cell);
  const parent = book.cells.find(c => c.threads?.includes(thread));
  const text = thread.quote ? 'About this passage:\n' + thread.quote : 'About the whole cell above.';
  return [...upTo(book.cells, parent), {type: 'thread', text}, ...upTo(list, cell)];
}

function addToMainButton(cell, thread) {   // adds a note below the cell this thread belongs to
  const el = button('Add to main', () => {
    if (cell.abort || !cell.reply) return;
    const quote = thread.quote && thread.quote.replace(/^/gm, '> ') + '\n\n';
    insert(shown.parent.nextElementSibling, 'note', quote + cell.reply).scrollIntoView({block: 'nearest'});
    el.textContent = 'Added';
    setTimeout(() => el.textContent = 'Add to main', 1500);
  });
  return el;
}

function deleteCell(el, list) {
  const {cell} = el, threads = cell.threads || [], used = cell.text || cell.reply || threads.length;
  if (used && !confirm(threads.length ? 'Delete this cell and its threads?' : 'Delete this cell?')) return;
  if (used) keepVersion();
  if (shown?.parent === el) closeThread();
  [cell, ...threads.flatMap(t => t.cells)].forEach(c => c.abort?.abort());
  list.splice(list.indexOf(cell), 1);
  const next = nextCell(el) || previousCell(el);
  el.nextElementSibling.remove();
  el.remove();
  next?.focus();
  changed();
}

// ---- a text or reply, shown as rendered Markdown or in an editor ----
function field(cell, key, placeholder) {
  const el = h('div', {className: 'field'}), book = nb;
  const arriving = () => cell.abort && key === 'reply';
  el.show = () => {
    el.classList.toggle('empty', !cell[key]);
    if (cell[key]) render(el, cell[key], !arriving());
    else el.textContent = placeholder;
    el.querySelectorAll('a').forEach(a => { a.target = '_blank'; a.rel = 'noopener'; });
    emit('rendered');
  };
  el.edit = () => {
    if (arriving()) return;
    if (el.querySelector('textarea')) return el.querySelector('textarea').focus();
    if (cell[key]) keepVersion(book);
    const ta = h('textarea', {value: cell[key], rows: 1, placeholder, ariaLabel: key === 'reply' ? 'AI reply' : cell.type});
    const fit = () => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; };
    ta.oninput = () => { cell[key] = ta.value; fit(); changed(book); };
    ta.onblur = () => { if (document.activeElement !== ta) el.show(); };  // stay open on window switch
    el.classList.remove('empty');
    el.replaceChildren(ta);
    fit();
    let width = ta.clientWidth;   // text wraps differently when a column is resized
    new ResizeObserver(() => { if (ta.clientWidth !== width) { width = ta.clientWidth; fit(); } }).observe(ta);
    ta.focus();
  };
  el.ondblclick = e => { if (!e.target.closest('summary')) el.edit(); };
  el.onclick = () => { if (!cell[key]) el.edit(); };
  el.show();
  return el;
}

// ---- adding cells: there is an inserter before, between and after the cells ----
function inserter(list, thread) {
  const el = h('div', {className: 'insert', list, thread});
  el.append(button('+ Note', () => insert(el, 'note')), button('+ Prompt', () => insert(el, 'prompt')));
  return el;
}

export function insert(gap, type, text = '', extra = {}) {   // add a cell right after the given inserter
  const before = gap.previousElementSibling, {list, thread} = gap;
  const cell = type === 'note' ? {type, text} : {type, text, reply: '', ...extra};
  list.splice(before ? list.indexOf(before.cell) + 1 : 0, 0, cell);
  const el = cellEl(cell, list, thread);
  gap.after(el, inserter(list, thread));
  if (!text) el.text.edit();
  changed();
  return el;
}
