// Builds elements with text nodes only, so names typed by people are never treated as HTML.
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (['value', 'checked', 'disabled', 'selected'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter(x => x != null && x !== false));
  return el;
}
let timer;
export function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; clearTimeout(timer); timer = setTimeout(() => { t.textContent = ''; }, 4500);
}
export const when = ms => new Date(ms).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
// Runs a save with the button disabled, and says plainly if it failed.
export const busy = (fn, done) => async ev => {
  const b = ev.currentTarget; b.disabled = true;
  try { const r = await fn(); if (r !== false && done) toast(done); } catch (e) {
    console.error(e);
    toast(e.code === 'permission-denied' ? 'Not saved: the pool refused that change. Picks may have locked.' : `Not saved: ${e.message || 'something went wrong'}`);
  } finally { b.disabled = false; }
};
