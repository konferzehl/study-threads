// Start of the app: opening notebooks, the header and the keyboard.
import {$, main, status, emit, on} from './dom.js';
import {api} from './api.js';
import {nb, load, save, finishSaving, rename, remove, running, historyUrl} from './book.js';
import {showSources} from './sources.js';
import {cellList, insert, nextCell, previousCell} from './cells.js';
import {closeThread} from './threads.js';
import './nav.js';

const showErrors = action => async (...args) => {
  try { await action(...args); } catch (e) { status(e.message, true); }
};

// ---- opening ----
async function open(name, newData) {
  closeThread();
  if (nb) {
    await finishSaving(nb);
    nb.view = [...main.childNodes];   // needed again if a reply is still arriving in it
  }
  await load(name, newData);
  $('#sourceStatus').textContent = '';
  showSources();
  if (newData) await save(nb);
  await showName();
  main.replaceChildren(...(nb.view || cellList(nb.cells)));
  emit('rendered');
  status('');
  await listVersions();
}

async function openLast() {
  const names = await api('notebooks');
  const last = names.includes(localStorage.notebook) ? localStorage.notebook : names[0];
  await open(last || 'My notebook', last ? null : blank());
}

const blank = () => ({cells: [{type: 'prompt', text: '', reply: ''}]});

async function freeName(base) {
  const names = (await api('notebooks')).map(n => n.toLowerCase());
  let name = base;
  for (let i = 2; names.includes(name.toLowerCase()); i++) name = `${base} ${i}`;
  return name;
}

// ---- header: notebooks ----
async function showName() {
  const names = await api('notebooks');
  $('#notebooks').replaceChildren(...names.map(n => new Option(n, n, false, n === nb.name)));
  document.title = localStorage.notebook = nb.name;
}

$('#notebooks').onchange = showErrors(e => open(e.target.value));

$('#new').onclick = showErrors(async () => {
  const name = prompt('Notebook name')?.trim();
  if (!name) return;
  const existing = (await api('notebooks')).find(n => n.toLowerCase() === name.toLowerCase());
  if (!existing && !/^[\p{L}\p{N}_][\p{L}\p{N}_ \-]{0,99}$/u.test(name))
    throw new Error('Use letters, numbers, spaces, - and _ in notebook names');
  await open(existing || name, existing ? null : blank());
});

$('#rename').onclick = showErrors(async () => {
  const book = nb, name = prompt('New name', book.name)?.trim();
  if (!name || name === book.name) return;
  await rename(book, name);
  await showName();
  status('Renamed');
});

$('#delete').onclick = showErrors(async () => {
  const book = nb;
  if (!confirm(`Delete the notebook “${book.name}” and its history?\n\nBoth are moved to the folder notebooks/deleted.`)) return;
  await remove(book);
  await openLast();
  status('Deleted');
});

// ---- header: history ----
async function listVersions() {
  const {name} = nb;
  const versions = await api(historyUrl(name));
  if (name !== nb.name) return;
  const label = v => v.slice(0, 10) + ' ' + v.slice(11, 19).replaceAll('-', ':');
  $('#history').replaceChildren(new Option(`History (${versions.length})`, ''), ...versions.map(v => new Option(label(v), v)));
  $('#history').disabled = !versions.length;
}
on('version-kept', showErrors(listVersions));

// Opening an earlier version makes a new notebook from it, so nothing is overwritten.
$('#history').onchange = showErrors(async e => {
  const version = e.target.value;
  e.target.value = '';
  const data = await api(`${historyUrl(nb.name)}/${encodeURIComponent(version)}`);
  await open(await freeName(`${nb.name.slice(0, 70)} ${version.slice(0, 19)}`), data);
});

// ---- header: summary and study questions ----
// Each is a new notebook with one prompt. Running that prompt sends the whole notebook named in summaryOf.
// task: 'questions' asks for study questions instead of a normal reply or a summary.
const makeFrom = (kind, request, extra) => showErrors(async () => {
  const {name: summaryOf, sources} = nb;
  if (running(nb)) throw new Error('Wait until the AI has finished replying');
  if (!nb.cells.some(c => c.text.trim())) throw new Error('There is nothing to work from yet');
  await open(await freeName(`${summaryOf.slice(0, 80)} - ${kind}`),
    {cells: [{type: 'prompt', text: request(summaryOf), reply: '', summaryOf, ...extra}], sources: structuredClone(sources)});
  main.querySelector('.cell').run();
});
$('#summarize').onclick = makeFrom('summary', name => `Write a learning summary of the notebook “${name}” in at most 1,500 words.`);
$('#questions').onclick = makeFrom('questions', name => `Write 10 study questions with answers about the notebook “${name}”.`, {task: 'questions'});

// ---- header: AI ----
// The model name is remembered separately for each CLI.
async function showModel() {
  const backend = $('#backend').value;
  $('#model').value = localStorage['model-' + backend] || '';
  $('#models').replaceChildren();
  const names = await api('models/' + backend).catch(() => []);   // only suggestions
  if (backend === $('#backend').value) $('#models').replaceChildren(...names.map(n => new Option(n, n)));
}
$('#backend').value = localStorage.backend || 'claude';
$('#backend').onchange = e => { localStorage.backend = e.target.value; showModel(); };
$('#model').oninput = e => localStorage['model-' + $('#backend').value] = e.target.value.trim();

// ---- keyboard ----
document.addEventListener('keydown', e => {
  const el = e.target.closest?.('.cell');
  if (!el || e.isComposing) return;
  const editing = e.target.tagName === 'TEXTAREA';
  if (e.key === 'Enter' && (e.shiftKey || e.metaKey || e.ctrlKey)) {
    const inReply = editing && e.target.closest('.reply'), next = nextCell(el);
    el.focus();
    if (!inReply) el.run?.();
    if (e.shiftKey) next ? next.focus() : insert(el.nextElementSibling, 'prompt');
  } else if (editing) {
    if (e.key !== 'Escape') return;
    el.focus();
  } else if (e.target !== el || e.metaKey || e.ctrlKey || e.altKey) return;
  else if (e.key === 'Enter') el.text.edit();
  else if (e.key === 'ArrowDown') nextCell(el)?.focus();
  else if (e.key === 'ArrowUp') previousCell(el)?.focus();
  else if (e.key === 'a') insert(el.previousElementSibling, 'prompt');
  else if (e.key === 'b') insert(el.nextElementSibling, 'prompt');
  else if (e.key === 'A') insert(el.previousElementSibling, 'note');
  else if (e.key === 'B') insert(el.nextElementSibling, 'note');
  else return;
  e.preventDefault();
});

showModel();
showErrors(openLast)();
