/* Model smoke test: load the data files and check invariants. */
let pass = 0, failn = 0;
const ok = (c, l, x) => { if (c) { pass++; console.log('  ok   ' + l); }
  else { failn++; console.log('  FAIL ' + l + (x !== undefined ? '\n         → ' + x : '')); } };

for (const key of Object.keys(PROFILES)) {
  const B = buildBoot(key);
  const P = PROFILES[key];
  console.log('\n\u001b[1m' + key + ' — ' + P.label + '\u001b[0m  (' + B.events.length + ' events, ' + (B.total / 1000).toFixed(2) + ' s)');

  ok(B.events.length > 10, 'has events', B.events.length);
  ok(B.total > 1000, 'total time is plausible', B.total);
  ok(B.total < 200000, 'total time is not absurd', B.total);

  // every event is well-formed
  const bad = [];
  for (const e of B.events) {
    if (!(e.t0 >= 0)) bad.push(e.name + ' t0=' + e.t0);
    if (!(e.dur > 0)) bad.push(e.name + ' dur=' + e.dur);
    if (!PHASES.some(p => p.id === e.phase)) bad.push(e.name + ' bad phase ' + e.phase);
    if (!LANES.some(l => l.id === e.lane)) bad.push(e.name + ' bad lane ' + e.lane);
    if (LANES.some(l => l.id === e.lane && l.p !== e.phase)) bad.push(e.name + ' lane/phase mismatch');
    for (const L of e.log) if (!(L[0] >= 0 && L[0] <= e.dur + 1)) bad.push(e.name + ' log offset ' + L[0] + ' > dur ' + e.dur);
  }
  ok(bad.length === 0, 'all events well-formed', bad.slice(0, 6).join('; '));

  // no two events on the same lane overlap by more than 1 ms (lanes are exclusive)
  const byLane = {};
  for (const e of B.events) (byLane[e.lane] = byLane[e.lane] || []).push(e);
  const over = [];
  for (const lane in byLane) {
    const list = byLane[lane].sort((a, b) => a.t0 - b.t0);
    for (let i = 1; i < list.length; i++) {
      const prev = list[i - 1], cur = list[i];
      if (cur.t0 < prev.t0 + prev.dur - 1) over.push(lane + ': ' + prev.name + ' overlaps ' + cur.name);
    }
  }
  ok(over.length === 0, 'no impossible same-lane overlaps', over.slice(0, 5).join('; '));

  // phases appear in order
  const order = PHASES.map(p => p.id).filter(id => B.phaseStart[id] !== undefined);
  let mono = true;
  for (let i = 1; i < order.length; i++) if (B.phaseStart[order[i]] < B.phaseStart[order[i - 1]]) mono = false;
  ok(mono, 'phases start in canonical order', order.join(' → '));

  // the four systemd-analyze numbers add up to the total
  const T = B.times;
  ok(Math.abs(T.firmware + T.loader + T.kernel + T.userspace - T.total) < 2,
     'firmware+loader+kernel+userspace == total',
     [T.firmware, T.loader, T.kernel, T.userspace, T.total].join(' + '));
  ok(T.firmware > 0 && T.loader > 0 && T.kernel > 0, 'firmware/loader/kernel non-zero', JSON.stringify(T));
  if (B.phaseStart.systemd !== undefined)
    ok(T.userspace > 0, 'userspace non-zero when the boot reaches systemd', JSON.stringify(T));

  // memory map: regions are ordered and non-degenerate
  const mbad = B.mem.filter(r => !(r.to > r.from)).map(r => r.label);
  ok(mbad.length === 0, 'memory regions have positive size', mbad.slice(0, 3).join('; '));

  // unit graph deps resolve
  const ids = new Set(B.units.map(u => u.id));
  const dangling = [];
  for (const u of B.units) for (const d of u.deps) if (!ids.has(d)) dangling.push(u.id + ' -> ' + d);
  ok(dangling.length === 0, 'unit graph has no dangling deps', dangling.slice(0, 4).join('; '));

  // process tree: every pid unique, every ppid exists or is null
  const pids = new Set(); const pbad = [];
  for (const pr of B.procs) {
    if (pids.has(pr.pid)) pbad.push('dup pid ' + pr.pid);
    pids.add(pr.pid);
    if (pr.ppid !== null && !B.procs.some(q => q.pid === pr.ppid)) pbad.push(pr.name + ' orphan ppid ' + pr.ppid);
  }
  ok(pbad.length === 0, 'process tree is consistent', pbad.slice(0, 4).join('; '));
  ok(B.procs.some(p => p.pid === 1 && p.name === 'systemd'), 'PID 1 is systemd');
  ok(B.procs.some(p => p.pid === 2 && p.name === 'kthreadd'), 'PID 2 is kthreadd');
  for (const pr of B.procs) ok(pr.born >= 0 && pr.born < 200000, 'proc born in range: ' + pr.name, pr.born);

  // `see:` cross-references resolve to real event names
  const names = new Set(B.events.map(e => e.name));
  const missing = [];
  for (const e of B.events) for (const s of e.see) if (!names.has(s)) missing.push(e.name + ' -> ' + s);
  ok(missing.length === 0, 'see: links resolve', [...new Set(missing)].slice(0, 6).join('; '));

  // teaching content is present, not placeholder
  const thin = B.events.filter(e => (e.what || '').length < 60).map(e => e.name);
  ok(thin.length === 0, 'every event has a real explanation', thin.slice(0, 5).join('; '));
}

// profile-specific expectations
console.log('\n\u001b[1mprofile expectations\u001b[0m');
{
  const sb = buildBoot('secureboot');
  ok(sb.events.some(e => e.name.includes('Secure Boot')), 'secureboot profile verifies shim');
  ok(sb.events.some(e => e.name.includes('GRUB verifies')), 'secureboot profile verifies the kernel');
  const plain = buildBoot('uefi');
  ok(!plain.events.some(e => /Secure Boot|GRUB verifies/.test(e.name)), 'plain uefi has no secure-boot steps');

  const lg = buildBoot('legacy');
  ok(lg.events.some(e => e.name.includes('MBR')), 'legacy boots via MBR');
  ok(lg.events.some(e => e.name.includes('core.img')), 'legacy loads core.img');
  ok(!lg.events.some(e => e.name.includes('ExitBootServices')), 'legacy has no ExitBootServices');
  ok(plain.events.some(e => e.name.includes('ExitBootServices')), 'uefi does');

  const lk = buildBoot('luks');
  ok(lk.events.some(e => e.name.includes('LUKS')), 'luks prompts for a passphrase');
  ok(lk.times.kernel > buildBoot('uefi').times.kernel + 800, 'luks adds human latency to the kernel bucket');

  const nr = buildBoot('netroot');
  ok(nr.events.some(e => e.name.includes('DHCP')), 'netroot does DHCP');
  ok(nr.events.some(e => e.name.includes('iSCSI')), 'netroot logs into iSCSI');

  const pn = buildBoot('panic');
  ok(pn.events.some(e => e.name.includes('panic')), 'panic profile panics');
  ok(!pn.events.some(e => e.phase === 'systemd'), 'panic never reaches systemd');
  ok(pn.total < buildBoot('uefi').total, 'panic is shorter than a good boot');

  const em = buildBoot('emergency');
  ok(em.events.some(e => e.name.includes('Emergency')), 'emergency profile reaches emergency mode');
  ok(em.total > 90000, 'emergency waits out the 90 s device timeout', em.total);

  const sl = buildBoot('slow');
  ok(sl.total > buildBoot('uefi').total + 2000, 'slow profile is actually slow', sl.total);
}

/* ==========================================================================
   Derived views. The UI never stores a second copy of the truth: the log
   stream, the memory map, the unit list, the process tree and the
   systemd-analyze numbers are all recomputed from the event list. If any of
   these invariants breaks, the tabs start disagreeing with each other.
   ========================================================================== */
console.log('\n\u001b[1mderived views\u001b[0m');
{
  const SRCS = new Set(['fw', 'grub', 'kern', 'init', 'sys', 'usr']);
  for (const key of Object.keys(PROFILES)) {
    const B = buildBoot(key);
    const tag = k => key + ': ' + k;

    // --- the log stream is a pure projection of the events -----------------
    const flat = [];
    for (const e of B.events)
      for (const L of e.log) flat.push({ at: e.t0 + L[0], src: L[1], ev: e.id });
    ok(flat.every(L => SRCS.has(L.src)), tag('every log line has a known source'),
      [...new Set(flat.map(L => L.src).filter(s => !SRCS.has(s)))].join(','));
    ok(flat.every(L => B.events.some(e => e.id === L.ev)), tag('every log line belongs to an event'));
    const sorted = [...flat].sort((a, b) => a.at - b.at);
    ok(sorted.every((L, i) => i === 0 || L.at >= sorted[i - 1].at), tag('log stream sorts monotonically'));
    ok(flat.every(L => L.at >= 0 && L.at <= B.total), tag('no log line falls outside the boot'));

    // --- memory map --------------------------------------------------------
    for (const r of B.mem) {
      ok(r.from <= r.to, tag('region ' + r.label + ' has a sane range'), hex2(r.from) + '-' + hex2(r.to));
      ok(r.since >= 0 && (r.until === Infinity || r.until > r.since),
        tag('region ' + r.label + ' has a sane lifetime'), r.since + '..' + r.until);
      ok(r.since <= B.total, tag('region ' + r.label + ' appears during the boot'), r.since + ' > ' + B.total);
      ok(typeof r.note === 'string' && r.note.length > 20, tag('region ' + r.label + ' is explained'));
    }
    const zp = B.mem.find(r => /zero page/i.test(r.label));
    if (B.phaseStart.bootloader !== undefined) {
      ok(!!zp, tag('the zero page is on the map'));
      if (zp) {
        ok(zp.from === 0x10000, tag('the zero page is at 0x10000'), hex2(zp.from));
        ok(zp.since >= B.phaseStart.bootloader, tag('the zero page appears no earlier than the bootloader'), zp.since);
      }
    }

    // --- unit graph --------------------------------------------------------
    if (B.phaseStart.systemd !== undefined) {
      const us = B.units.filter(u => !u.dup);
      ok(us.length > 10, tag('systemd started some units'), us.length);
      ok(us.every(u => u.t >= B.phaseStart.systemd - 1), tag('no unit starts before PID 1 does'));
      ok(us.every(u => u.dur > 0), tag('no unit has a zero duration'));
      ok(us.every(u => Array.isArray(u.deps) && u.deps.every(d => us.some(x => x.id === d))),
        tag('every dependency resolves'), us.flatMap(u => u.deps).filter(d => !us.some(x => x.id === d)).join(','));
      const tgt = us.find(u => u.id === (PROFILES[key].fail === 'emergency' ? 'emergency.target' : 'graphical.target'));
      ok(!!tgt, tag('the boot has a destination target'));
    } else {
      ok(B.units.length === 0, tag('no units without a running systemd'));
    }

    // --- process tree ------------------------------------------------------
    const p1 = B.procs.find(p => p.pid === 1);
    if (B.phaseStart.systemd !== undefined) {
      ok(!!p1 && p1.ppid === null, tag('PID 1 exists and has no parent'));
      const ids = new Set(B.procs.map(p => p.pid));
      ok(B.procs.every(p => p.ppid === null || ids.has(p.ppid)), tag('no orphaned processes'),
        B.procs.filter(p => p.ppid !== null && !ids.has(p.ppid)).map(p => p.name + '<-' + p.ppid).join(','));
      ok(B.procs.every(p => p.born >= 0 && p.born <= B.total), tag('every process is born during the boot'));
      ok(B.procs.some(p => p.kind === 'kthread'), tag('kernel threads exist'));
      ok(!B.procs.some(p => p.pid === 2 && p.kind !== 'kthread'), tag('PID 2 is kthreadd, not a service'));
    } else {
      ok(B.procs.every(p => p.born <= B.total), tag('no process outlives the panic'));
    }

    // --- the four buckets --------------------------------------------------
    const T = B.times;
    ok(Math.abs(T.firmware + T.loader + T.kernel + T.userspace - T.total) < 2,
      tag('the buckets sum to the total'), [T.firmware, T.loader, T.kernel, T.userspace, T.total].join('+'));
    ok(T.firmware >= 0 && T.loader >= 0 && T.kernel > 0, tag('buckets are non-negative'));
    ok(T.kernelEpoch > T.firmware + T.loader - 5, tag('the kernel clock starts after the loader'),
      T.kernelEpoch + ' vs ' + (T.firmware + T.loader));
    if (PROFILES[key].fail === 'panic') ok(T.userspace === 0, tag('a panic has no userspace'), T.userspace);

    // --- determinism: the UI rebuilds the whole model on every profile click
    const again = buildBoot(key);
    ok(JSON.stringify(again.events) === JSON.stringify(B.events), tag('buildBoot is deterministic'));
    ok(JSON.stringify(again.mem) === JSON.stringify(B.mem), tag('the memory map is deterministic'));
    ok(JSON.stringify(again.times) === JSON.stringify(B.times), tag('the analyze numbers are deterministic'));

    // --- the axis helper the timeline depends on
    const stalls = B.events.filter(e => e.dur > 10000);
    if (stalls.length) {
      const stallStart = Math.min(...stalls.map(e => e.t0));
      ok(stallStart < B.total / 2, tag('the stall starts early enough to squash a linear axis'),
        stallStart + ' of ' + B.total);
      ok(stallStart + 1500 < B.total, tag('the boot-proper window is narrower than the whole span'));
      const early = B.events.filter(e => e.t0 < stallStart + 1500).length;
      ok(early / B.events.length > 0.6, tag('the default window still shows most events'),
        early + '/' + B.events.length);
    } else {
      ok(B.total < 20000, tag('a stall-free boot is short enough to fit one axis'), B.total);
    }
  }
}
/* ==========================================================================
   The load chain. Every row is a claim about provenance — this came out of
   that chip, that partition, that path, and this actor carried it. The rows
   are attached to events by name, so the interesting failures are the silent
   ones: a row whose event does not exist, a loader that was never itself
   loaded, a phase nobody read anything in.
   ========================================================================== */
console.log('\n\u001b[1mload chain\u001b[0m');
{
  // descriptors that match no event in any profile are dead weight
  const seen = new Set();
  for (const key of Object.keys(PROFILES))
    for (const e of buildBoot(key).events) seen.add(e.name);
  const dead = [...new Set(LOADS.map(L => L.ev))].filter(n => !seen.has(n));
  ok(dead.length === 0, 'every LOADS descriptor matches a real event somewhere', dead.slice(0, 4).join('; '));

  const memLabels = new Set();
  for (const key of Object.keys(PROFILES))
    for (const m of buildBoot(key).mem) memLabels.add(m.label);
  const badMem = [...new Set(LOADS.map(L => L.mem).filter(m => typeof m === 'string'))]
    .filter(l => !memLabels.has(l));
  ok(badMem.length === 0, 'every named memory region exists in some profile', badMem.slice(0, 4).join('; '));

  for (const d of Object.keys(DEVICES))
    ok(/^(#[0-9a-f]{6})$/.test(DEVICES[d].c) && DEVICES[d].n && DEVICES[d].sub,
       'device ' + d + ' is fully described');

  // the descriptors themselves are teaching text, not placeholders
  for (const L of LOADS) {
    const n = typeof L.note === 'function' ? L.note(PROFILES.uefi) : L.note;
    ok(typeof n === 'string' && n.length > 90, 'note for “' + L.ev + '” says something', n && n.length);
    ok(typeof L.cmd === 'string' && L.cmd.length > 4, '“' + L.ev + '” has a command to prove it');
  }

  for (const key of Object.keys(PROFILES)) {
    const B = buildBoot(key), P = PROFILES[key];
    const tag = k => key + ': ' + k;
    const C = B.loads;

    ok(C.length >= 15, tag('the chain has substance'), C.length);
    ok(C.every(r => DEVICES[r.dev]), tag('every row names a real piece of media'),
      C.filter(r => !DEVICES[r.dev]).map(r => r.dev).slice(0, 3).join(', '));
    ok(C.every(r => r.by && r.art && r.loc && r.dst && r.fmt && r.verify),
      tag('every row has source, artifact, destination, loader and verdict'));
    ok(C.every(r => typeof r.size === 'number' && r.size >= 0 && isFinite(r.size)),
      tag('every row has a plausible size'));
    ok(C.every(r => r.mem === null || B.mem.some(m => m.label === r.mem)),
      tag('a row’s memory region exists in this profile'),
      C.filter(r => r.mem && !B.mem.some(m => m.label === r.mem)).map(r => r.mem).slice(0, 3).join('; '));

    // rows are attached to real events, and inherit their timing exactly
    const evBad = [];
    for (const r of C) {
      const e = B.events.find(x => x.id === r.evId);
      if (!e) { evBad.push(r.evName + ' missing'); continue; }
      if (e.t0 !== r.t0) evBad.push(r.evName + ' t0 mismatch');
      if (r.dur > e.dur + 1) evBad.push(r.evName + ' outlives its event');
      if (e.phase !== r.phase) evBad.push(r.evName + ' phase mismatch');
    }
    ok(evBad.length === 0, tag('rows are anchored to their events'), evBad.slice(0, 3).join('; '));

    const dup = C.map(r => r.evName).filter((n, i, a) => a.indexOf(n) !== i);
    ok(dup.length === 0, tag('no event carries two rows'), dup.slice(0, 3).join(', '));

    const sorted = C.every((r, i) => !i || C[i - 1].t0 <= r.t0);
    ok(sorted, tag('the chain reads in time order'));

    // the loadable-actor invariant: whoever performs a load must have been
    // delivered by an earlier row (or be the CPU at power-on)
    const have = new Set(SEED_ACTORS), orderBad = [];
    for (const r of C) {
      if (!have.has(r.by)) orderBad.push(r.by + ' loads ' + r.art + ' before anything loaded it');
      if (r.delivers) have.add(r.delivers);
    }
    ok(orderBad.length === 0, tag('every loader was itself loaded first'), orderBad.slice(0, 2).join('; '));

    // no blind spots: any phase this boot reaches must have a row
    const blind = B.events.map(e => e.phase).filter((p, i, a) => a.indexOf(p) === i)
      .filter(p => !C.some(r => r.phase === p));
    ok(blind.length === 0, tag('no phase the boot reaches is missing from the chain'), blind.join(', '));

    // provenance must follow the profile, never contradict it
    const devs = new Set(C.map(r => r.dev));
    if (P.fw === 'bios') {
      ok(devs.has('mbr') && devs.has('gap'), tag('legacy reads the MBR and the post-MBR gap'));
      ok(!devs.has('esp'), tag('legacy never touches the ESP'));
      ok(C.some(r => /0x7C00/.test(r.dst)), tag('the MBR lands at 0x7C00'));
    } else {
      ok(devs.has('esp') && devs.has('nvram'), tag('UEFI reads the ESP and NVRAM'));
      ok(!devs.has('mbr') && !devs.has('gap'), tag('UEFI never reads the MBR'));
    }
    if (P.root === 'luks') ok(devs.has('luks') && devs.has('lvm'), tag('encrypted root reads LUKS then LVM'));
    else ok(!devs.has('luks'), tag('an unencrypted root reads no LUKS header'));
    if (P.root === 'nfs') ok(devs.has('net'), tag('a network root reads from the network'));
    else ok(!devs.has('net'), tag('a local root reads nothing off the network'));
    if (P.noInitrd) ok(!C.some(r => /initrd|initramfs/i.test(r.art)), tag('no initramfs rows when there is no initramfs'));
    if (P.sb) ok(C.filter(r => !/^(nothing|—|already)/i.test(r.verify)).length >= 3,
      tag('Secure Boot puts real verdicts in the chain'));
    if (P.fail === 'noinit') {
      ok(C.every(r => r.t0 + r.dur <= B.total + 1), tag('no row outlives the panic'));
      ok(!C.some(r => /systemd/.test(r.by)), tag('a panic loads no systemd'));
    } else if (P.fail === 'emergency') {
      ok(C.some(r => r.by === 'systemd'), tag('PID 1 is loaded even in emergency mode'));
      ok(!C.some(r => r.by === 'userman'), tag('a boot that stops at emergency loads no desktop'));
    } else {
      ok(C.some(r => r.by === 'userman'), tag('the chain reaches the desktop'));
      ok(C.some(r => /systemd/.test(r.by)), tag('the chain reaches PID 1'));
    }

    // the chain is a projection: it must agree with the timeline it came from
    ok(C.every(r => B.events.some(e => e.id === r.evId)), tag('every row is selectable on the timeline'));
    ok(JSON.stringify(buildBoot(key).loads) === JSON.stringify(C), tag('the chain is deterministic'));
  }

  // the chain must be able to answer the question it exists for
  const C = buildBoot('uefi').loads;
  ok(C[0].by === 'cpu' && /reset vector/.test(C[0].loc), 'the chain starts at the reset vector');
  ok(C.some(r => r.by === 'grub' && /vmlinuz/.test(r.loc)), 'GRUB loads the kernel from /boot');
  ok(C.some(r => r.by === 'kernel' && /initramfs/.test(r.loc)), 'the kernel unpacks the initramfs from RAM');
  ok(C.some(r => /switch_root/.test(r.evName)), 'the chain includes switch_root');
  ok(C.filter(r => /^(nothing|—|already)/i.test(r.verify)).length > C.length / 2,
     'most of the boot is unverified — the honest answer');
}

function hex2(n) { return '0x' + n.toString(16); }

console.log('\n' + (failn ? '\u001b[31m' : '\u001b[32m') + `${pass} passed, ${failn} failed\u001b[0m`);
process.exit(failn ? 1 : 0);
