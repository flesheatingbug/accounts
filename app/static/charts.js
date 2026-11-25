/* Tiny dependency-free SVG charts: grouped bars and lines, with hover tooltips. */
(function () {
  const NS = 'http://www.w3.org/2000/svg';
  const tip = () => document.getElementById('tooltip');

  function el(name, attrs, parent) {
    const n = document.createElementNS(NS, name);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }
  function niceMax(v) {
    if (v <= 0) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    for (const m of [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
    return 10 * p;
  }
  function niceRange(min, max) {
    if (min >= 0) return [0, niceMax(max)];
    const span = niceMax(max - min);
    const step = span / 4;
    const lo = Math.floor(min / step) * step;
    return [lo, Math.max(lo + span, Math.ceil(max / step) * step)];
  }
  function showTip(e, title, lines) {
    const t = tip();
    t.innerHTML = `<div class="t">${title}</div>` + lines.map(l =>
      `<div class="l"><span>${l.color ? `<i style="background:${l.color}"></i>` : ''}${l.name}</span><b>${l.value}</b></div>`).join('');
    t.style.opacity = 1;
    const r = t.getBoundingClientRect();
    let x = e.clientX + 14, y = e.clientY + 14;
    if (x + r.width > innerWidth - 8) x = e.clientX - r.width - 14;
    if (y + r.height > innerHeight - 8) y = e.clientY - r.height - 14;
    t.style.left = x + 'px'; t.style.top = y + 'px';
  }
  function hideTip() { tip().style.opacity = 0; }
  function cssVar(v) { return v && v.startsWith('--') ? getComputedStyle(document.documentElement).getPropertyValue(v).trim() : v; }

  function frame(container, height, labels, yMin, yMax, fmtAxis, pad) {
    container.innerHTML = '';
    const W = Math.max(container.clientWidth, 280), H = height;
    const P = Object.assign({ l: 58, r: 10, t: 10, b: 26 }, pad || {});
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, height: H, role: 'img' }, container);
    const iw = W - P.l - P.r, ih = H - P.t - P.b;
    const y = v => P.t + ih - (v - yMin) / (yMax - yMin) * ih;
    const g = el('g', { class: 'axis' }, svg);
    for (let i = 0; i <= 4; i++) {
      const v = yMin + (yMax - yMin) * i / 4, yy = y(v);
      el('line', { x1: P.l, x2: W - P.r, y1: yy, y2: yy, class: 'gridline', 'stroke-dasharray': v === 0 ? '' : '2 4' }, g);
      const t = el('text', { x: P.l - 8, y: yy + 4, 'text-anchor': 'end' }, g); t.textContent = fmtAxis(v);
    }
    return { svg, W, H, P, iw, ih, y, g };
  }
  function xLabels(f, labels, step, center) {
    const every = Math.ceil(labels.length / Math.max(1, Math.floor(f.iw / 48)));
    labels.forEach((lab, i) => {
      if (i % every) return;
      const t = el('text', { x: center(i), y: f.H - 6, 'text-anchor': 'middle' }, f.g); t.textContent = lab;
    });
  }

  /* bars({labels, series:[{name, values, color}], fmt, fmtAxis, height, titles}) */
  window.barChart = function (container, o) {
    const all = o.series.flatMap(s => s.values);
    const [lo, hi] = niceRange(Math.min(0, ...all), Math.max(0, ...all));
    const f = frame(container, o.height || 240, o.labels, lo, hi, o.fmtAxis || o.fmt);
    const n = o.labels.length, k = o.series.length;
    const slot = f.iw / n, gap = 2;
    const bw = Math.max(2, Math.min(26, (slot * 0.72 - gap * (k - 1)) / k));
    const groupW = bw * k + gap * (k - 1);
    const cx = i => f.P.l + slot * i + slot / 2;
    xLabels(f, o.labels, slot, cx);
    const zero = f.y(0);
    o.labels.forEach((lab, i) => {
      o.series.forEach((s, j) => {
        const v = s.values[i] || 0; if (!v) return;
        const x = cx(i) - groupW / 2 + j * (bw + gap);
        const top = f.y(Math.max(v, 0)), h = Math.abs(f.y(v) - zero);
        const r = Math.min(4, bw / 2, h);
        // rounded data-end, square at baseline
        const d = v >= 0
          ? `M${x},${zero}V${top + r}Q${x},${top} ${x + r},${top}H${x + bw - r}Q${x + bw},${top} ${x + bw},${top + r}V${zero}Z`
          : `M${x},${zero}V${zero + h - r}Q${x},${zero + h} ${x + r},${zero + h}H${x + bw - r}Q${x + bw},${zero + h} ${x + bw},${zero + h - r}V${zero}Z`;
        el('path', { d, fill: cssVar(s.color) }, f.svg);
      });
      const hit = el('rect', { x: f.P.l + slot * i, y: f.P.t, width: slot, height: f.ih, fill: 'transparent', style: 'cursor:pointer' }, f.svg);
      hit.addEventListener('mousemove', e => showTip(e, (o.titles || o.labels)[i],
        o.series.map(s => ({ name: s.name, value: o.fmt(s.values[i] || 0), color: cssVar(s.color) }))
          .concat(o.extra ? o.extra(i) : [])));
      hit.addEventListener('mouseleave', hideTip);
      if (o.onClick) hit.addEventListener('click', () => o.onClick(i));
    });
  };

  /* lines({labels, series:[{name, values, color, dash}], fmt, fmtAxis, height, area}) */
  window.lineChart = function (container, o) {
    const all = o.series.flatMap(s => s.values.filter(v => v != null));
    if (!all.length) { container.innerHTML = '<div class="empty">No data yet</div>'; return; }
    let mn = Math.min(...all), mx = Math.max(...all);
    if (o.zeroBase !== false && mn > 0) mn = 0;
    const [lo, hi] = mn >= 0 ? [0, niceMax(mx)] : niceRange(mn, mx);
    let range = [lo, hi];
    if (o.tight && mx > mn) {
      const step = niceMax((mx - mn) / 4);
      const a = Math.floor(mn / step) * step;
      range = [a, Math.max(a + 4 * step, Math.ceil(mx / step) * step)];
    }
    const f = frame(container, o.height || 240, o.labels, range[0], range[1], o.fmtAxis || o.fmt);
    const n = o.labels.length;
    const x = i => f.P.l + (n === 1 ? f.iw / 2 : f.iw * i / (n - 1));
    xLabels(f, o.labels, 0, x);
    o.series.forEach(s => {
      const pts = s.values.map((v, i) => v == null ? null : [x(i), f.y(v)]).filter(Boolean);
      if (!pts.length) return;
      const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('');
      if (o.area && !s.dash) {
        const base = f.y(Math.max(range[0], 0));
        el('path', { d: d + `L${pts[pts.length - 1][0]},${base}L${pts[0][0]},${base}Z`, fill: cssVar(s.color), opacity: .12 }, f.svg);
      }
      el('path', { d, fill: 'none', stroke: cssVar(s.color), 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round',
        'stroke-dasharray': s.dash ? '5 5' : '' }, f.svg);
    });
    const cross = el('line', { y1: f.P.t, y2: f.P.t + f.ih, stroke: cssVar('--text-muted'), 'stroke-width': 1, opacity: 0 }, f.svg);
    const dots = o.series.map(s => el('circle', { r: 4.5, fill: cssVar(s.color), stroke: cssVar('--surface-1'), 'stroke-width': 2, opacity: 0 }, f.svg));
    const hit = el('rect', { x: f.P.l, y: f.P.t, width: f.iw, height: f.ih, fill: 'transparent' }, f.svg);
    hit.addEventListener('mousemove', e => {
      const r = f.svg.getBoundingClientRect();
      const px = (e.clientX - r.left) * (f.W / r.width);
      const i = Math.max(0, Math.min(n - 1, Math.round((px - f.P.l) / (n === 1 ? 1 : f.iw / (n - 1)))));
      cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('opacity', .5);
      o.series.forEach((s, j) => {
        const v = s.values[i];
        if (v == null) { dots[j].setAttribute('opacity', 0); return; }
        dots[j].setAttribute('cx', x(i)); dots[j].setAttribute('cy', f.y(v)); dots[j].setAttribute('opacity', 1);
      });
      showTip(e, (o.titles || o.labels)[i], o.series.filter(s => s.values[i] != null)
        .map(s => ({ name: s.name, value: o.fmt(s.values[i]), color: cssVar(s.color) })));
    });
    hit.addEventListener('mouseleave', () => { hideTip(); cross.setAttribute('opacity', 0); dots.forEach(d => d.setAttribute('opacity', 0)); });
  };

  window.chartTip = { show: showTip, hide: hideTip };
})();
