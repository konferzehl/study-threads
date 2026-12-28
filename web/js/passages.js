// Finds the passage a thread is about in the rendered text of a cell.
// Spaces are ignored; formulas and diagrams count as their source.
function occurrences(field, quote) {
  const at = [], found = [], wanted = quote.replace(/\s/g, '');   // at: [node, offset] of each character, offset -1 in a source
  let text = '';
  (function walk(node) {
    const source = node.dataset?.source, data = source ?? (node.nodeType === 3 ? node.data : null);
    if (data === null) return node.childNodes.forEach(walk);
    for (let i = 0; i < data.length; i++) if (/\S/.test(data[i])) { text += data[i]; at.push([node, source ? -1 : i]); }
  })(field);
  for (let i = text.indexOf(wanted); wanted && i >= 0; i = text.indexOf(wanted, i + 1)) found.push(i);
  return {at, found, length: wanted.length};
}

// How many times the quote occurs in the field before the range starts.
export function occurrencesBefore(field, quote, range) {
  const {at, found} = occurrences(field, quote);
  const isBefore = ([node, i]) => range.comparePoint(...(i < 0 ? [node.parentNode, [...node.parentNode.childNodes].indexOf(node)] : [node, i])) < 0;
  return found.filter(pos => isBefore(at[pos])).length;
}

export function passage(el, thread) {   // a range; null for a whole cell or if the passage was edited away
  if (!thread.quote) return null;
  for (const field of thread.part ? [el[thread.part]] : [el.reply, el.text]) {
    if (!field || field.querySelector('textarea')) continue;
    const {at, found, length} = occurrences(field, thread.quote);
    if (!found.length) continue;
    const pos = found[Math.min(thread.nth || 0, found.length - 1)], range = document.createRange();
    const [first, i] = at[pos], [last, j] = at[pos + length - 1];
    i < 0 ? range.setStartBefore(first) : range.setStart(first, i);
    j < 0 ? range.setEndAfter(last) : range.setEnd(last, j + 1);
    return range;
  }
  return null;
}
