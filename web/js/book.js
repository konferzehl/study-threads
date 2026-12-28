// The notebooks opened on this page, and saving them.
import {emit, status} from './dom.js';
import {api} from './api.js';

// The open notebook: {name, cells, sources, timer, saving, deleted, view}.
//   cells: [{type: 'note' | 'prompt', text, reply, threads, summaryOf, task}]
//   threads: [{quote, part, nth, cells}]. quote is the passage the thread is about, or '';
//     part ('text' or 'reply') and nth say which occurrence of it was selected.
//   sources: [{id, name, chars, on}]
// A cell has an AbortController in .abort while its reply is arriving.
export let nb;
const books = new Map();   // by name

const notebookUrl = name => 'notebooks/' + encodeURIComponent(name);
export const historyUrl = name => 'history/' + encodeURIComponent(name);
const contents = ({cells, sources}) => ({cells, sources});
const allCells = book => book.cells.flatMap(c => [c, ...(c.threads || []).flatMap(t => t.cells)]);
export const running = book => allCells(book).some(c => c.abort);

// Make a notebook the open one: a new one if newData is given, or else one from the server.
export async function load(name, newData) {
  // While a reply is still arriving, keep using the same notebook object, or its save would undo newer edits.
  if (!newData && books.has(name) && running(books.get(name))) nb = books.get(name);
  else {
    const {cells, sources = []} = newData || await api(notebookUrl(name));
    nb = {name, cells, sources};
    books.set(name, nb);
  }
}

// Requests about one notebook go out one after the other, so an older save can never overwrite a newer one.
function queue(book, task) {
  const result = (book.saving || Promise.resolve()).then(task);
  book.saving = result.catch(() => {});
  return result;
}

export function changed(book = nb) {
  if (book.deleted) return;
  emit('changed');
  status('Saving…');
  clearTimeout(book.timer);
  book.timer = setTimeout(() => save(book), 300);
}

export function save(book) {
  clearTimeout(book.timer);
  book.timer = null;
  return queue(book, async () => {
    if (book.deleted) return;
    try {
      await api(notebookUrl(book.name), 'PUT', contents(book));
      if (!book.timer) status('Saved');
    } catch (e) { status('Not saved: ' + e.message, true); }
  });
}

export async function finishSaving(book) {
  if (book.timer) save(book);
  await book.saving;
}

// Keep the notebook as it is now, before something in it is overwritten or removed.
export function keepVersion(book = nb) {
  const version = structuredClone(contents(book));
  return queue(book, async () => {
    if (book.deleted) return;
    try {
      await api(historyUrl(book.name), 'PUT', version);
      if (book === nb) emit('version-kept');
    } catch (e) { status('Earlier version not stored: ' + e.message, true); }
  });
}

export function rename(book, name) {
  const old = book.name;
  return queue(book, async () => {
    await api('rename', 'POST', {from: old, to: name});
    book.name = name;
    books.delete(old);
    books.set(name, book);
    for (const b of books.values()) for (const c of b.cells) if (c.summaryOf === old) c.summaryOf = name;
  });
}

export async function remove(book) {
  await finishSaving(book);
  await api(notebookUrl(book.name), 'DELETE');
  book.deleted = true;   // nothing may save it again, such as a reply that is still arriving
  allCells(book).forEach(c => c.abort?.abort());
  books.delete(book.name);
}

addEventListener('beforeunload', e => {
  if (!nb?.timer && ![...books.values()].some(running)) return;
  if (nb.timer) save(nb);
  e.preventDefault();
});
