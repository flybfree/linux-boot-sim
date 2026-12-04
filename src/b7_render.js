/* ==========================================================================
   boot/lab — rendering. Everything on screen is derived from S.B, so a
   profile change or a scrub re-derives the whole picture from the model.
   ========================================================================== */

const S = {
  key: 'uefi', B: null, t: 0, playing: false, speed: 1, zoom: 0, viewEnd: 1, axisFull: 1,
  sel: null, selKey: null, view: 'timeline', logs: [], shown: -1, filtKey: null,
  chainDev: null,
  filt: { fw: 1, grub: 1, kern: 1, init: 1, sys: 1, usr: 1 },
  scen: null, step: -1,
};
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const fmt = n => n >= 1000 ? (n / 1000).toFixed(3) + 's' : Math.round(n) + 'ms';
const esc = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const hex = n => '0x' + n.toString(16).toUpperCase().padStart(8, '0');

/* --------------------------------------------------------------------------
   Build: called once per profile change.
   -------------------------------------------------------------------------- */
function rebuild(keepSel) {
  S.B = buildBoot(S.key);
  S.t = 0; S.shown = -1; S.chainDev = null;
  if (!keepSel) { S.sel = null; S.selKey = null; }
  // flatten the log stream: absolute time, source, text, class, owning event
  S.logs = [];
  for (const e of S.B.events)
    for (const L of e.log)
      S.logs.push({ at: e.t0 + L[0], src: L[1], text: L[2], cls: L[3], ev: e.id });
  S.logs.sort((a, b) => a.at - b.at || (a.ev < b.ev ? -1 : 1));
  // default axis: the boot proper, unless nothing is stalling
  S.zoom = 0; applyZoom();
  $$('#zoom button').forEach(x => x.classList.toggle('on', x.dataset.z === '0'));
  buildPhaseChips(); buildScrub(); buildTimeline(); buildChainView(); buildMemory(); buildUnits(); buildProcs();
  paint(); renderInspector();
}

/* The scrubber doubles as a map of the whole boot: one band per phase, plus
   a marker for every stalled job so the 90-second hang is findable at a glance. */
function buildScrub() {
  const s = $('#scrub'); s.innerHTML = '';
  const total = S.B.total;
  for (const p of PHASES) {
    if (S.B.phaseStart[p.id] === undefined) continue;
    const d = document.createElement('div'); d.className = 'band';
    d.style.left = (S.B.phaseStart[p.id] / total * 100) + '%';
    d.style.width = ((S.B.phaseEnd[p.id] - S.B.phaseStart[p.id]) / total * 100) + '%';
    d.style.background = p.c; d.title = p.n;
    s.appendChild(d);
  }
  for (const e of S.B.events.filter(e => e.dur > 10000)) {
    const d = document.createElement('div'); d.className = 'band';
    d.style.left = (e.t0 / total * 100) + '%';
    d.style.width = Math.max(0.6, e.dur / total * 100) + '%';
    d.style.background = 'var(--err)'; d.style.opacity = '.45'; d.title = e.name;
    s.appendChild(d);
  }
  const f = document.createElement('div'); f.className = 'fill'; s.appendChild(f);
}

/* --------------------------------------------------------------------------
   Phase chips
   -------------------------------------------------------------------------- */
function buildPhaseChips() {
  const box = $('#phasechips'); box.innerHTML = '';
  for (const p of PHASES) {
    if (S.B.phaseStart[p.id] === undefined) continue;
    const b = document.createElement('button');
    b.className = 'pchip'; b.dataset.phase = p.id; b.textContent = p.n;
    b.title = p.sub + ' — ' + fmt(S.B.phaseEnd[p.id] - S.B.phaseStart[p.id]);
    b.onclick = () => { seek(S.B.phaseStart[p.id]); select({ kind: 'phase', id: p.id }); };
    box.appendChild(b);
  }
}

/* --------------------------------------------------------------------------
   Time axis. A stalled job (the 90 s device timeout) would otherwise squash
   the entire boot into the first few percent of a linear axis, so the default
   window is the *boot proper* and the full span is one click away.
   -------------------------------------------------------------------------- */
function bootEnd() {
  const stalls = S.B.events.filter(e => e.dur > 10000);
  if (!stalls.length) return S.B.total;
  const stallStart = Math.min(...stalls.map(e => e.t0));
  return Math.max(1000, Math.min(S.B.total, stallStart + 1500));
}
function setZoom(z) {
  S.zoom = z;
  applyZoom();
  buildTimeline(); buildUnits(); paint();
}
/* Two different spans, deliberately:
     viewEnd  — the time visible in the viewport (the ruler's range)
     axisFull — the time the scrollable canvas covers (>= viewEnd)
   Everything is positioned as a percentage of axisFull, so zooming in makes
   the canvas wider without moving anything, and the "boot" preset can clip
   the 90 s stall instead of squashing six seconds into it. */
function applyZoom() {
  if (S.zoom === 0) { S.viewEnd = bootEnd(); S.axisFull = S.viewEnd; }
  else { S.viewEnd = S.zoom === 1 ? S.B.total : S.B.total / S.zoom; S.axisFull = S.B.total; }
}
/* The ruler and the phase band must scroll sideways in lockstep with the
   bars, so all three get the same width and live in one scroll container. */
function setAxisWidth(pct) {
  for (const s of ['#tlinner', '#ruler', '#phases']) $(s).style.width = pct + '%';
}

/* --------------------------------------------------------------------------
   Timeline
   -------------------------------------------------------------------------- */
function buildTimeline() {
  const inner = $('#tlinner'); inner.innerHTML = '';
  const VE = S.viewEnd, AF = Math.max(S.axisFull, VE);
  const PCT = ms => ms / AF * 100;                       // time → % of the canvas
  setAxisWidth(Math.max(100, AF / VE * 100));

  for (const p of PHASES) {
    const lanes = LANES.filter(l => l.p === p.id && S.B.events.some(e => e.lane === l.id));
    if (!lanes.length) continue;
    const hd = document.createElement('div');
    hd.className = 'tlrow';
    hd.innerHTML = '<div class="tlname ph" style="color:' + p.c + '">' + p.n + '</div>' +
                   '<div class="tllane" style="background:' + p.c + '14"></div>';
    inner.appendChild(hd);

    for (const l of lanes) {
      const row = document.createElement('div');
      row.className = 'tlrow';
      const nm = document.createElement('div');
      nm.className = 'tlname'; nm.textContent = l.n; nm.title = l.n;
      const lane = document.createElement('div');
      lane.className = 'tllane';
      const g = document.createElement('div'); g.className = 'grid';
      g.style.setProperty('--gridpx', VE / AF * 10 + '%');   // ten gridlines per viewport
      lane.appendChild(g);
      for (const e of S.B.events.filter(e => e.lane === l.id).sort((a, b) => a.t0 - b.t0)) {
        if (e.t0 >= AF) continue;                            // beyond the canvas
        const bar = document.createElement('div');
        bar.className = 'bar'; bar.dataset.id = e.id;
        bar.style.left = PCT(e.t0) + '%';
        // a 10 ms DXE driver is 2 px on a 6 s axis — keep every bar clickable
        bar.style.width = 'max(11px,' + PCT(Math.min(e.t0 + e.dur, AF) - e.t0) + '%)';
        const ph = PHASES.find(x => x.id === e.phase);
        bar.style.setProperty('--c', ph ? ph.c : '#4cc2ff');
        if (e.crit) bar.classList.add('crit');
        if (e.t0 + e.dur > AF) bar.classList.add('clip');    // continues past the edge
        if (/panic|times out|Emergency|not found|No initramfs/.test(e.name)) bar.classList.add('fail');
        bar.textContent = e.name; bar.title = e.name + ' — ' + fmt(e.dur);
        bar.onclick = ev => { ev.stopPropagation(); select({ kind: 'event', id: e.id }); };
        lane.appendChild(bar);
      }
      row.appendChild(nm); row.appendChild(lane);
      inner.appendChild(row);
    }
  }
  const ph = document.createElement('div');
  ph.id = 'playhead'; ph.style.left = '0%';
  inner.appendChild(ph);

  // ruler ticks: spaced for the viewport, drawn across the whole canvas
  const track = $('#ruler .track'); track.innerHTML = '';
  const step = niceStep(VE / 9);
  for (let ms = 0; ms <= AF; ms += step) {
    const d = document.createElement('div');
    d.className = 't'; d.style.left = PCT(ms) + '%';
    d.textContent = ms >= 1000 ? (ms / 1000).toFixed(ms % 1000 ? 1 : 0) + 's' : ms + 'ms';
    track.appendChild(d);
  }
  // phase bands
  const pt = $('#phases .track'); pt.innerHTML = '';
  for (const p of PHASES) {
    if (S.B.phaseStart[p.id] === undefined) continue;
    const a = S.B.phaseStart[p.id], b = S.B.phaseEnd[p.id];
    if (a >= AF) continue;
    const d = document.createElement('div');
    d.className = 'pb'; d.style.left = PCT(a) + '%';
    d.style.width = 'max(34px,' + PCT(Math.min(b, AF) - a) + '%)';
    d.style.background = p.c; d.textContent = p.n; d.title = p.sub;
    pt.appendChild(d);
  }

  // If the window is hiding something big, say so — a clipped 90 s timeout is
  // the single most confusing thing this view can do.
  const hint = $('#axishint');
  if (hint) {
    const hidden = S.B.total - AF;
    if (hidden > 1000) {
      hint.style.display = '';
      hint.innerHTML = fmt(hidden) + ' of stalled job is off this window — <u>show all</u>';
      hint.title = 'The timeline is zoomed to the boot proper. Click to see the whole span.';
      hint.onclick = () => {
        $$('#zoom button').forEach(x => x.classList.toggle('on', x.dataset.z === '1'));
        setZoom(1);
      };
    } else hint.style.display = 'none';
  }
}
function niceStep(x) {
  const p = Math.pow(10, Math.floor(Math.log10(Math.max(1, x))));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= x) return m * p;
  return 10 * p;
}

/* --------------------------------------------------------------------------
   Load chain — the provenance view: what came from where, who carried it,
   and what checked it on the way in. A projection of S.B.loads.
   -------------------------------------------------------------------------- */
const UNVERIFIED = /^(nothing|—|already)/i;

function buildChainView() {
  const wrap = $('#chainwrap'), rail = $('#devrail');
  if (!wrap) return;
  wrap.innerHTML = ''; rail.innerHTML = '';
  const rows = S.B.loads;

  const head = document.createElement('span');
  head.className = 'dhead'; head.textContent = 'media';
  rail.appendChild(head);
  if (!rows.length) {
    wrap.innerHTML = '<div class="empty">Nothing was loaded: this machine panicked before any artifact moved.</div>';
    return;
  }

  /* The media rail is derived from the rows, so a BIOS profile never offers
     an ESP to filter by and a LUKS profile always offers the container. */
  for (const d of [...new Set(rows.map(r => r.dev))]) {
    const D = DEVICES[d], mine = rows.filter(r => r.dev === d);
    const bytes = mine.reduce((s, r) => s + (r.size || 0), 0);
    const c = document.createElement('button');
    c.className = 'dcard' + (S.chainDev === d ? ' on' : ''); c.dataset.dev = d;
    c.innerHTML = '<i style="background:' + D.c + '"></i><b>' + esc(D.n) + '</b>' +
      '<em>' + mine.length + (bytes ? ' · ' + human(bytes) : '') + '</em>';
    c.title = D.sub;
    c.onclick = () => { S.chainDev = S.chainDev === d ? null : d; buildChainView(); paint(); };
    rail.appendChild(c);
  }
  const bytes = rows.reduce((s, r) => s + (r.size || 0), 0);
  const checked = rows.filter(r => !UNVERIFIED.test(r.verify || 'nothing')).length;
  const sum = document.createElement('span');
  sum.className = 'dsum';
  sum.innerHTML = '<b>' + rows.length + '</b> artifacts from <b>' +
    new Set(rows.map(r => r.dev)).size + '</b> media · <b>' + human(bytes) +
    '</b> read · <b style="color:' + (checked ? 'var(--ok)' : 'var(--err)') + '">' +
    checked + '</b> verified';
  rail.appendChild(sum);

  const cols = document.createElement('div');
  cols.className = 'chead';
  cols.innerHTML = '<span>t</span><span>comes from</span><span>artifact</span>' +
    '<span>lands at</span><span>loaded by · verified</span>';
  wrap.appendChild(cols);

  let lastPhase = null;
  for (const r of rows) {
    const ph = PHASES.find(x => x.id === r.phase);
    if (ph && r.phase !== lastPhase) {
      lastPhase = r.phase;
      const d = document.createElement('div');
      d.className = 'cphase'; d.style.setProperty('--c', ph.c);
      d.innerHTML = '<b>' + ph.n + '</b><span>' + esc(ph.sub) + '</span>';
      wrap.appendChild(d);
    }
    const D = DEVICES[r.dev] || { n: r.dev, c: 'var(--dim)' };
    const row = document.createElement('div');
    row.className = 'crow' + (S.chainDev && r.dev !== S.chainDev ? ' mute' : '');
    row.dataset.id = r.id;
    row.innerHTML =
      '<span class="ct">' + (r.t0 / 1000).toFixed(3) + '</span>' +
      '<span class="csrc"><b><i style="background:' + D.c + '"></i>' + esc(D.n) + '</b>' +
        '<em>' + esc(r.loc) + '</em></span>' +
      '<span class="cart"><b>' + esc(r.art) + '</b><em>' + esc(r.fmt) +
        (r.size ? ' · ' + human(r.size) : '') + '</em></span>' +
      '<span class="cdst"><b>' + esc(r.dst) + '</b></span>' +
      '<span class="cby"><b>' + esc(r.by) + '</b><em class="' +
        (UNVERIFIED.test(r.verify || 'nothing') ? 'vno' : 'vyes') + '">' + esc(r.verify) + '</em></span>';
    row.onclick = () => { select({ kind: 'load', id: r.id }); seek(r.t0); };
    wrap.appendChild(row);
  }
}

/* --------------------------------------------------------------------------
   Memory map — ordered by address; the vertical axis is deliberately not to
   scale (a linear 4 GiB axis would make the first megabyte invisible).
   -------------------------------------------------------------------------- */
function buildMemory() {
  const col = $('#memcol'); col.innerHTML = '';
  const regs = [...S.B.mem].sort((a, b) => a.from - b.from || a.to - b.to);
  for (const r of regs) {
    const d = document.createElement('div');
    d.className = 'mreg ' + r.cls; d.dataset.key = r.from + '-' + r.label;
    const size = r.to - r.from + 1;
    d.style.height = Math.min(46, 17 + Math.log2(Math.max(2, size / 4096)) * 1.6) + 'px';
    d.innerHTML = '<b>' + esc(r.label) + '</b> &nbsp;<span style="opacity:.7">' +
      hex(r.from) + '–' + hex(r.to) + ' (' + human(size) + ')</span>';
    d.title = r.note;
    d.onclick = () => select({ kind: 'mem', id: r.from + '-' + r.label });
    col.appendChild(d);
  }
  const L = $('#memlegend');
  L.innerHTML =
    '<h4>Reading the map</h4><div style="line-height:1.6">Ordered by address, <b>not</b> to scale — a linear 4 GiB axis would make the first megabyte, where all the interesting boot-time structures live, about two pixels tall.</div>' +
    '<h4>Colours</h4>' +
    [['g', 'usable RAM'], ['x', 'reserved / firmware-owned'], ['f', 'firmware (UEFI or BIOS)'],
     ['b', 'bootloader'], ['k', 'kernel image'], ['i', 'initramfs'], ['r', 'persistent (runtime services)']]
      .map(([c, n]) => '<div class="k"><i class="mreg ' + c + '" style="min-height:10px;padding:0"></i>' + n + '</div>').join('') +
    '<h4>The first megabyte</h4><div style="line-height:1.6">Frozen since 1981. The IVT, the EBDA, the VGA window and the BIOS ROM all live here, which is why the kernel can never use it — even on a 64 GiB machine.</div>' +
    '<div id="memnote"></div>';
}
function human(b) {
  if (b >= 0x40000000) return (b / 0x40000000).toFixed(1) + ' GiB';
  if (b >= 0x100000) return (b / 0x100000).toFixed(1) + ' MiB';
  if (b >= 0x400) return Math.round(b / 0x400) + ' KiB';
  return b + ' B';
}

/* --------------------------------------------------------------------------
   Units — a mini-Gantt plus a layered DAG.
   -------------------------------------------------------------------------- */
function critChain() {
  const byId = {}; for (const u of S.B.units) if (!u.dup) byId[u.id] = u;
  const target = S.B.profile.fail === 'emergency' ? 'emergency.target' : 'graphical.target';
  let cur = byId[target]; const chain = [];
  const seen = new Set();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id); chain.push(cur.id);
    const deps = cur.deps.map(d => byId[d]).filter(Boolean);
    if (!deps.length) break;
    cur = deps.reduce((a, b) => (b.t + b.dur > a.t + a.dur ? b : a));
  }
  return chain;
}
function buildUnits() {
  const wrap = $('#unitwrap'); wrap.innerHTML = '';
  if (!S.B.units.length) {
    wrap.innerHTML = '<div class="empty">systemd never started — the kernel panicked before PID 1 could load a single unit file.</div>';
    $('#unitgraph').innerHTML = ''; return;
  }
  const crit = new Set(critChain());
  // Units live in the last 1.5 s of a 6 s boot. Sharing the boot-wide axis
  // would bunch every bar into the last tenth of the width, so the unit
  // Gantt gets its own axis spanning PID 1 to the target.
  const list = [...S.B.units].filter(u => !u.dup).sort((a, b) => a.t - b.t || a.id.localeCompare(b.id));
  const u0 = Math.min(...list.map(u => u.t));
  const u1 = Math.max(...list.map(u => u.t + u.dur), u0 + 1);
  const span = u1 - u0;
  const head = document.createElement('div');
  head.className = 'uhead';
  head.innerHTML = '<span class="un">unit</span><span class="ukind">kind</span>' +
    '<span class="uax">' + (u0 / 1000).toFixed(3) + ' s &nbsp;&rarr;&nbsp; ' + (u1 / 1000).toFixed(3) + ' s' +
    ' &nbsp;·&nbsp; ' + fmt(span) + ' of userspace, after PID 1</span><span class="ud">time</span>';
  wrap.appendChild(head);
  for (const u of list) {
    const r = document.createElement('div');
    r.className = 'urow' + (u.failed ? ' failed' : '') + (crit.has(u.id) ? ' row-crit' : '');
    r.dataset.id = u.id;
    r.innerHTML =
      '<span class="un">' + esc(u.id) + '</span>' +
      '<span class="ukind">' + u.kind + '</span>' +
      '<span class="ub"><i style="left:' + ((u.t - u0) / span * 100) + '%;width:' +
        Math.max(0.4, u.dur / span * 100) + '%;' + (u.failed ? 'background:var(--err)' : '') + '"></i></span>' +
      '<span class="ud">' + fmt(u.dur) + '</span>';
    r.onclick = () => select({ kind: 'unit', id: u.id });
    wrap.appendChild(r);
  }
  drawUnitDAG(crit);
}
function drawUnitDAG(crit) {
  const units = [...S.B.units].filter(u => !u.dup);
  const byId = {}; for (const u of units) byId[u.id] = u;
  // layer by longest dependency path
  const depth = {};
  const dep = u => (u.deps || []).map(d => byId[d]).filter(Boolean);
  const depthOf = (u, guard) => {
    if (depth[u.id] !== undefined) return depth[u.id];
    if (guard.has(u.id)) return 0;
    guard.add(u.id);
    const ds = dep(u);
    return depth[u.id] = ds.length ? 1 + Math.max(...ds.map(d => depthOf(d, guard))) : 0;
  };
  for (const u of units) depthOf(u, new Set());
  const cols = {};
  for (const u of units) (cols[depth[u.id]] = cols[depth[u.id]] || []).push(u);
  const W = 168, H = 30, GX = 34, GY = 12;
  let rows = 0; for (const k in cols) rows = Math.max(rows, cols[k].length);
  const svgW = (Math.max(...Object.keys(cols).map(Number)) + 1) * (W + GX);
  const svgH = rows * (H + GY) + 14;
  const pos = {};
  for (const k in cols) cols[k].sort((a, b) => a.t - b.t)
    .forEach((u, i) => pos[u.id] = { x: k * (W + GX), y: 14 + i * (H + GY) });

  let s = '<svg viewBox="0 0 ' + svgW + ' ' + svgH + '" style="min-width:' + Math.min(svgW, 1500) + 'px">';
  for (const u of units) for (const d of u.deps) {
    if (!pos[d] || !pos[u.id]) continue;
    const a = pos[d], b = pos[u.id];
    const isCrit = crit.has(d) && crit.has(u.id);
    s += '<path class="edge' + (isCrit ? ' crit' : '') + (u.failed || byId[d].failed ? ' fail' : '') +
         '" d="M' + (a.x + W) + ' ' + (a.y + H / 2) + ' C' + (a.x + W + GX / 2) + ' ' + (a.y + H / 2) +
         ',' + (b.x - GX / 2) + ' ' + (b.y + H / 2) + ',' + b.x + ' ' + (b.y + H / 2) + '"/>';
  }
  for (const u of units) {
    const p = pos[u.id];
    s += '<g data-unit="' + esc(u.id) + '" style="cursor:pointer">' +
         '<rect x="' + p.x + '" y="' + p.y + '" width="' + W + '" height="' + H + '"' +
           (u.failed ? ' class="failed"' : '') + '/>' +
         '<text x="' + (p.x + 7) + '" y="' + (p.y + 13) + '"' + (u.failed ? ' fill="#ff6b6b"' : '') + '>' +
           esc(u.id.length > 26 ? u.id.slice(0, 25) + '…' : u.id) + '</text>' +
         '<text class="dim" x="' + (p.x + 7) + '" y="' + (p.y + 25) + '">' + u.kind + ' · ' + fmt(u.dur) + '</text></g>';
  }
  s += '</svg>';
  const box = $('#unitgraph'); box.innerHTML = s;
  box.querySelectorAll('[data-unit]').forEach(g =>
    g.onclick = () => select({ kind: 'unit', id: g.dataset.unit }));
}

/* --------------------------------------------------------------------------
   Processes
   -------------------------------------------------------------------------- */
function buildProcs() {
  const wrap = $('#procwrap'); wrap.innerHTML = '';
  const kids = {};
  for (const p of S.B.procs) (kids[p.ppid] = kids[p.ppid] || []).push(p);
  for (const k in kids) kids[k].sort((a, b) => a.pid - b.pid);
  const out = [];
  (function walk(pid, prefix, depth) {
    for (const p of kids[pid] || []) {
      const last = (kids[pid] || []).indexOf(p) === (kids[pid] || []).length - 1;
      out.push({ p, tree: prefix + (depth ? (last ? '└─ ' : '├─ ') : '') });
      walk(p.pid, prefix + (depth ? (last ? '   ' : '│  ') : ''), depth + 1);
    }
  })(null, '', 0);
  for (const { p, tree } of out) {
    const d = document.createElement('div');
    d.className = 'prow k-' + p.kind; d.dataset.pid = p.pid;
    d.innerHTML = '<span class="tree">' + tree + '</span><span class="pid">' + p.pid + '</span>' +
      '<span class="nm">' + esc(p.name) + '</span><span class="kind">' + p.kind + '</span>' +
      '<span class="born">+' + (p.born / 1000).toFixed(3) + 's</span>';
    d.onclick = () => select({ kind: 'proc', id: p.pid });
    wrap.appendChild(d);
  }
  if (out.length) {
    const first = Math.min(...S.B.procs.map(p => p.born));
    const hint = document.createElement('div');
    hint.className = 'empty'; hint.id = 'procempty';
    hint.innerHTML = 'No processes exist yet. The first is <code>swapper/0</code>, the <code>init_task</code>, ' +
      'at <b>' + (first / 1000).toFixed(3) + ' s</b> — the moment the kernel reaches <code>start_kernel()</code>. ' +
      'Before that there is only firmware and a bootloader: no scheduler, no memory map, no concept of a process. ' +
      'Press <kbd>Space</kbd> or scrub forward.';
    wrap.appendChild(hint);
  }
}

/* --------------------------------------------------------------------------
   paint() — the only function that runs on every animation frame. It never
   rebuilds DOM; it only flips classes and positions, so scrubbing is cheap.
   -------------------------------------------------------------------------- */
/* --------------------------------------------------------------------------
   The inspector shows whether the selected thing is running *now*, so it has
   to follow the playhead. Re-rendering the whole pane on every frame would be
   wasteful, so we re-render only when the selection's liveness actually flips.
   -------------------------------------------------------------------------- */
function selState() {
  if (!S.sel) return '';
  const t = S.t, k = S.sel.kind, id = S.sel.id;
  const live = (a, b) => t < a ? 0 : t < b ? 1 : 2;
  if (k === 'event') { const e = S.B.events.find(x => x.id === id); return e ? 'e' + live(e.t0, e.t0 + e.dur) : ''; }
  if (k === 'unit') { const u = S.B.units.find(x => x.id === id && !x.dup); return u ? 'u' + live(u.t, u.t + u.dur) : ''; }
  if (k === 'mem') { const r = S.B.mem.find(x => x.from + '-' + x.label === id); return r ? 'm' + (t >= r.since && t < r.until ? 1 : 0) : ''; }
  if (k === 'proc') { const p = S.B.procs.find(x => x.pid == id); return p ? 'p' + (p.born <= t ? 1 : 0) : ''; }
  if (k === 'load') { const r = S.B.loads.find(x => x.id === id); return r ? 'l' + live(r.t0, r.t0 + r.dur) : ''; }
  return 'x';
}

function paint() {
  const B = S.B, t = S.t, total = B.total, VE = S.viewEnd, AF = Math.max(S.axisFull, VE);
  const sk = selState();
  if (sk !== S.selKey) { S.selKey = sk; renderInspector(); }
  $('#clock').innerHTML = (t / 1000).toFixed(3) + '<small> s</small>';
  const ph = $('#playhead');
  if (ph) {
    ph.style.left = (Math.min(t, AF) / AF * 100) + '%';
    ph.classList.toggle('off', t > AF);          // parked at the edge, the clock keeps going
  }
  const fill = $('#scrub .fill'); if (fill) fill.style.width = (t / total * 100) + '%';
  // keep the playhead in view while it moves
  const box = $('#v-timeline'), canvas = $('#tlinner');
  if (box && canvas && S.view === 'timeline') {
    const x = Math.min(t, AF) / AF * canvas.clientWidth;
    if (x > box.scrollLeft + box.clientWidth * 0.82 || x < box.scrollLeft)
      box.scrollLeft = Math.max(0, x - box.clientWidth * 0.4);
  }

  for (const bar of $$('#tlinner .bar')) {
    const e = B.events.find(x => x.id === bar.dataset.id);
    if (!e) continue;
    const done = t >= e.t0 + e.dur, live = t >= e.t0 && t < e.t0 + e.dur;
    bar.classList.toggle('done', done);
    bar.classList.toggle('live', live);
    bar.classList.toggle('sel', !!S.sel && S.sel.kind === 'event' && S.sel.id === e.id);
  }
  for (const d of $$('#memcol .mreg')) {
    const r = B.mem.find(x => x.from + '-' + x.label === d.dataset.key);
    if (!r) continue;
    const alive = t >= r.since && t < r.until;
    d.classList.toggle('gone', !alive);
    d.classList.toggle('new', alive && t - r.since < 260);
    d.classList.toggle('sel', !!S.sel && S.sel.kind === 'mem' && S.sel.id === d.dataset.key);
  }
  for (const r of $$('#unitwrap .urow')) {
    const u = B.units.find(x => x.id === r.dataset.id && !x.dup);
    r.classList.toggle('live', !!u && t >= u.t && t < u.t + u.dur);
    r.classList.toggle('sel', !!S.sel && S.sel.kind === 'unit' && S.sel.id === r.dataset.id);
  }
  for (const g of $$('#unitgraph rect')) {
    const id = g.parentNode.dataset.unit;
    const u = B.units.find(x => x.id === id && !x.dup);
    if (u && !u.failed) g.classList.toggle('live', t >= u.t && t < u.t + u.dur);
  }
  for (const r of $$('#procwrap .prow')) {
    const p = B.procs.find(x => x.pid == r.dataset.pid);
    r.style.display = p && p.born <= t ? '' : 'none';
    r.classList.toggle('sel', !!S.sel && S.sel.kind === 'proc' && S.sel.id == r.dataset.pid);
  }
  const pe = $('#procempty');
  if (pe) pe.style.display = B.procs.some(p => p.born <= t) ? 'none' : '';
  for (const el of $$('#chainwrap .crow')) {
    const r = B.loads.find(x => x.id === el.dataset.id);
    if (!r) continue;
    el.classList.toggle('done', t >= r.t0 + r.dur);
    el.classList.toggle('live', t >= r.t0 && t < r.t0 + r.dur);
    el.classList.toggle('sel', !!S.sel && S.sel.kind === 'load' && S.sel.id === r.id);
  }
  for (const c of $$('#phasechips .pchip')) {
    const id = c.dataset.phase;
    const cur = B.phaseStart[id] !== undefined && t >= B.phaseStart[id] && t <= B.phaseEnd[id];
    c.classList.toggle('cur', cur);
    const p = PHASES.find(x => x.id === id);
    c.style.background = cur ? p.c : ''; c.style.color = cur ? '#0b0f14' : '';
  }
  paintLog();
}

function paintLog() {
  const fk = Object.keys(S.filt).map(k => k + (S.filt[k] ? 1 : 0)).join('');
  const vis = S.logs.filter(L => L.at <= S.t && S.filt[L.src]);
  const want = vis.length;
  if (want === S.shown && fk === S.filtKey && S.shown >= 0) return;
  const box = $('#log');
  // anything that changes the *set* rather than extending it must rebuild:
  // scrubbing backwards, or toggling a source, reorders rather than appends
  if (S.shown < 0 || want < S.shown || fk !== S.filtKey) { box.innerHTML = ''; S.shown = 0; }
  const kStart = S.B.times.kernelEpoch;
  const frag = document.createDocumentFragment();
  for (let i = S.shown; i < want; i++) {
    const L = vis[i];
    const d = document.createElement('span');
    d.className = 'ln';
    const stamp = L.src === 'kern' ? (Math.max(0, L.at - kStart) / 1000).toFixed(6)
                                   : (L.at / 1000).toFixed(6);
    d.innerHTML = '<span class="ts">[' + stamp + ']</span><span class="src ' + L.cls + '">' +
      L.src.padEnd(4) + '</span>' + esc(L.text);
    frag.appendChild(d);
  }
  box.appendChild(frag);
  S.shown = want; S.filtKey = fk;
  box.scrollTop = box.scrollHeight;
}
