/* Headless Chromium: does it actually render, and does clicking work? */
const { chromium } = require('playwright');
const path = require('path');
const FILE = 'file://' + path.resolve(__dirname, '../index.html');
const SHOTS = path.resolve(__dirname, 'shots');
require('fs').mkdirSync(SHOTS, { recursive: true });

let pass = 0, fail = 0;
const ok = (c, l, x) => { if (c) { pass++; console.log('  ok   ' + l); }
  else { fail++; console.log('  FAIL ' + l + (x !== undefined ? '\n         → ' + x : '')); } };

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1600, height: 950 } });
  const errs = [];
  page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', e => errs.push('pageerror: ' + e.message));
  const reqs = [];
  page.on('request', r => reqs.push(r.url()));

  await page.goto(FILE, { waitUntil: 'load' });
  await page.waitForTimeout(400);

  console.log('\u001b[1mload\u001b[0m');
  ok(errs.length === 0, 'no console errors', errs.slice(0, 4).join(' | '));
  ok(reqs.length === 1, 'exactly one network request (self-contained)', reqs.length + ': ' + reqs.join(', '));
  ok(await page.locator('#tlinner .bar').count() > 40, 'timeline drew bars', await page.locator('#tlinner .bar').count());
  ok(await page.locator('#tlinner .tlrow').count() > 15, 'timeline drew lane rows', await page.locator('#tlinner .tlrow').count());
  ok(await page.locator('#ruler .t').count() > 4, 'ruler has ticks', await page.locator('#ruler .t').count());
  ok(await page.locator('#phases .pb').count() === 6, 'six phase bands', await page.locator('#phases .pb').count());
  ok(await page.locator('#memcol .mreg').count() > 12, 'memory regions rendered', await page.locator('#memcol .mreg').count());
  ok(await page.locator('#unitwrap .urow').count() > 20, 'units rendered', await page.locator('#unitwrap .urow').count());
  ok(await page.locator('#unitgraph svg rect').count() > 20, 'unit DAG drawn', await page.locator('#unitgraph svg rect').count());
  ok(await page.locator('#procwrap .prow').count() > 25, 'processes rendered', await page.locator('#procwrap .prow').count());
  ok(await page.locator('#phasechips .pchip').count() === 6, 'phase chips', await page.locator('#phasechips .pchip').count());
  ok(await page.locator('#scen .chip').count() >= 8, 'tours listed', await page.locator('#scen .chip').count());

  console.log('\u001b[1mplayback\u001b[0m');
  await page.click('#btn-play');
  await page.waitForTimeout(900);
  const t1 = await page.evaluate(() => S.t);
  ok(t1 > 300, 'play advances the clock', t1);
  const done = await page.locator('#tlinner .bar.done').count();
  ok(done > 3, 'bars become done as time passes', done);
  const live = await page.locator('#tlinner .bar.live').count();
  ok(live >= 1, 'a bar is live under the playhead', live);
  const logLines = await page.locator('#log .ln').count();
  ok(logLines > 2, 'log streams in', logLines);
  await page.click('#btn-play');
  const tPaused = await page.evaluate(() => S.playing);
  ok(tPaused === false, 'pause works');

  console.log('\u001b[1mstepping + inspector\u001b[0m');
  await page.click('#btn-rewind');
  await page.click('#btn-fwd'); await page.click('#btn-fwd');
  const tStep = await page.evaluate(() => S.t);
  ok(tStep > 0, 'step advances', tStep);
  await page.evaluate(() => { const e = S.B.events.find(x => x.name === 'ExitBootServices()'); select({ kind: 'event', id: e.id }); seek(e.t0); });
  const insp = await page.textContent('#inspbody');
  ok(insp.includes('ExitBootServices'), 'inspector shows the clicked event');
  ok(insp.includes('critical path') || insp.includes('parallel'), 'inspector shows path badges');
  ok((await page.locator('#inspbody pre').count()) >= 1, 'inspector shows a code block');
  ok((await page.locator('#inspbody .structs').count()) >= 1, 'inspector shows structures');
  // the inspector must follow the playhead, not freeze at click time
  ok(await page.textContent('#inspbody').then(s => s.includes('running now')), 'inspector says running now at t0');
  await page.evaluate(() => seek(S.B.total));
  ok(await page.textContent('#inspbody').then(s => s.includes('complete')), 'inspector follows the playhead to complete');
  await page.evaluate(() => seek(0));
  ok(await page.textContent('#inspbody').then(s => s.includes('not started')), 'inspector follows the playhead back');

  console.log('\u001b[1mviews\u001b[0m');
  for (const v of ['chain', 'memory', 'units', 'procs']) {
    await page.click('#tabs button[data-v="' + v + '"]');
    ok(await page.locator('#v-' + v).evaluate(e => getComputedStyle(e).display !== 'none'), v + ' tab shows');
  }
  await page.click('#tabs button[data-v="timeline"]');

  console.log('\u001b[1mload chain\u001b[0m');
  await page.click('#tabs button[data-v="chain"]');
  await page.waitForTimeout(150);
  ok(await page.locator('#v-chain').isVisible(), 'the chain tab lays out');
  const nrows = await page.locator('#chainwrap .crow').count();
  ok(nrows === await page.evaluate(() => S.B.loads.length), 'every artifact is a row', nrows);
  ok(await page.locator('#devrail .dcard').count() ===
     await page.evaluate(() => new Set(S.B.loads.map(r => r.dev)).size), 'one card per medium read');
  const laid = await page.evaluate(() =>
    [...document.querySelectorAll('#chainwrap .crow')].filter(r => r.getBoundingClientRect().height > 14).length);
  ok(laid === nrows, 'every row has real height', laid + '/' + nrows);
  const rw = await page.evaluate(() => {
    const r = [...document.querySelectorAll('#chainwrap .crow')][6].getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height) };
  });
  ok(rw.w > 600 && rw.h > 20, 'a row spans the table', JSON.stringify(rw));
  ok(await page.locator('#chainwrap .chead').isVisible(), 'the column headings are visible');
  const collide = await page.evaluate(() => {
    const xs = [...document.querySelectorAll('#chainwrap .crow')][6].children;
    const b = [...xs].map(c => { const r = c.getBoundingClientRect(); return [r.left, r.right]; });
    return b.some((x, i) => i && x[0] < b[i - 1][1] - 1);
  });
  ok(!collide, 'the five columns never overlap');
  await page.evaluate(() => seek(0));
  ok(await page.locator('#chainwrap .crow.done').count() === 0, 'nothing is loaded at t=0');
  await page.evaluate(() => seek(S.B.total));
  ok(await page.locator('#chainwrap .crow.done').count() === nrows, 'everything is loaded at the end',
    await page.locator('#chainwrap .crow.done').count() + '/' + nrows);
  await page.click('#devrail .dcard[data-dev="boot"]');
  ok(await page.evaluate(() => S.chainDev) === 'boot', 'a medium can be isolated');
  ok(await page.locator('#chainwrap .crow.mute').count() > 0, 'everything else dims',
    await page.locator('#chainwrap .crow.mute').count());
  await page.click('#devrail .dcard[data-dev="boot"]');
  ok(await page.locator('#chainwrap .crow.mute').count() === 0, 'and the filter clears');
  await page.locator('#chainwrap .crow').nth(9).click();
  const ci = await page.textContent('#inspbody');
  ok(ci.includes('comes from') && ci.includes('Loaded by'), 'the inspector explains provenance');
  const flow = await page.evaluate(() => {
    const b = [...document.querySelectorAll('#inspbody .fbox')];
    if (b.length !== 2) return null;
    const [x, y] = b.map(e => e.getBoundingClientRect());
    return { side: y.left > x.left + 40, tall: x.height > 30 };
  });
  ok(flow && flow.side && flow.tall, 'the from → to boxes sit side by side', JSON.stringify(flow));
  ok(await page.evaluate(() => {
    const el = document.querySelector('#chainwrap .crow.sel');
    if (!el) return false;
    const r = el.getBoundingClientRect(), w = document.querySelector('#chainwrap').getBoundingClientRect();
    return r.top >= w.top - 2 && r.bottom <= w.bottom + 2;
  }), 'the selected row is scrolled into view');
  await page.evaluate(() => { endTour(); S.key = 'secureboot'; $('#profile').value = 'secureboot'; rebuild(); seek(S.B.total); });
  ok(await page.locator('#chainwrap .crow .cby .vyes').count() >= 3,
    'Secure Boot puts green verdicts in the table', await page.locator('#chainwrap .crow .cby .vyes').count());
  await page.evaluate(() => { S.key = 'uefi'; $('#profile').value = 'uefi'; rebuild(); seek(S.B.total); });
  for (const w of [1600, 1024, 820]) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.waitForTimeout(120);
    ok(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth + 2), 'chain fits ' + w + 'px');
    ok(await page.evaluate(() => [...document.querySelectorAll('#chainwrap .crow')]
      .every(r => r.getBoundingClientRect().height > 14)), 'rows stay legible at ' + w + 'px');
  }
  await page.setViewportSize({ width: 1600, height: 950 });
  await page.waitForTimeout(100);

  console.log('\u001b[1mterminal\u001b[0m');
  await page.evaluate(() => seek(S.B.total));
  const run = async c => { await page.evaluate(x => { $('#term').innerHTML = ''; runLine(x); }, c); return page.textContent('#term'); };
  ok((await run('systemd-analyze time')).includes('firmware'), 'systemd-analyze time');
  const bl = await run('systemd-analyze blame');
  ok(/ms |s\s/.test(bl) && bl.includes('.service'), 'blame lists units');
  const cc = await run('systemd-analyze critical-chain');
  ok(cc.includes('graphical.target'), 'critical-chain reaches the target');
  const dm = await run('dmesg');
  ok(dm.includes('[0.000000]') || /\[\s*0\.0+/.test(dm), 'dmesg starts at zero', dm.slice(0, 80));
  ok((await run('efibootmgr -v')).includes('BootOrder'), 'efibootmgr');
  ok((await run('lsinitrd')).includes('initrd.img'), 'lsinitrd');
  ok((await run('cat /proc/iomem')).includes('00010000'), 'iomem shows the zero page');
  ok((await run('ps')).includes('kthreadd'), 'ps shows kthreadd');
  ok((await run('pstree')).includes('systemd(1)'), 'pstree');
  ok((await run('bogus-cmd')).includes('command not found'), 'unknown command handled');
  ok((await run('help')).includes('critical-chain'), 'help');

  console.log('\u001b[1mprofiles\u001b[0m');
  for (const k of Object.keys(await page.evaluate(() => PROFILES))) {
    errs.length = 0;
    await page.selectOption('#profile', k);
    await page.waitForTimeout(120);
    const n = await page.locator('#tlinner .bar').count();
    ok(n > 20, 'profile ' + k + ' renders', n);
    ok(errs.length === 0, 'profile ' + k + ' error-free', errs.slice(0, 2).join(' | '));
  }
  await page.selectOption('#profile', 'uefi');

  console.log('\u001b[1mtours\u001b[0m');
  errs.length = 0;
  await page.evaluate(() => startTour('clock'));
  for (let i = 0; i < 3; i++) { await page.click('#scen-next'); await page.waitForTimeout(60); }
  ok(errs.length === 0, 'a tour runs end to end', errs.slice(0, 2).join(' | '));
  ok(await page.locator('#scenbar').isVisible(), 'tour bar stays visible mid-tour');
  await page.click('#scen-exit');
  ok(!(await page.locator('#scenbar').isVisible()), 'exit tour hides the bar');
  await page.evaluate(() => { for (const t of TOURS) { startTour(t.id); for (let i = 0; i < t.steps.length; i++) tourStep(); } });
  ok(errs.length === 0, 'every tour runs end to end', errs.slice(0, 3).join(' | '));

  console.log('\u001b[1mresponsive\u001b[0m');
  for (const w of [1600, 1280, 1024, 820]) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.waitForTimeout(120);
    const body = await page.evaluate(() => document.body.scrollWidth <= window.innerWidth + 2);
    ok(body, 'no horizontal overflow at ' + w + 'px');
  }
  await page.setViewportSize({ width: 1600, height: 950 });

  console.log('\u001b[1mzoom axis\u001b[0m');
  await page.evaluate(() => endTour());
  await page.click('#tabs button[data-v="timeline"]');
  await page.waitForTimeout(120);
  ok(await page.locator('#v-timeline').isVisible(), 'the timeline view is laid out before measuring');
  const geom = async () => page.evaluate(() => {
    const bars = [...document.querySelectorAll('#tlinner .bar')];
    const box = document.querySelector('#v-timeline').getBoundingClientRect();
    return {
      bars: bars.length,
      zero: bars.filter(b => b.getBoundingClientRect().width === 0).length,
      inView: bars.filter(b => { const r = b.getBoundingClientRect(); return r.width > 0 && r.right > box.left && r.left < box.right; }).length,
      ticks: document.querySelectorAll('#ruler .t').length,
      VE: S.viewEnd, AF: S.axisFull, total: S.B.total,
    };
  });
  let g = await geom();
  ok(g.zero === 0, 'every bar has real width', g.zero + ' zero-width');
  ok(g.inView === g.bars, 'a healthy boot fits the default window', g.inView + '/' + g.bars);
  await page.selectOption('#profile', 'emergency'); await page.waitForTimeout(200);
  const ve = await page.evaluate(() => ({ VE: S.viewEnd, total: S.B.total, ticks: $$('#ruler .t').length }));
  ok(ve.VE < ve.total / 3, 'a stalled boot defaults to the boot-proper window', JSON.stringify(ve));
  ok(ve.ticks >= 5 && ve.ticks <= 12, 'ruler has a sane tick count', ve.ticks);
  g = await geom();
  ok(g.zero === 0, 'no bar collapses on a stalled profile', g.zero + ' zero-width');
  ok(g.inView / g.bars > 0.6, 'the boot-proper window still shows most bars', g.inView + '/' + g.bars);
  ok(await page.locator('#tlinner .bar.clip').count() >= 1, 'a bar clipped by the window is badged');
  await page.click('#zoom button[data-z="1"]'); await page.waitForTimeout(150);
  ok(await page.evaluate(() => S.viewEnd === S.B.total), '"all" shows the full span including the stall');
  g = await geom();
  ok(g.zero === 0, 'zooming out keeps every bar visible', g.zero);
  await page.click('#zoom button[data-z="20"]'); await page.waitForTimeout(150);
  g = await geom();
  ok(g.AF === g.total && g.VE < g.total / 10, '20x narrows the viewport but keeps the whole canvas', JSON.stringify(g));
  ok(g.zero === 0, 'deep zoom keeps bar widths sane', g.zero);
  await page.click('#zoom button[data-z="0"]'); await page.waitForTimeout(150);
  ok(await page.evaluate(() => S.viewEnd < S.B.total), '"boot" zooms back in');
  ok(await page.locator('#axishint').isVisible(), 'a clipped window says what it is hiding');
  ok((await page.textContent('#axishint')).includes('90s') || (await page.textContent('#axishint')).includes('88'),
    'and names the hidden time', await page.textContent('#axishint'));
  await page.click('#axishint'); await page.waitForTimeout(150);
  ok(await page.evaluate(() => S.viewEnd === S.B.total), 'clicking the hint reveals the whole span');
  await page.click('#zoom button[data-z="0"]'); await page.waitForTimeout(100);
  await page.selectOption('#profile', 'uefi'); await page.waitForTimeout(200);
  ok(await page.evaluate(() => S.viewEnd === S.B.total), 'a healthy boot fits by default', await page.evaluate(() => S.viewEnd + '/' + S.B.total));
  ok(!(await page.locator('#axishint').isVisible()), 'a healthy boot needs no hint');

  console.log('\u001b[1mscreenshots\u001b[0m');
  const shot = async (name, fn) => { await page.evaluate(fn); await page.waitForTimeout(180); await page.screenshot({ path: SHOTS + '/' + name }); };
  await page.evaluate(() => { endTour(); S.key = 'uefi'; $('#profile').value = 'uefi'; rebuild(); select({ kind: 'event', id: S.B.events.find(x => x.name === 'ExitBootServices()').id }); seek(5914); });
  await page.click('#tabs button[data-v="timeline"]');
  await shot('01-timeline.png', () => {});
  await page.click('#tabs button[data-v="memory"]');
  await shot('02-memory.png', () => { seek(2300); });
  await page.click('#tabs button[data-v="units"]');
  await shot('03-units.png', () => {});
  await page.click('#tabs button[data-v="procs"]');
  await shot('04-procs.png', () => {});
  await page.click('#tabs button[data-v="timeline"]');
  await page.selectOption('#profile', 'emergency'); await page.waitForTimeout(200);
  await shot('05-emergency.png', () => { seek(S.B.total); });
  await page.selectOption('#profile', 'luks'); await page.waitForTimeout(200);
  await shot('06-luks-tour.png', () => { seek(S.B.total); startTour('luks'); });
  await page.selectOption('#profile', 'secureboot'); await page.waitForTimeout(200);
  await shot('07-secureboot.png', () => { endTour(); seek(2100); select({ kind: 'event', id: (S.B.events.find(x => /verify shim/.test(x.name)) || {}).id }); });
  await page.selectOption('#profile', 'panic'); await page.waitForTimeout(200);
  await shot('08-panic.png', () => { seek(S.B.total); });
  await page.selectOption('#profile', 'secureboot'); await page.waitForTimeout(200);
  await page.click('#tabs button[data-v="chain"]');
  await shot('09-chain.png', () => {
    seek(S.B.total);
    const r = S.B.loads.find(x => /verify shim/.test(x.evName));
    select({ kind: 'load', id: r.id });
  });
  await page.click('#tabs button[data-v="timeline"]');
  await page.selectOption('#profile', 'uefi'); await page.waitForTimeout(150);
  console.log('  wrote shots to ' + SHOTS);

  await browser.close();
  console.log('\n' + (fail ? '\u001b[31m' : '\u001b[32m') + pass + ' passed, ' + fail + ' failed\u001b[0m');
  process.exit(fail ? 1 : 0);
})();
