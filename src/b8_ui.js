/* ==========================================================================
   boot/lab — inspector, transport and interaction.
   ========================================================================== */

function select(sel) {
  S.sel = sel; S.selKey = selState(); renderInspector(); paint();
  // a selected load row may be far down the table (a tour selects one): bring
  // it into view, but only for an explicit selection, never from paint().
  if (sel && sel.kind === 'load') {
    const el = $$('#chainwrap .crow').find(x => x.dataset.id === sel.id);
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
  }
}

function renderInspector() {
  const box = $('#inspbody'), kind = $('#insp-kind');
  if (!S.sel) { box.innerHTML = '<div class="empty">Click any bar, memory region, unit or process to find out what it actually does.</div>'; kind.textContent = ''; return; }
  const B = S.B;

  if (S.sel.kind === 'event') {
    const e = B.events.find(x => x.id === S.sel.id);
    if (!e) return;
    const p = PHASES.find(x => x.id === e.phase);
    kind.innerHTML = '<span style="color:' + p.c + '">' + p.n + '</span>';
    const live = S.t >= e.t0 && S.t < e.t0 + e.dur;
    box.innerHTML =
      '<h3>' + esc(e.name) + '</h3>' +
      '<div class="sub">' + esc((LANES.find(l => l.id === e.lane) || {}).n || e.lane) + ' lane · ' + p.n + '</div>' +
      '<div class="kv"><span>t0 <b>' + (e.t0 / 1000).toFixed(3) + 's</b></span>' +
        '<span>dur <b>' + fmt(e.dur) + '</b></span>' +
        '<span>ends <b>' + ((e.t0 + e.dur) / 1000).toFixed(3) + 's</b></span>' +
        '<span>cpu <b>' + e.cpu + '</b></span>' +
        '<span>' + (live ? '<b style="color:var(--ok)">running now</b>' : S.t >= e.t0 + e.dur ? 'complete' : 'not started') + '</span></div>' +
      '<div>' + (e.crit ? '<span class="tagline crit">critical path</span>' : '') +
             (e.par ? '<span class="tagline par">parallel</span>' : '') +
             (/panic|times out|Emergency|not found|No initramfs/.test(e.name) ? '<span class="tagline fail">failure</span>' : '') + '</div>' +
      (e.what ? '<h5>What happens</h5><p>' + md(e.what) + '</p>' : '') +
      (e.structs ? '<h5>Structures &amp; knobs</h5><div class="structs">' + esc(e.structs) + '</div>' : '') +
      (e.code ? '<h5>On a real machine</h5><pre>' + esc(e.code) + '</pre>' : '') +
      (e.why ? '<h5>Why it matters</h5><p class="why">' + md(e.why) + '</p>' : '') +
      (e.see.length ? '<h5>See also</h5>' + e.see.map(n => {
        const tgt = B.events.find(x => x.name === n);
        return tgt ? '<span class="seelink" data-id="' + tgt.id + '">→ ' + esc(n) + '</span>' : '';
      }).join('') : '');
    box.querySelectorAll('.seelink').forEach(a => a.onclick = () => { select({ kind: 'event', id: a.dataset.id }); seek(S.B.events.find(x => x.id === a.dataset.id).t0); });
    return;
  }

  if (S.sel.kind === 'phase') {
    const p = PHASES.find(x => x.id === S.sel.id);
    const evs = B.events.filter(e => e.phase === p.id);
    kind.textContent = 'phase';
    box.innerHTML = '<h3>' + p.n + '</h3><div class="sub">' + esc(p.sub) + '</div>' +
      '<div class="kv"><span>span <b>' + fmt(B.phaseEnd[p.id] - B.phaseStart[p.id]) + '</b></span>' +
      '<span>events <b>' + evs.length + '</b></span></div>' +
      '<h5>Events in this phase</h5>' + evs.sort((a, b) => a.t0 - b.t0).map(e =>
        '<span class="seelink" data-id="' + e.id + '">→ ' + esc(e.name) + ' <span style="color:var(--dimmer)">' + fmt(e.dur) + '</span></span>').join('');
    box.querySelectorAll('.seelink').forEach(a => a.onclick = () => { select({ kind: 'event', id: a.dataset.id }); seek(B.events.find(x => x.id === a.dataset.id).t0); });
    return;
  }

  if (S.sel.kind === 'mem') {
    const r = B.mem.find(x => x.from + '-' + x.label === S.sel.id);
    if (!r) return;
    kind.textContent = 'memory';
    const alive = S.t >= r.since && t0end(r);
    box.innerHTML = '<h3>' + esc(r.label) + '</h3>' +
      '<div class="sub">' + hex(r.from) + ' – ' + hex(r.to) + ' · ' + human(r.to - r.from + 1) + '</div>' +
      '<div class="kv"><span>appears <b>' + (r.since / 1000).toFixed(3) + 's</b></span>' +
      '<span>' + (r.until === Infinity ? 'lives <b>forever</b>' : 'gone at <b>' + (r.until / 1000).toFixed(3) + 's</b>') + '</span>' +
      '<span>' + (alive ? '<b style="color:var(--ok)">present now</b>' : '<b style="color:var(--dimmer)">not present now</b>') + '</span></div>' +
      '<p>' + md(r.note) + '</p>' +
      '<h5>Where this shows up on a real machine</h5><pre>$ cat /proc/iomem\n' +
        r.from.toString(16).padStart(8, '0') + '-' + r.to.toString(16).padStart(8, '0') + ' : ' + r.label.toLowerCase() +
        '\n$ dmesg | grep -i e820 | head</pre>';
    return;
  }

  if (S.sel.kind === 'unit') {
    const u = B.units.find(x => x.id === S.sel.id && !x.dup);
    if (!u) return;
    kind.textContent = 'unit';
    const crit = new Set(critChain());
    box.innerHTML = '<h3>' + esc(u.id) + '</h3><div class="sub">' + u.kind + ' unit' +
      (u.failed ? ' · <span style="color:var(--err)">failed</span>' : '') + '</div>' +
      '<div class="kv"><span>starts <b>' + (u.t / 1000).toFixed(3) + 's</b></span>' +
      '<span>dur <b>' + fmt(u.dur) + '</b></span>' +
      (crit.has(u.id) ? '<span><b style="color:var(--ok)">on the critical chain</b></span>' : '<span>not on the critical chain</span>') + '</div>' +
      '<h5>Requires / After</h5>' + (u.deps.length ? u.deps.map(d =>
        '<span class="seelink" data-id="' + esc(d) + '">→ ' + esc(d) + '</span>').join('') :
        '<div class="empty">No declared dependencies — systemd starts it as early as it can.</div>') +
      '<h5>Ask systemd yourself</h5><pre>$ systemctl show ' + unitName(u) + ' -p Requires -p After -p Wants\n$ systemctl status ' + unitName(u) + '\n$ journalctl -b -u ' + unitName(u) + '</pre>' +
      unitLesson(u);
    box.querySelectorAll('.seelink').forEach(a => a.onclick = () => select({ kind: 'unit', id: a.dataset.id }));
    return;
  }

  if (S.sel.kind === 'proc') {
    const p = B.procs.find(x => x.pid == S.sel.id);
    if (!p) return;
    kind.textContent = 'process';
    const parent = B.procs.find(x => x.pid === p.ppid);
    box.innerHTML = '<h3>' + esc(p.name) + '</h3><div class="sub">PID ' + p.pid +
      (p.ppid === null ? ' (no parent)' : ' · child of ' + p.ppid + ' ' + esc(parent ? parent.name : '?')) + '</div>' +
      '<div class="kv"><span>born <b>' + (p.born / 1000).toFixed(3) + 's</b></span><span>kind <b>' + p.kind + '</b></span>' +
      '<span>' + (p.born <= S.t ? '<b style="color:var(--ok)">running now</b>'
        : '<b style="color:var(--dimmer)">not born yet — scrub past ' + (p.born / 1000).toFixed(3) + 's</b>') + '</span></div>' +
      (p.note ? '<p>' + md(p.note) + '</p>' : '') +
      '<h5>Look at it</h5><pre>$ ps -o pid,ppid,btime,comm -p ' + p.pid + '\n$ pstree -p ' + (p.ppid === null ? 1 : p.ppid) + '\n$ cat /proc/' + p.pid + '/status | head -6</pre>' +
      (p.kind === 'kthread' ? '<h5>Why the brackets</h5><p class="why">Anything in <code>[brackets]</code> in <code>ps</code> is a kernel thread: no user-space memory map, no executable file, and PID 2 <code>kthreadd</code> as its ancestor — not systemd. Blaming systemd for a kworker burning CPU is the most common misdiagnosis in this area.</p>' : '') +
      (p.pid === 1 ? '<h5>Why PID 1 is special</h5><p class="why">It cannot be killed, it reaps every orphan in the system, and if it exits the kernel panics ("Attempted to kill init"). That is a design constraint, not a systemd feature: it is why systemd is written to never exit and to treat every unit failure as recoverable.</p>' : '');
    return;
  }
  if (S.sel.kind === 'load') {
    const r = B.loads.find(x => x.id === S.sel.id);
    if (!r) return;
    const D = DEVICES[r.dev] || { n: r.dev, sub: '', c: 'var(--dim)' };
    const p = PHASES.find(x => x.id === r.phase);
    kind.innerHTML = '<span style="color:' + D.c + '">load · ' + esc(D.n) + '</span>';
    const live = S.t >= r.t0 && S.t < r.t0 + r.dur;
    const reg = r.mem ? B.mem.find(m => m.label === r.mem) : null;
    const ev = B.events.find(x => x.id === r.evId);
    box.innerHTML =
      '<h3>' + esc(r.art) + '</h3>' +
      '<div class="sub">' + esc(D.n) + ' · ' + (p ? p.n : r.phase) + '</div>' +
      '<div class="kv"><span>at <b>' + (r.t0 / 1000).toFixed(3) + 's</b></span>' +
        '<span>takes <b>' + fmt(r.dur) + '</b></span>' +
        (r.size ? '<span>size <b>' + human(r.size) + '</b></span>' : '') +
        '<span>' + (live ? '<b style="color:var(--ok)">loading now</b>'
          : S.t >= r.t0 + r.dur ? 'complete' : '<b style="color:var(--dimmer)">not yet — scrub to ' + (r.t0 / 1000).toFixed(3) + 's</b>') + '</span></div>' +
      '<div class="flow">' +
        '<div class="fbox"><h6>comes from</h6><b>' + esc(D.n) + '</b><p>' + esc(r.loc) + '</p>' +
          '<i>' + esc(D.sub) + '</i></div>' +
        '<div class="farrow">&rarr;</div>' +
        '<div class="fbox"><h6>lands at</h6><b class="dst">' + esc(r.dst) + '</b><p>' + esc(r.fmt) +
          (r.size ? ' · ' + human(r.size) : '') + '</p>' +
          (reg ? '<span class="seelink" data-mem="' + esc(reg.from + '-' + reg.label) + '">→ show it in the memory map</span>' : '') +
          '</div>' +
      '</div>' +
      '<h5>Loaded by</h5><p><code>' + esc(r.by) + '</code></p>' +
      '<h5>Verified by</h5><p class="' + (UNVERIFIED.test(r.verify || 'nothing') ? 'vno' : 'vyes') + '">' +
        esc(r.verify) + '</p>' +
      '<p class="why">' + md(r.note) + '</p>' +
      (r.cmd ? '<h5>Prove it on a real machine</h5><pre>' + esc(r.cmd) + '</pre>' : '') +
      (ev ? '<h5>What happens at this moment</h5><p>' + md(ev.what) + '</p>' +
            (ev.why ? '<h5>Why it matters</h5><p class="why">' + md(ev.why) + '</p>' : '') +
            '<span class="seelink" data-ev="' + ev.id + '">→ ' + esc(ev.name) + ' on the timeline</span>' : '');
    box.querySelectorAll('.seelink[data-mem]').forEach(a => a.onclick = () => {
      $$('#tabs button').forEach(x => x.classList.toggle('on', x.dataset.v === 'memory'));
      S.view = 'memory'; $$('.view').forEach(v => v.classList.toggle('on', v.id === 'v-memory'));
      select({ kind: 'mem', id: a.dataset.mem });
    });
    box.querySelectorAll('.seelink[data-ev]').forEach(a => a.onclick = () => {
      $$('#tabs button').forEach(x => x.classList.toggle('on', x.dataset.v === 'timeline'));
      S.view = 'timeline'; $$('.view').forEach(v => v.classList.toggle('on', v.id === 'v-timeline'));
      select({ kind: 'event', id: a.dataset.ev });
    });
    return;
  }
}
function t0end(r) { return S.t < r.until; }
function unitName(u) { return u.kind === 'target' ? u.id : u.id.replace(/\\\\x2d/g, '-'); }
function unitLesson(u) {
  if (/udev-settle/.test(u.id)) return '<h5>The trap</h5><p class="why">Waiting for <em>all</em> devices is correct but blunt. Modern practice is a <code>.device</code> dependency — <code>After=dev-disk-by\\x2duuid-….device</code> — so a service waits only for the disk it actually needs, not for every disk in the chassis.</p>';
  if (u.kind === 'socket') return '<h5>Socket activation</h5><p class="why">PID 1 binds the socket before the service exists, so the port is open and connections queue in the kernel. That is why <code>ss -ltnp</code> sometimes shows <b>systemd</b> owning port 22, and why a slow service need not refuse a single connection.</p>';
  if (u.kind === 'mount') return '<h5>fstab becomes units</h5><p class="why">Each fstab line is turned into a <code>.mount</code> whose name is the escaped mount path. <code>nofail</code> plus <code>x-systemd.device-timeout=5s</code> is the difference between a missing USB disk being an annoyance and being a 90-second hang into emergency mode.</p>';
  if (u.kind === 'target') return '<h5>Ordering ≠ requirement</h5><p class="why"><code>After=</code> alone never starts anything; <code>Requires=</code> alone never orders anything. A service that starts too early almost always has one without the other. <code>systemctl show -p After,Requires,Wants</code> settles the argument.</p>';
  return '';
}
/* tiny inline formatter: `code` and *em* inside the prose fields */
function md(s) {
  return esc(s)
    .replace(/`([^`]+)`/g, '<code style="font-family:var(--mono);font-size:11px;background:#0a0e14;padding:1px 4px;border-radius:3px;color:#a5d6ff">$1</code>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>');
}

/* --------------------------------------------------------------------------
   Transport
   -------------------------------------------------------------------------- */
let raf = null, last = 0;
function tick(now) {
  if (!S.playing) return;
  const dt = last ? now - last : 0; last = now;
  S.t += dt * S.speed;
  if (S.t >= S.B.total) { S.t = S.B.total; pause(); }
  paint();
  if (S.playing) raf = requestAnimationFrame(tick);
}
function play() {
  if (S.t >= S.B.total) S.t = 0;
  S.playing = true; last = 0; $('#btn-play').innerHTML = '||';
  $('#btn-play').classList.remove('primary');
  raf = requestAnimationFrame(tick);
}
function pause() {
  S.playing = false; $('#btn-play').innerHTML = '&#9654;';
  $('#btn-play').classList.add('primary');
  if (raf) cancelAnimationFrame(raf);
}
function seek(t) { S.t = Math.max(0, Math.min(S.B.total, t)); paint(); }
function stepTo(dir) {
  pause();
  const pts = [...new Set(S.B.events.map(e => e.t0).concat(S.B.events.map(e => e.t0 + e.dur)))].sort((a, b) => a - b);
  if (dir > 0) { const n = pts.find(x => x > S.t + 1); if (n !== undefined) seek(n); else seek(S.B.total); }
  else { const prev = pts.filter(x => x < S.t - 1); seek(prev.length ? prev[prev.length - 1] : 0); }
  const cur = S.B.events.filter(e => e.t0 <= S.t && e.t0 + e.dur > S.t)
                        .sort((a, b) => b.crit - a.crit || a.t0 - b.t0).pop();
  if (cur) select({ kind: 'event', id: cur.id });
}

function wireTransport() {
  $('#btn-play').onclick = () => S.playing ? pause() : play();
  $('#btn-rewind').onclick = () => { pause(); seek(0); S.sel = null; renderInspector(); paint(); };
  $('#btn-back').onclick = () => stepTo(-1);
  $('#btn-fwd').onclick = () => stepTo(1);
  for (const b of $$('#zoom button')) b.onclick = () => {
    $$('#zoom button').forEach(x => x.classList.toggle('on', x === b));
    setZoom(+b.dataset.z);
  };
  const scrub = $('#scrub');
  const at = e => { const r = scrub.getBoundingClientRect(); return (e.clientX - r.left) / r.width * S.B.total; };
  let dragging = false;
  scrub.addEventListener('pointerdown', e => { dragging = true; pause(); seek(at(e)); scrub.setPointerCapture(e.pointerId); });
  scrub.addEventListener('pointermove', e => { if (dragging) seek(at(e)); });
  scrub.addEventListener('pointerup', () => dragging = false);
  for (const b of $$('#tabs button')) b.onclick = () => {
    S.view = b.dataset.v;
    $$('#tabs button').forEach(x => x.classList.toggle('on', x === b));
    $$('.view').forEach(v => v.classList.toggle('on', v.id === 'v-' + S.view));
    paint();                                  // the scroll position depends on layout
  };
  document.addEventListener('keydown', e => {
    if (e.target === $('#cmd')) return;
    if (e.code === 'Space') { e.preventDefault(); S.playing ? pause() : play(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); stepTo(1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); stepTo(-1); }
    else if (e.key === 'Home') { pause(); seek(0); }
    else if (e.key === 'End') { pause(); seek(S.B.total); }
    else if (e.key === '?' || (e.shiftKey && e.key === '/')) openHelp();
    else if (e.key === 'Escape') { $('#modal').classList.remove('on'); }
  });
  // log source filters
  const box = $('#logfilt'); box.innerHTML = '';
  for (const src of ['fw', 'grub', 'kern', 'init', 'sys', 'usr']) {
    const b = document.createElement('span');
    b.className = 'lf on'; b.textContent = src; b.dataset.src = src;
    b.onclick = () => { S.filt[src] = !S.filt[src]; b.classList.toggle('on', S.filt[src]); paintLog(); };
    box.appendChild(b);
  }
}
