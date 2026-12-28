// Files the AI gets along with the cells. Only their text is kept.
import {$, h, button} from './dom.js';
import {api} from './api.js';
import {nb, changed, keepVersion} from './book.js';

async function pdfText(file) {
  const pdfjs = await import('/vendor/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.mjs';
  const task = pdfjs.getDocument({data: await file.arrayBuffer()});
  const pdf = await task.promise, pages = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const {items} = await (await pdf.getPage(i)).getTextContent();
    pages.push(items.map(t => t.str + (t.hasEOL ? '\n' : '')).join('').trim());
  }
  await task.destroy();
  if (!pages.some(Boolean)) throw new Error('no text found; it may be a scan');
  return pages.map((p, i) => `[page ${i + 1}]\n${p}`).join('\n\n');
}

async function fileText(file) {
  if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') return pdfText(file);
  let text;
  try { text = new TextDecoder('utf-8', {fatal: true}).decode(await file.arrayBuffer()); } catch {}
  if (text === undefined || text.includes('\0')) throw new Error('only PDFs and plain-text files work');
  if (!text.trim()) throw new Error('the file is empty');
  return text;
}

async function addSources(files) {
  const book = nb, problems = [], note = $('#sourceStatus');
  note.className = '';
  for (const file of files) {
    note.textContent = `Reading ${file.name}…`;
    try {
      const text = await fileText(file);
      const {id} = await api('sources', 'POST', {text});
      if (book.sources.some(s => s.id === id)) continue;
      book.sources.push({id, name: file.name, chars: text.length, on: true});
      changed(book);
      if (book === nb) showSources();
    } catch (e) { problems.push(`${file.name}: ${e.message}`); }
  }
  note.textContent = problems.join(' · ');
  note.className = problems.length ? 'error' : '';
}

export function showSources() {
  $('#sources ul').replaceChildren(...nb.sources.map(s => {
    const box = h('input', {type: 'checkbox', checked: s.on, title: 'Send to the AI',
      ariaLabel: 'Send ' + s.name + ' to the AI', onchange: () => { s.on = box.checked; changed(); }});
    return h('li', {}, box,
      h('a', {href: '/api/sources/' + s.id, target: '_blank', textContent: s.name, title: 'Show the text the AI gets'}),
      h('small', {textContent: `about ${Math.ceil(s.chars / 4).toLocaleString()} tokens`}),
      button('Remove', () => { keepVersion(); nb.sources.splice(nb.sources.indexOf(s), 1); showSources(); changed(); }));
  }));
}

$('#add').onclick = () => $('#files').click();
$('#files').onchange = async e => { await addSources([...e.target.files]); e.target.value = ''; };

const hasFiles = e => e.dataTransfer?.types.includes('Files');
const markDrop = on => document.body.classList.toggle('drop', on);
addEventListener('dragover', e => { if (hasFiles(e)) { e.preventDefault(); markDrop(true); } });
addEventListener('dragleave', e => { if (!e.relatedTarget) markDrop(false); });
addEventListener('drop', e => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  markDrop(false);
  addSources([...e.dataTransfer.files]);
});
