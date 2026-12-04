/* DOM tests: jsdom loads the real index.html and we drive it.
   No layout engine, so this checks structure, wiring and derived state —
   the browser suite covers pixels. */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const errors = [];
const vc = new VirtualConsole();
vc.on('jsdomError', e => errors.push('jsdomError: ' + e.message));
vc.on('error', (...a) => errors.push('console.error: ' + a.join(' ')));

const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc, url: 'file:///x/index.html' });
const win = dom.window, doc = win.document;

let pass = 0, failn = 0;
const ok = (c, l, x) => { if (c) { pass++; console.log('  ok   ' + l); }
  else { failn++; console.log('  FAIL ' + l + (x !== undefined ? '\n         → ' + String(x).replace(/\n/g, '\n         ') : '')); } };
const section = s => console.log('\n\u001b[1m' + s + '\u001b[0m');
const q = s => doc.querySelector(s);
const qa = s => [...doc.querySelectorAll(s)];
const E = expr => win.eval(expr);

section('self-containment');
ok(!/<(script|link|img)[^>]+(src|href)=["']https?:/i.test(html), 'no external script, link or image');
ok(!/\bfetch\s*\(|XMLHttpRequest|WebSocket|import\s*\(/.test(html), 'no network calls in the source');
ok(errors.length === 0, 'no script errors on load', errors.join('\n'));
ok(html.length > 100000, 'index.html is the whole thing', html.length);

section('chrome');
ok(qa('#tabs button').length === 5, 'five tabs', qa('#tabs button').length);
ok(qa('.view').length === 5, 'five views');
ok(qa('#zoom button').length === 5, 'zoom presets', qa('#zoom button').length);
ok(qa('#tbtns button').length === 4, 'transport buttons');
ok(qa('#profile option').length === 8, 'eight machine profiles', qa('#profile option').length);
ok(qa('#scen .chip').length >= 8, 'guided tours listed', qa('#scen .chip').length);
ok(qa('#chips .chip').length >= 10, 'terminal command chips', qa('#chips .chip').length);
ok(qa('#logfilt .lf').length === 6, 'six log source filters', qa('#logfilt .lf').length);
ok(qa('#phasechips .pchip').length === 6, 'six phase chips', qa('#phasechips .pchip').length);
ok(!q('#playhead-static'), 'only one playhead exists');

section('timeline');
const bars = qa('#tlinner .bar');
ok(bars.length > 40, 'bars rendered', bars.length);
ok(qa('#tlinner .tlrow').length > 15, 'lane rows rendered', qa('#tlinner .tlrow').length);
ok(qa('#tlinner .tlname.ph').length === 6, 'phase header rows');
ok(qa('#ruler .t').length >= 5, 'ruler ticks', qa('#ruler .t').length);
ok(qa('#phases .pb').length === 6, 'phase bands', qa('#phases .pb').length);
ok(bars.every(b => /^\d/.test(b.style.left) && b.style.width), 'every bar is positioned');
ok(bars.every(b => b.dataset.id), 'every bar names its event');
ok(bars.every(b => b.title.includes('—')), 'every bar has a duration tooltip');
ok(qa('#tlinner .bar.fail').length === 0, 'a healthy boot has no failed bars');
ok(qa('#tlinner .bar.crit').length > 5, 'critical-path bars badged', qa('#tlinner .bar.crit').length);
// lane exclusivity, checked on the rendered DOM rather than the model
{
  const overlaps = [];
  for (const lane of qa('#tlinner .tllane')) {
    const list = [...lane.querySelectorAll('.bar')].map(b => {
      const e = E('S.B.events.find(x=>x.id==="' + b.dataset.id + '")');
      return [e.t0, e.t0 + e.dur, e.name];
    }).sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < list.length; i++)
      if (list[i][0] < list[i - 1][1] - 0.01) overlaps.push(list[i - 1][2] + ' / ' + list[i][2]);
  }
  ok(overlaps.length === 0, 'no two bars share a lane in time', overlaps.slice(0, 4).join('; '));
}

section('other views');
ok(qa('#memcol .mreg').length > 12, 'memory regions', qa('#memcol .mreg').length);
ok(qa('#memlegend .k').length >= 6, 'memory legend');
ok(qa('#unitwrap .urow').length > 20, 'unit rows', qa('#unitwrap .urow').length);
ok(qa('#unitgraph svg rect').length > 20, 'unit DAG nodes', qa('#unitgraph svg rect').length);
ok(qa('#unitgraph svg path.edge').length > 20, 'unit DAG edges', qa('#unitgraph svg path.edge').length);
ok(qa('#unitwrap .row-crit').length > 2, 'critical chain highlighted', qa('#unitwrap .row-crit').length);
ok(qa('#procwrap .prow').length > 25, 'process rows', qa('#procwrap .prow').length);
ok(qa('#procwrap .prow .tree').some(t => t.textContent.includes('└─')), 'process tree drawn');
ok(qa('#procwrap .prow.k-kthread').length > 3, 'kernel threads shown separately', qa('#procwrap .prow.k-kthread').length);

section('load chain');
ok(q('#v-chain'), 'the chain view exists');
ok(qa('#chainwrap .crow').length === E('S.B.loads.length'), 'one row per artifact',
  qa('#chainwrap .crow').length + '/' + E('S.B.loads.length'));
ok(qa('#chainwrap .crow')[0].children.length === 5, 'a row has five columns');
ok(qa('#chainwrap .cphase').length >= 4, 'the rows are grouped by phase', qa('#chainwrap .cphase').length);
ok(qa('#devrail .dcard').length === E('new Set(S.B.loads.map(r => r.dev)).size'),
  'one card per medium this boot actually read', qa('#devrail .dcard').length);
ok(q('#devrail .dsum').textContent.includes('verified'), 'the rail summarises what was verified');
ok(q('#devrail .dsum').textContent.includes('media'), 'and where it came from');
const ct = qa('#chainwrap .crow .ct').map(x => parseFloat(x.textContent));
ok(ct.every((v, i) => !i || ct[i - 1] <= v), 'rows read in time order');
ok(qa('#chainwrap .crow .cby .vyes').length >= 1, 'something in the chain really was verified');
E('seek(0)');
ok(qa('#chainwrap .crow.done').length === 0, 'nothing has been loaded at t=0');
E('seek(S.B.total)');
ok(qa('#chainwrap .crow.done').length === qa('#chainwrap .crow').length, 'everything is loaded at the end',
  qa('#chainwrap .crow.done').length + '/' + qa('#chainwrap .crow').length);
E('$("#devrail .dcard[data-dev=\\"esp\\"]").click()');
ok(E('S.chainDev') === 'esp', 'clicking a medium filters the table');
ok(qa('#chainwrap .crow.mute').length === E('S.B.loads.filter(r => r.dev !== "esp").length'),
  'everything from other media dims', qa('#chainwrap .crow.mute').length);
E('$("#devrail .dcard[data-dev=\\"esp\\"]").click()');
ok(E('S.chainDev') === null && qa('#chainwrap .crow.mute').length === 0, 'clicking it again clears the filter');
E('seek(S.B.total)');
const crow = qa('#chainwrap .crow')[3];
const crowName = crow.querySelector('.cart b').textContent;
crow.click();
ok(E('S.sel && S.sel.kind') === 'load', 'clicking a row selects that load');
ok(q('#inspbody').textContent.includes('comes from'), 'the inspector says where it came from');
ok(q('#inspbody').textContent.includes('lands at'), 'and where it landed');
ok(q('#inspbody').textContent.includes('Loaded by'), 'and who loaded it');
ok(q('#inspbody').textContent.includes(crowName), 'about the artifact the row named', crowName);
ok(q('#inspbody pre'), 'and a command to prove it on a real machine');
const evlink = q('#inspbody .seelink[data-ev]');
ok(!!evlink, 'the row links back to the timeline');
evlink.click();
ok(E('S.view') === 'timeline' && q('#tabs button[data-v="timeline"]').classList.contains('on'),
  'and following that link moves you there');
E('S.key="legacy"; rebuild(); seek(S.B.total)');
ok(!q('#devrail .dcard[data-dev="esp"]'), 'a BIOS boot offers no ESP to filter by');
ok(!!q('#devrail .dcard[data-dev="mbr"]') && !!q('#devrail .dcard[data-dev="gap"]'),
  'and offers the MBR and the post-MBR gap instead');
E('S.key="luks"; rebuild(); seek(S.B.total)');
ok(!!q('#devrail .dcard[data-dev="luks"]'), 'an encrypted boot offers the LUKS container');
E('S.key="uefi"; rebuild(); seek(S.B.total)');

section('playhead drives everything');
E('seek(0)');
ok(qa('#tlinner .bar.done').length === 0, 'nothing is done at t=0');
ok(qa('#log .ln').length <= 2, 'the log has barely started at t=0', qa('#log .ln').length);
ok(qa('#procwrap .prow[style*="display: none"]').length === qa('#procwrap .prow').length, 'no processes at t=0');
ok(q('#procempty') && q('#procempty').style.display !== 'none', 'an empty process pane explains why');
ok(q('#procempty').textContent.includes('swapper'), 'and names the first process');
E('seek(S.B.total)');
ok(qa('#tlinner .bar.done').length === bars.length, 'everything is done at the end',
  qa('#tlinner .bar.done').length + '/' + bars.length);
ok(qa('#log .ln').length > 60, 'the whole log has streamed in', qa('#log .ln').length);
ok(qa('#procwrap .prow[style*="display: none"]').length === 0, 'every process exists at the end');
ok(q('#procempty').style.display === 'none', 'the empty-process hint hides once there are processes');
ok(q('#clock').textContent.trim().startsWith((E('S.B.total / 1000')).toFixed(3)), 'the clock reads the total', q('#clock').textContent);
E('seek(S.B.total / 2)');
const mid = qa('#tlinner .bar.done').length;
ok(mid > 0 && mid < bars.length, 'halfway through, some bars are done', mid + '/' + bars.length);
ok(qa('#tlinner .bar.live').length >= 1, 'something is running at the midpoint', qa('#tlinner .bar.live').length);
E('seek(0)');
ok(qa('#log .ln').length <= 2, 'scrubbing back clears the log', qa('#log .ln').length);

section('inspector');
E('select({kind:"event", id: S.B.events.find(x=>x.name==="ExitBootServices()").id}); seek(0)');
ok(q('#inspbody h3').textContent === 'ExitBootServices()', 'inspector titles the event');
ok(q('#inspbody').textContent.includes('not started'), 'inspector knows it has not happened yet');
E('seek(S.B.total)');
ok(q('#inspbody').textContent.includes('complete'), 'inspector follows the playhead');
E('seek(2415)');
ok(q('#inspbody').textContent.includes('running now') || q('#inspbody').textContent.includes('complete'),
  'inspector marks it live at its own start time');
ok(qa('#inspbody .structs').length === 1, 'structures block');
ok(qa('#inspbody pre').length >= 1, 'a real-machine snippet');
ok(q('#inspbody .why').textContent.length > 60, 'the why paragraph has substance');
ok(qa('#inspbody .tagline').length >= 1, 'path badges rendered', qa('#inspbody .tagline').length);
{
  const links = qa('#inspbody .seelink');
  ok(links.length > 0, 'see-also links', links.length);
  ok(links.every(a => E('!!S.B.events.find(x=>x.id==="' + a.dataset.id + '")')), 'every see-also resolves');
}
E('select({kind:"mem", id: S.B.mem.find(r=>/zero page/i.test(r.label)).from + "-" + S.B.mem.find(r=>/zero page/i.test(r.label)).label})');
ok(q('#inspbody h3').textContent.includes('zero page'), 'memory region inspects', q('#inspbody h3').textContent);
ok(q('#inspbody').textContent.includes('0x00010000'), 'and shows its real address');
E('select({kind:"unit", id:"systemd-udevd.service"})');
ok(q('#inspbody h3').textContent === 'systemd-udevd.service', 'unit inspects');
ok(qa('#inspbody .seelink').length >= 0 && q('#inspbody').textContent.includes('Requires'), 'unit shows its deps');
E('select({kind:"proc", id:1})');
ok(q('#inspbody h3').textContent.match(/systemd|init/), 'PID 1 inspects', q('#inspbody h3').textContent);
ok(q('#inspbody').textContent.includes('Attempted to kill init'), 'PID 1 lesson present');
E('select({kind:"proc", id:2})');
ok(q('#inspbody').textContent.includes('kthreadd') || q('#inspbody').textContent.includes('brackets'), 'kthread lesson present');
E('select(null)');
ok(q('#inspbody .empty'), 'deselecting restores the placeholder');

section('terminal');
E('seek(S.B.total); $("#term").innerHTML = ""');
const term = () => q('#term').textContent;
const run = c => { win.runLine(c); return term(); };
E('$("#term").innerHTML = ""');
ok(run('dmesg').includes('[0.000000]'), 'dmesg starts at zero');
ok(run('dmesg').toLowerCase().includes('restarts'), 'dmesg explains the clock');
ok(run('systemd-analyze time').includes('firmware'), 'analyze time');
ok(run('systemd-analyze blame').includes('.service'), 'analyze blame');
ok(run('systemd-analyze critical-chain').includes('graphical.target'), 'analyze critical-chain');
ok(run('systemctl list-units').includes('loaded'), 'systemctl list-units');
ok(run('systemctl status systemd-udevd').includes('Active:'), 'systemctl status');
ok(run('systemctl show systemd-udevd').includes('After='), 'systemctl show');
ok(run('systemctl cat local-fs.target').includes('[Unit]'), 'systemctl cat');
ok(run('efibootmgr -v').includes('BootOrder'), 'efibootmgr');
ok(run('mokutil --sb-state').includes('SecureBoot'), 'mokutil');
ok(run('lsinitrd').includes('initrd.img'), 'lsinitrd');
ok(run('cat /proc/cmdline').includes('root='), 'cmdline');
ok(run('cat /proc/iomem').includes('00010000'), 'iomem');
ok(run('lsmem').includes('online'), 'lsmem');
ok(run('lsblk').includes('nvme'), 'lsblk');
ok(run('blkid').includes('UUID'), 'blkid');
ok(run('udevadm info').includes('ID_FS_UUID'), 'udevadm');
ok(run('ps').includes('kthreadd'), 'ps');
ok(run('pstree').includes('systemd(1)'), 'pstree');
ok(run('pstree').includes('[kthreadd](2)'), 'pstree separates the kernel threads');
ok(run('ps -ef').includes('kthreadd') || run('ps').includes('kthreadd'), 'ps shows kthreadd');
ok(run('uptime').includes('load average'), 'uptime');
ok(run('help').includes('critical-chain'), 'help');
ok(run('nosuchcmd').includes('command not found'), 'unknown command');
ok(run('systemctl bogus').includes('Unknown verb'), 'unknown verb');
ok(run('cat /nope').includes('No such file'), 'missing file');
ok(run('cryptsetup status').includes('LUKS') || run('cryptsetup status').includes('No LUKS'), 'cryptsetup');
ok(run('chain').includes('ARTIFACT'), 'chain prints the table');
ok(run('chain').includes('reset vector') || run('chain').includes('SPI flash'), 'chain names the media');
ok(run('chain').includes('verified'), 'chain counts what was verified');
ok(run('chain esp').includes('shim') || run('chain esp').includes('GRUB'), 'chain filters by medium');
ok(run('chain nosuchmedia').includes('no artifacts'), 'chain rejects an unknown medium');
ok(run('findmnt').includes('/boot/efi'), 'findmnt');
ok(run('findmnt').includes('fstab'), 'findmnt explains where mounts come from');
ok(run('findmnt -t vfat').includes('vfat'), 'findmnt -t filters by type');
ok(run('findmnt -t nonsense').includes('no mount'), 'findmnt -t with no match says so');
ok(run('cat /etc/fstab').includes('errors=remount-ro'), 'cat /etc/fstab');
ok(run('file /boot/vmlinuz-6.11.0-14-generic').includes('bzImage'), 'file on the kernel');
ok(run('file /sbin/init').includes('symbolic link'), 'file on /sbin/init');
ok(run('file /nope').includes('No such file'), 'file on a missing path');
ok(run('lsblk -f').includes('crypto_LUKS') || run('lsblk -f').includes('ext4'), 'lsblk -f shows the layering');

section('terminal follows the playhead');
E('seek(0); $("#term").innerHTML = ""');
ok(run('ps').includes('PID TTY TIME CMD'), 'ps is empty at t=0', term().slice(0, 60));
ok(run('systemctl list-units').includes('no units'), 'nothing is active at t=0');
E('seek(S.B.total); $("#term").innerHTML = ""');
ok(run('ps').includes('gdm') || run('ps').includes('login'), 'ps is full at the end');
ok(!run('systemctl list-units').includes('no units'), 'units are active at the end');

section('profiles');
for (const k of Object.keys(E('PROFILES'))) {
  errors.length = 0;
  E('S.key=' + JSON.stringify(k) + '; rebuild(); seek(S.B.total)');
  const n = qa('#tlinner .bar').length;
  ok(n > 20, k + ' renders', n);
  ok(errors.length === 0, k + ' is error-free', errors.join(' | '));
  ok(qa('#phases .pb').length >= 3, k + ' has phases');
  ok(q('#clock').textContent.includes((E('S.B.total/1000')).toFixed(3)), k + ' clock matches its model');
}
E('S.key="panic"; rebuild(); seek(S.B.total)');
ok(qa('#tlinner .bar.fail').length >= 1, 'the panic profile shows a failed bar', qa('#tlinner .bar.fail').length);
ok(q('#unitwrap').textContent.includes('never started'), 'the panic profile has no units');
E('$("#term").innerHTML=""; runLine("systemd-analyze")');
ok(term().includes('never started'), 'analyze refuses on a panicked machine', term().slice(0, 70));
E('S.key="emergency"; rebuild(); seek(S.B.total)');
ok(qa('#tlinner .bar.fail').length >= 1, 'emergency shows the timeout');
ok(E('S.B.total') > 90000, 'emergency really stalls', E('S.B.total'));
E('$("#term").innerHTML=""; runLine("systemctl list-jobs")');
E('seek(5000); $("#term").innerHTML=""; runLine("systemctl list-jobs")');
ok(term().includes('90-second') || term().includes('running'), 'list-jobs names the hang');
E('S.key="legacy"; rebuild(); seek(S.B.total)');
E('$("#term").innerHTML=""; runLine("efibootmgr -v")');
ok(term().includes('no /sys/firmware/efi'), 'efibootmgr knows BIOS has no efivars');
E('S.key="uefi"; rebuild(); seek(0)');

section('tours');
{
  const tours = E('TOURS.map(t=>t.id)');
  ok(tours.length >= 8, 'tours defined', tours.length);
  for (const id of tours) {
    errors.length = 0;
    E('startTour(' + JSON.stringify(id) + ')');
    const n = E('TOURS.find(t=>t.id===' + JSON.stringify(id) + ').steps.length');
    for (let i = 0; i < n; i++) E('tourStep()');
    ok(errors.length === 0, 'tour "' + id + '" runs clean', errors.join(' | '));
    ok(n >= 3, 'tour "' + id + '" has steps', n);
  }
  E('endTour()');
  ok(!q('#scenbar').classList.contains('on'), 'ending a tour hides the bar');
  const chainTour = E('TOURS.find(t=>t.id==="chain")');
  ok(!!chainTour, 'the load-chain tour exists');
  ok(chainTour && chainTour.steps.some(s => s.view === 'chain'), 'it opens the chain tab');
  ok(chainTour && chainTour.steps.filter(s => s.load).length >= 6, 'and walks real rows',
    chainTour && chainTour.steps.filter(s => s.load).length);
  ok(chainTour && chainTour.steps.some(s => s.profile === 'legacy') &&
     chainTour.steps.some(s => s.profile === 'secureboot'), 'it compares firmwares and Secure Boot');
  // every load: step must select a row that exists in the profile it runs in
  E('S.key="uefi"; rebuild()');
  E('startTour("chain")');
  const missing = [];
  for (let i = 0; i < chainTour.steps.length; i++) {
    const shown = E('S.step');                       // startTour already advanced
    const st = chainTour.steps[shown];
    if (st && st.load) {
      const expr = '!!S.sel && S.sel.kind === "load" && S.B.loads.some(r => r.id === S.sel.id && r.evName === ' +
        JSON.stringify(st.load) + ')';
      if (!E(expr)) missing.push(st.load + '@' + E('S.key'));
    }
    E('tourStep()');
  }
  E('endTour()');
  ok(missing.length === 0, 'every load step of the tour selects a row', missing.slice(0, 4).join('; '));
  E('S.key="uefi"; rebuild(); seek(0)');
}

section('interaction');
E('$("#btn-play").click()');
ok(E('S.playing') === true, 'play starts');
E('$("#btn-play").click()');
ok(E('S.playing') === false, 'play stops');
E('seek(0); $("#btn-fwd").click()');
ok(E('S.t') > 0, 'step forward moves', E('S.t'));
ok(q('#inspbody h3'), 'stepping selects something');
E('$("#btn-back").click()');
ok(E('S.t') >= 0, 'step back does not go negative', E('S.t'));
E('$("#btn-rewind").click()');
ok(E('S.t') === 0, 'rewind zeroes the clock');
E('$("#zoom button[data-z=\\"20\\"]").click()');
ok(E('S.viewEnd') < E('S.B.total / 2'), 'zoom narrows the window', E('S.viewEnd'));
ok(q('#tlinner').style.width.includes('%'), 'zoom widens the canvas', q('#tlinner').style.width);
E('$("#zoom button[data-z=\\"1\\"]").click()');
ok(E('S.viewEnd') === E('S.B.total'), 'all shows the whole span');
for (const v of ['memory', 'units', 'procs', 'timeline']) {
  E('$("#tabs button[data-v=\\"' + v + '\\"]").click()');
  ok(q('#v-' + v).classList.contains('on'), v + ' tab activates');
  ok(qa('.view.on').length === 1, v + ': exactly one view is on', qa('.view.on').length);
}
E('seek(S.B.total)');
const allLines = qa('#log .ln').length;
E('$("#logfilt .lf[data-src=\\"kern\\"]").click()');
const kernless = qa('#log .ln').length;
ok(kernless < allLines, 'filtering the log removes lines', kernless + ' < ' + allLines);
E('$("#logfilt .lf[data-src=\\"kern\\"]").click()');
ok(qa('#log .ln').length === allLines, 'unfiltering restores them', qa('#log .ln').length + ' vs ' + allLines);
E('[...document.querySelectorAll("#logfilt .lf")].forEach(b => b.click())');
ok(qa('#log .ln').length === 0, 'turning every source off empties the log', qa('#log .ln').length);
E('[...document.querySelectorAll("#logfilt .lf")].forEach(b => b.click())');
ok(qa('#log .ln').length === allLines, 'and turning them back on refills it', qa('#log .ln').length);
E('S.key="luks"; rebuild(); seek(S.B.total)');
ok(qa('#log .ln').length === E('S.logs.filter(L=>L.at<=S.t).length'),
  'switching profiles does not leave the old log behind', qa('#log .ln').length + ' vs ' + E('S.logs.filter(L=>L.at<=S.t).length'));
E('S.key="uefi"; rebuild(); seek(S.B.total)');
E('$("#btn-help").click()');
ok(q('#modal').classList.contains('on') && q('#modalbox').textContent.includes('simplified'), 'help opens');
E('$("#modal").click()');

section('helpers');
ok(E('fmt(950)') === '950ms', 'fmt ms', E('fmt(950)'));
ok(E('fmt(1500)') === '1.500s', 'fmt s', E('fmt(1500)'));
ok(E('human(0x100000)') === '1.0 MiB', 'human MiB', E('human(0x100000)'));
ok(E('human(0x40000000)') === '1.0 GiB', 'human GiB', E('human(0x40000000)'));
ok(E('hex(0x10000)') === '0x00010000', 'hex pads', E('hex(0x10000)'));
ok(E('esc("<b>&")') === '&lt;b&gt;&amp;', 'esc escapes', E('esc("<b>&")'));
ok(E('md("`x`")').includes('<code'), 'md formats code');
ok(E('niceStep(650)') === 1000, 'niceStep rounds up', E('niceStep(650)'));
ok(E('bootEnd()') > 0, 'bootEnd is positive');

console.log('\n' + (failn ? '\u001b[31m' : '\u001b[32m') + pass + ' passed, ' + failn + ' failed\u001b[0m');
process.exit(failn ? 1 : 0);
