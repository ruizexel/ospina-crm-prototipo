/* Motor mínimo para ejecutar las pantallas .dc.html fuera del lienzo.
   Soporta: {{huecos}}, <sc-for>, <sc-if>, eventos (onClick...), <dc-import>, enlaces entre pantallas. */
(function () {
  'use strict';

  class DCLogic {
    constructor(props) { this.props = props || {}; this.state = null; this.__render = null; }
    setState(patch) {
      const prev = this.state || {};
      let changed = false;
      for (const k in patch) if (prev[k] !== patch[k]) { changed = true; break; }
      if (!changed) return;
      this.state = Object.assign({}, prev, patch);
      if (this.__render) this.__render();
    }
    forceUpdate() { if (this.__render) this.__render(); }
  }
  window.DCLogic = DCLogic;

  const EVENTS = { onclick: 'click', oninput: 'input', onchange: 'change', onsubmit: 'submit', onmouseenter: 'mouseenter', onmouseleave: 'mouseleave', onfocus: 'focus', onblur: 'blur' };
  const HOLE = /\{\{\s*([^}]+?)\s*\}\}/g;
  const WHOLE = /^\{\{\s*([^}]+?)\s*\}\}$/;
  const SVG_NS = 'http://www.w3.org/2000/svg';

  /* ---------- compilar un archivo .dc.html ---------- */
  const cache = {};
  function compile(file) {
    if (cache[file]) return cache[file];
    const src = window.SCREENS[file];
    if (!src) throw new Error('Pantalla no encontrada: ' + file);
    let body = src.slice(src.indexOf('<x-dc>') + 6, src.indexOf('</x-dc>'));
    const helmet = (body.match(/<helmet>([\s\S]*?)<\/helmet>/) || [, ''])[1];
    body = body.replace(/<helmet>[\s\S]*?<\/helmet>/, '');
    // <template> se permite en cualquier lugar (incluso dentro de tablas)
    body = body.replace(/<sc-for\b/g, '<template data-sc="for"').replace(/<\/sc-for>/g, '</template>')
               .replace(/<sc-if\b/g, '<template data-sc="if"').replace(/<\/sc-if>/g, '</template>')
               .replace(/<dc-import\b/g, '<template data-sc="import"').replace(/<\/dc-import>/g, '</template>');
    const tpl = document.createElement('template');
    tpl.innerHTML = body;
    const m = src.match(/<script type="text\/x-dc" data-dc-script data-props='([^']*)'>([\s\S]*?)<\/script>/);
    const Comp = new Function('DCLogic', m[2] + '\nreturn Component;')(DCLogic);
    cache[file] = { tpl: tpl.content, Comp, helmet };
    return cache[file];
  }

  const injected = new Set();
  function injectHelmet(html) {
    if (!html || injected.has(html)) return;
    injected.add(html);
    const t = document.createElement('template'); t.innerHTML = html;
    t.content.querySelectorAll('link').forEach((l) => document.head.appendChild(l.cloneNode(true)));
  }

  /* ---------- resolver huecos ---------- */
  function lookup(path, scope) {
    path = path.trim();
    if (path === 'true') return true;
    if (path === 'false') return false;
    if (/^-?\d+(\.\d+)?$/.test(path)) return Number(path);
    const parts = path.split('.');
    let cur;
    for (let i = scope.length - 1; i >= 0; i--) { if (scope[i] && parts[0] in scope[i]) { cur = scope[i][parts[0]]; break; } }
    for (let j = 1; j < parts.length; j++) { if (cur == null) return undefined; cur = cur[parts[j]]; }
    return cur;
  }
  function interp(str, scope) {
    return str.replace(HOLE, (_, p) => { const v = lookup(p, scope); return v == null || v === false ? '' : String(v); });
  }
  function rawOrInterp(str, scope) {
    const w = str.match(WHOLE);
    return w ? lookup(w[1], scope) : interp(str, scope);
  }
  const camel = (s) => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());

  /* ---------- renderizar plantilla a nodos nuevos ---------- */
  function renderNodes(nodes, scope, out, inSvg) {
    nodes.forEach((n) => renderNode(n, scope, out, inSvg));
  }
  function renderNode(n, scope, out, inSvg) {
    if (n.nodeType === 3) { out.push(document.createTextNode(n.data.indexOf('{{') >= 0 ? interp(n.data, scope) : n.data)); return; }
    if (n.nodeType !== 1) return;
    const tag = n.localName;
    if (tag === 'template') {
      const kind = n.getAttribute('data-sc');
      if (kind === 'for') {
        const list = rawOrInterp(n.getAttribute('list') || '', scope) || [];
        const as = n.getAttribute('as') || 'item';
        (Array.isArray(list) ? list : []).forEach((item, i) => {
          const s = {}; s[as] = item; s.$index = i;
          renderNodes(Array.from(n.content.childNodes), scope.concat([s]), out, inSvg);
        });
      } else if (kind === 'if') {
        if (rawOrInterp(n.getAttribute('value') || '', scope)) renderNodes(Array.from(n.content.childNodes), scope, out, inSvg);
      } else if (kind === 'import') {
        const host = document.createElement('div');
        host.setAttribute('data-dc-host', n.getAttribute('name'));
        host.style.display = 'contents';
        const props = {};
        Array.from(n.attributes).forEach((a) => {
          if (a.name === 'name' || a.name === 'data-sc' || a.name.startsWith('hint-')) return;
          props[camel(a.name)] = rawOrInterp(a.value, scope);
        });
        host.__props = props;
        out.push(host);
      }
      return;
    }
    const svg = inSvg || tag === 'svg';
    const el = svg ? document.createElementNS(SVG_NS, tag) : document.createElement(tag);
    el.__h = {};
    Array.from(n.attributes).forEach((a) => {
      const name = a.name;
      if (name.startsWith('hint-')) return;
      if (EVENTS[name]) { const fn = rawOrInterp(a.value, scope); if (typeof fn === 'function') el.__h[EVENTS[name]] = fn; return; }
      const val = a.value.indexOf('{{') >= 0 ? rawOrInterp(a.value, scope) : a.value;
      if (name === 'defaultvalue') { el.__default = val == null ? '' : String(val); return; }
      if (name === 'value' && (tag === 'input' || tag === 'textarea' || tag === 'select')) { el.__value = val == null ? '' : String(val); return; }
      if (name === 'checked') { el.__checked = !!val && val !== 'false'; return; }
      if (name === 'disabled' || name === 'readonly' || name === 'novalidate' || name === 'open') {
        if (val === true || (typeof val === 'string' && val !== 'false' && val !== '')) el.setAttribute(name, '');
        else if (val === '' && a.value === '') el.setAttribute(name, '');
        return;
      }
      if (val === false || val == null) return;
      el.setAttribute(name, val === true ? '' : String(val));
    });
    const kids = [];
    renderNodes(Array.from(n.childNodes), scope, kids, svg);
    kids.forEach((k) => el.appendChild(k));
    out.push(el);
  }

  /* ---------- eventos ---------- */
  function bind(el) {
    if (!el.__h) return;
    el.__bound = el.__bound || {};
    Object.keys(el.__h).forEach((type) => {
      if (el.__bound[type]) return;
      el.__bound[type] = true;
      el.addEventListener(type, (e) => { const fn = el.__h && el.__h[type]; if (fn) fn(e); });
    });
  }
  function initFresh(el) {
    if (el.nodeType !== 1) return;
    bind(el);
    if (el.__default !== undefined) el.value = el.__default;
    if (el.__value !== undefined) el.value = el.__value;
    if (el.__checked !== undefined) el.checked = el.__checked;
    Array.from(el.children).forEach(initFresh);
  }

  /* ---------- actualizar el DOM existente sin perder foco ---------- */
  function morphChildren(oldP, newNodes) {
    const olds = Array.from(oldP.childNodes);
    const n = Math.max(olds.length, newNodes.length);
    for (let i = 0; i < n; i++) {
      const o = olds[i], nw = newNodes[i];
      if (!o) { oldP.appendChild(nw); initFresh(nw); continue; }
      if (!nw) { oldP.removeChild(o); continue; }
      if (o.nodeType !== nw.nodeType || o.nodeName !== nw.nodeName || (o.nodeType === 1 && o.getAttribute('data-dc-host') !== nw.getAttribute('data-dc-host'))) {
        oldP.replaceChild(nw, o); initFresh(nw); if (o.__inst) o.__inst.__render = null; continue;
      }
      if (o.nodeType === 3) { if (o.data !== nw.data) o.data = nw.data; continue; }
      morphEl(o, nw);
    }
  }
  function morphEl(o, nw) {
    Array.from(o.attributes).forEach((a) => { if (a.name !== 'open' && !nw.hasAttribute(a.name)) o.removeAttribute(a.name); });
    Array.from(nw.attributes).forEach((a) => { if (a.name === 'open' && o.localName === 'details') return; if (o.getAttribute(a.name) !== a.value) o.setAttribute(a.name, a.value); });
    o.__h = nw.__h; bind(o);
    if (nw.__value !== undefined && o.value !== nw.__value) o.value = nw.__value;
    if (nw.__checked !== undefined) o.checked = nw.__checked;
    if (o.hasAttribute('data-dc-host')) { o.__props = nw.__props; return; }
    morphChildren(o, Array.from(nw.childNodes));
  }

  /* ---------- montar componentes ---------- */
  function mount(host, file, props) {
    const def = compile(file);
    injectHelmet(def.helmet);
    const inst = new def.Comp(props || {});
    host.__inst = inst;
    inst.__render = () => paint(host, inst, def);
    paint(host, inst, def);
    return inst;
  }
  function paint(host, inst, def) {
    let vals;
    try { vals = inst.renderVals() || {}; } catch (e) { console.error('[DC] renderVals', e); host.textContent = 'Error: ' + e.message; return; }
    const out = [];
    renderNodes(Array.from(def.tpl.childNodes), [vals], out, false);
    morphChildren(host, out);
    // hijos <dc-import>
    host.querySelectorAll('[data-dc-host]').forEach((h) => {
      const owner = h.parentElement ? h.parentElement.closest('[data-dc-host]') : null;
      if (owner && owner !== host) return; // pertenece a un componente hijo
      const file = h.getAttribute('data-dc-host') + '.dc.html';
      if (!h.__inst) mount(h, file, h.__props);
      else { h.__inst.props = h.__props || {}; h.__inst.__render(); }
    });
  }

  /* ---------- enrutador ---------- */
  const App = {
    root: null, current: null,
    go(file) {
      if (!window.SCREENS[file]) { console.warn('[DC] sin pantalla', file); return; }
      App.current = file;
      App.root.innerHTML = '';
      App.root.__inst = null;
      mount(App.root, file, {});
      window.scrollTo(0, 0);
      const tag = '#' + file.replace(/\.dc\.html$/, '');
      if (location.hash !== tag) history.replaceState(null, '', tag);
      document.dispatchEvent(new CustomEvent('dc:navigate', { detail: file }));
    },
    start(root, first) {
      App.root = root;
      document.addEventListener('click', (e) => {
        const a = e.target.closest && e.target.closest('a[href]');
        if (!a) return;
        const href = a.getAttribute('href');
        if (href === '#' || href === '') { e.preventDefault(); return; }
        const m = href.match(/([A-Za-z0-9_-]+\.dc\.html)$/);
        if (m) { e.preventDefault(); App.go(m[1]); }
      });
      const fromHash = decodeURIComponent((location.hash || '').slice(1)) + '.dc.html';
      App.go(window.SCREENS[fromHash] ? fromHash : first);
      window.addEventListener('hashchange', () => { const f = decodeURIComponent(location.hash.slice(1)) + '.dc.html'; if (window.SCREENS[f] && f !== App.current) App.go(f); });
    }
  };
  window.DCApp = App;
})();
