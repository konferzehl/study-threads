// Markdown with LaTeX and Mermaid. Uses the globals marked, DOMPurify, katex and mermaid from vendor/.
import {h, emit} from './dom.js';

// Maths is taken out before Markdown can touch it, and drawn after the HTML is sanitised.
const escapeHtml = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const mathToken = (type, m, display) => ({type, raw: m[0], tex: m[1] ?? m[2], display});
const drawMath = t => `<span class="math"${t.display ? ' data-display="1"' : ''}>${escapeHtml(t.tex.trim())}</span>`;
marked.use({extensions: [{
  name: 'mathBlock', level: 'block', renderer: drawMath,
  start(src) { const m = /\n {0,3}(\$\$|\\\[)/.exec(src); return m ? m.index + m[0].length - m[1].length : undefined; },
  tokenizer(src) {
    const m = /^ {0,3}(?:\$\$([^$]+?)\$\$|\\\[([\s\S]+?)\\\])[ \t]*(?:\n|$)/.exec(src);
    if (m) return mathToken('mathBlock', m, true);
  },
}, {
  name: 'mathInline', level: 'inline', renderer: drawMath,
  start(src) { const i = src.search(/\$|\\[(\[]/); return i < 0 ? undefined : i; },
  tokenizer(src) {
    let m = /^(?:\$\$([^$]+?)\$\$|\\\[([\s\S]+?)\\\])/.exec(src);
    if (m) return mathToken('mathInline', m, true);
    // As in Pandoc: no space just inside the dollars and no digit after them, so prices stay text. No backticks, so code stays code.
    m = /^(?:\$(?!\s)((?:\\.|[^\\$`\n])+)(?<!\s)\$(?!\d)|\\\(([\s\S]+?)\\\))/.exec(src);
    if (m) return mathToken('mathInline', m, false);
  },
}]});

let mermaidReady, diagrams = 0;
const loadMermaid = () => mermaidReady ||= new Promise((resolve, reject) => {
  document.head.append(h('script', {src: '/vendor/mermaid.js', onerror: () => reject(new Error('could not load Mermaid')), onload: () => {
    mermaid.initialize({startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true,
      theme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'default'});
    resolve();
  }}));
});

async function drawDiagram(pre) {
  const source = pre.textContent.trim();
  try {
    await loadMermaid();
    const {svg} = await mermaid.render('diagram' + ++diagrams, source);
    const el = h('div', {className: 'diagram', innerHTML: svg});
    el.dataset.source = '```mermaid\n' + source + '\n```';
    pre.replaceWith(el);
    emit('rendered');
  } catch (e) {   // keep the code visible, so it can be corrected
    pre.after(h('p', {className: 'error', textContent: 'Diagram error: ' + e.message}));
  }
}

// Formulas and diagrams keep what they were written as in data-source. Diagrams are drawn once the text is finished.
export function render(el, text, finished) {
  el.innerHTML = DOMPurify.sanitize(marked.parse(text, {breaks: true}));
  for (const m of el.querySelectorAll('.math')) {
    const tex = m.textContent, display = 'display' in m.dataset, mark = display ? '$$' : '$';
    m.dataset.source = mark + tex + mark;
    if (window.katex) katex.render(tex, m, {displayMode: display, throwOnError: false});
  }
  if (finished) el.querySelectorAll('pre > code.language-mermaid').forEach(c => drawDiagram(c.parentElement));
}

// Put the source of formulas and diagrams back into a copy of rendered text.
export const restoreSource = copy => copy.querySelectorAll('[data-source]').forEach(e => e.replaceChildren(e.dataset.source));

export function firstLine(node) {   // of rendered text
  const copy = node.cloneNode(true);
  restoreSource(copy);
  copy.querySelectorAll('br').forEach(br => br.replaceWith('\n'));
  return copy.textContent.trim().split('\n')[0];
}

// Headings of text that is being edited, and so has no rendered headings.
export const writtenHeadings = text => marked.lexer(text).filter(t => t.type === 'heading' && t.depth <= 4)
  .map(t => ({level: t.depth, title: t.text.replace(/[*_`]/g, '')}));
