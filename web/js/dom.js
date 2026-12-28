// Small helpers every other module can use.
export const $ = selector => document.querySelector(selector);
export const main = $('main');
export const narrow = () => innerWidth <= 800;   // one column at a time, as in style.css

export function h(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
}

export function button(label, onclick) {
  // Keeping focus in the editor on mousedown stops the layout shifting under the click.
  return h('button', {textContent: label, onclick, onmousedown: e => e.preventDefault()});
}

export function status(message, isError = false) {
  $('#status').textContent = message;
  $('#status').className = isError ? 'error' : '';
}

// Lets a module say that something happened without knowing who reacts to it:
//   changed        the open notebook, or one with a reply still arriving, has new content
//   rendered       something in the page was drawn again
//   version-kept   the open notebook has a new earlier version
//   thread-opened  the side panel shows another thread
const events = new EventTarget();
export const emit = name => events.dispatchEvent(new Event(name));
export const on = (name, react) => events.addEventListener(name, react);
