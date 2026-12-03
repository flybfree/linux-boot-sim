/* ==========================================================================
   boot/lab — the diagnostic shell.
   Every command reads the live model at the current playhead position, so
   `ps` at 4 s and `ps` at 6 s genuinely disagree. That is the point.
   ========================================================================== */

const T_HIST = []; let histIdx = 0;
function out(html, cls) {
  const box = $('#term');
  const d = document.createElement('span');
  d.className = 'ln' + (cls ? ' ' + cls : '');
  d.innerHTML = html;
  box.appendChild(d);
  box.scrollTop = box.scrollHeight;
}
function outLines(lines) { for (const l of lines) out(esc(l)); }

function runLine(line) {
  const raw = line.trim();
  out('<span class="ps1">root@thinkpad:<span class="p">~</span>#</span> ' + esc(raw));
  if (!raw) return;
  T_HIST.push(raw); histIdx = T_HIST.length;
  const [cmd, ...args] = raw.split(/\s+/);
  const rest = args.join(' ');
  const F = CMDS[cmd];
  if (!F) { out('bash: ' + esc(cmd) + ': command not found — try <span class="c-ok">help</span>', 'c-err'); return; }
  try { F(args, rest); }
  catch (err) { out(esc(cmd) + ': ' + err.message, 'c-err'); }
}

const CMDS = {};

CMDS.help = () => {
  out('<span class="c-hdr">The shell reads the simulation at the current playhead.</span> Run the same command before and after a stage completes and the answer changes.', 'c-dim');
  const rows = [
    ['dmesg', 'kernel log — note the timestamps restart at zero'],
    ['journalctl -b', 'everything, all sources, this boot'],
    ['systemd-analyze', 'the four-bucket summary'],
    ['systemd-analyze blame', 'slowest units (not the same as the critical chain)'],
    ['systemd-analyze critical-chain', 'the units that actually gate the target'],
    ['systemctl list-units', 'units started so far'],
    ['systemctl status &lt;unit&gt;', 'one unit, with its real dependencies'],
    ['systemctl list-jobs', 'what is blocking the boot right now'],
    ['efibootmgr -v', 'the NVRAM boot entries (UEFI only)'],
    ['mokutil --sb-state', 'is Secure Boot on?'],
    ['lsinitrd', 'what is inside the initramfs'],
    ['cat /proc/cmdline', 'the kernel command line GRUB built'],
    ['cat /proc/iomem', 'the physical address map'],
    ['lsmem', 'memory blocks the kernel accepted'],
    ['lsblk / blkid', 'block devices and their UUIDs'],
    ['cryptsetup status', 'dm-crypt state (encrypted profile)'],
    ['udevadm info', 'what udev learned about a device'],
    ['ps / pstree', 'the process tree as it grows'],
    ['reboot', 'start the whole thing again'],
  ];
  for (const [c, d] of rows) out('  <span class="c-ok">' + c.padEnd(30) + '</span><span class="c-dim">' + d + '</span>');
  out('<span class="c-dim">The timeline is the spine: Space plays, ←/→ step, and clicking any bar explains it.</span>');
};

CMDS.clear = () => { $('#term').innerHTML = ''; };

/* ---------------- dmesg: the clock lesson ---------------- */
CMDS.dmesg = args => {
  const B = S.B, ep = B.times.kernelEpoch;
  const lines = S.logs.filter(L => L.src === 'kern' && L.at <= S.t)
    .map(L => '[' + (Math.max(0, L.at - ep) / 1000).toFixed(6) + '] ' + L.text);
  if (!lines.length) { out('(nothing yet — the kernel has not started logging)', 'c-dim'); return; }
  if (args.includes('-T')) { outLines(lines.map(l => l.replace(/^\[[\d.]+\]/, '[Dec 03 09:14:22]'))); return; }
  outLines(lines);
  out('<span class="c-dim"># ' + lines.length + ' lines. The first is [0.000000] — but this machine has been', 'c-dim');
  out('# running for ' + (S.t / 1000).toFixed(3) + ' s. The kernel clock restarts in start_kernel(), so the', 'c-dim');
  out('# ' + (ep / 1000).toFixed(3) + ' s of firmware and bootloader before it is invisible here.</span>', 'c-dim');
  out('<span class="c-dim"># Recover it with: systemd-analyze time</span>', 'c-dim');
};

CMDS.journalctl = args => {
  const B = S.B;
  let lines = S.logs.filter(L => L.at <= S.t);
  const um = args.find(a => a.startsWith('-u=')) || (args[1] === '-u' ? args[2] : null);
  if (um) lines = lines.filter(L => L.text.includes(um.replace(/\.service$/, '')));
  if (!lines.length) { out('-- No entries --', 'c-dim'); return; }
  for (const L of lines)
    out('<span class="c-dim">[' + (L.at / 1000).toFixed(6) + ']</span> <span class="' + L.cls + '">' + esc(L.text) + '</span>');
};

/* ---------------- systemd-analyze ---------------- */
CMDS['systemd-analyze'] = (args, rest) => {
  const B = S.B, T = B.times;
  const sub = args[0];
  if (B.phaseStart.systemd === undefined) {
    out('Failed to parse /run/systemd/…: systemd never started.', 'c-err');
    out('<span class="c-dim">The kernel panicked before PID 1 ran. Try <span class="c-ok">dmesg</span> instead.</span>', 'c-dim');
    return;
  }
  if (!sub || sub === 'time') {
    out('Startup finished in ' + fmt(T.firmware) + ' (firmware) + ' + fmt(T.loader) + ' (loader) + ' +
        fmt(T.kernel) + ' (kernel) + ' + fmt(T.userspace) + ' (userspace) = ' + fmt(T.total));
    if (!sub) out('graphical.target reached after ' + fmt(T.userspace) + ' in userspace.');
    if (sub === 'time') {
      out('        Firmware: ' + fmt(T.firmware));
      out('          Loader: ' + fmt(T.loader));
      out('          Kernel: ' + fmt(T.kernel));
      out('       Userspace: ' + fmt(T.userspace));
      out('           Total: ' + fmt(T.total));
      out('<span class="c-dim"># Four numbers, three clocks. Firmware and loader time are recovered from EFI</span>', 'c-dim');
      out('<span class="c-dim"># variables (LoaderFirmwareTime/LoaderLoaderTime) or by comparing the RTC to</span>', 'c-dim');
      out('<span class="c-dim"># the kernel clock — dmesg alone can never give you the first two.</span>', 'c-dim');
    }
    return;
  }
  if (sub === 'blame') {
    const us = B.units.filter(u => !u.dup && u.t <= S.t).sort((a, b) => b.dur - a.dur);
    if (!us.length) { out('(no units have started yet)', 'c-dim'); return; }
    for (const u of us.slice(0, 14)) out(fmt(u.dur).padStart(9) + ' ' + esc(u.id) + (u.failed ? ' <span class="c-err">FAILED</span>' : ''));
    out('<span class="c-dim"># Sorted by duration. Duration is not importance — see critical-chain.</span>', 'c-dim');
    return;
  }
  if (sub === 'critical-chain') {
    const target = args[1] || (B.profile.fail === 'emergency' ? 'emergency.target' : 'graphical.target');
    const byId = {}; for (const u of B.units) if (!u.dup) byId[u.id] = u;
    if (!byId[target]) { out('Unit ' + target + ' not found.', 'c-err'); return; }
    const chain = critChain();
    let i = 0;
    for (const id of chain) {
      const u = byId[id];
      out(' ' + '└─'.repeat(1) + ' '.repeat(i * 2) + esc(id) + ' (' + u.kind + ') <span class="c-dim">' + fmt(u.dur) + '</span>' + (u.failed ? ' <span class="c-err">FAILED</span>' : ''));
      i++;
    }
    out('<span class="c-dim"># This path is what actually gates ' + esc(target) + '. A slow unit that is not</span>', 'c-dim');
    out('<span class="c-dim"># on it costs you nothing — optimising it is wasted effort.</span>', 'c-dim');
    return;
  }
  out('Unknown verb "' + esc(sub) + '". Try time, blame or critical-chain.', 'c-err');
};

/* ---------------- firmware ---------------- */
CMDS.efibootmgr = (args, rest) => {
  const P = S.B.profile;
  if (P.fw !== 'uefi') {
    out('Could not prepare Boot variable: Read-only file system', 'c-err');
    out('<span class="c-dim"># …because there is no /sys/firmware/efi at all on a BIOS system.</span>', 'c-dim');
    out('<span class="c-dim"># This machine booted through the legacy MBR path. Check with:</span>', 'c-dim');
    out('<span class="c-dim">#   [ -d /sys/firmware/efi ] && echo UEFI || echo BIOS</span>', 'c-dim');
    return;
  }
  const sb = P.sb;
  out('BootCurrent: 0001');
  out('Timeout: ' + (P.menuHold ? P.menuHold / 1000 : 0) + ' seconds');
  out('BootOrder: 0001,0000,2001,2002');
  out('Boot0001* ubuntu\tHD(1,GPT,3f2a…)/File(\\EFI\\ubuntu\\' + (sb ? 'shimx64' : 'grubx64') + '.efi)');
  out('Boot0000* Windows Boot Manager\tHD(1,GPT,3f2a…)/File(\\EFI\\Microsoft\\Boot\\bootmgfw.efi)');
  out('Boot2001* EFI USB Device\tRC');
  out('Boot2002* EFI DVD/CDROM\tRC');
  out('<span class="c-dim"># These are UEFI NVRAM variables. A CMOS clear rewrites them from</span>', 'c-dim');
  out('<span class="c-dim"># factory defaults — which is why "it boots Windows after a BIOS reset"</span>', 'c-dim');
  out('<span class="c-dim"># and "it only boots if the USB stick is in" are both BootOrder problems.</span>', 'c-dim');
  if (sb) out('<span class="c-dim"># Secure Boot is on, so Boot0001 points at shimx64.efi, not grubx64.efi.</span>', 'c-dim');
};

CMDS.mokutil = (args, rest) => {
  if (S.B.profile.fw !== 'uefi') { out('Failed to read MokListRT: No such file or directory', 'c-err'); return; }
  if (rest.includes('--sb-state')) {
    out(S.B.profile.sb ? 'SecureBoot enabled' : 'SecureBoot disabled', S.B.profile.sb ? 'c-ok' : 'c-warn');
    out('SetupMode: ' + (S.B.profile.sb ? 'User' : 'Setup'));
  } else out('Usage: mokutil --sb-state | -l | --import <cert>', 'c-dim');
};

/* ---------------- initramfs ---------------- */
CMDS.lsinitrd = () => {
  const P = S.B.profile;
  if (P.noInitrd) {
    out("lsinitrd: can't open /boot/initrd.img-6.11.0-14-generic: No such file or directory", 'c-err');
    out('<span class="c-dim"># That is the bug. vmlinuz is there, initrd.img is not — a package install</span>', 'c-dim');
    out('<span class="c-dim"># died between writing the two files. Compare them:</span>', 'c-dim');
    outLines(['$ ls -l /boot', '  -rw-r--r-- 1 root root  9.4M vmlinuz-6.11.0-14-generic',
              '  -rw-r--r-- 1 root root     0 initrd.img-6.11.0-14-generic   <- zero length']);
    return;
  }
  out('Image: /boot/initrd.img-6.11.0-14-generic: 34 MiB');
  const files = ['drwxr-xr-x    0 root root  0 usr/lib/modules/6.11.0-14-generic',
                 '-rw-r--r--    0 root root  1.2M usr/lib/modules/…/drivers/nvme/host/nvme.ko',
                 '-rw-r--r--    0 root root  512k usr/lib/modules/…/drivers/md/raid456.ko',
                 '-rwxr-xr-x    0 root root  1.1M usr/bin/busybox'];
  if (P.root === 'luks') files.splice(2, 0, '-rwxr-xr-x    0 root root  380k usr/bin/cryptsetup',
                                      '-rw-r--r--    0 root root  240k usr/lib/…/crypto/dm-crypt.ko');
  if (P.lvm) files.push('-rwxr-xr-x    0 root root  890k usr/bin/lvm');
  if (P.root === 'nfs') files.push('-rw-r--r--    0 root root  180k usr/lib/…/net/iscsi/iscsi_tcp.ko',
                                   '-rwxr-xr-x    0 root root  210k usr/sbin/iscsistart',
                                   '-rw-r--r--    0 root root   90k usr/lib/…/drivers/net/ethernet/intel/igc/igc.ko');
  outLines(files);
  out('<span class="c-dim"># An initramfs is a directory tree, not a disk image. Missing driver?</span>', 'c-dim');
  out('<span class="c-dim"># Add it to /etc/dracut.conf.d/ and rebuild: dracut -f --regenerate-all</span>', 'c-dim');
};

/* ---------------- systemd ---------------- */
CMDS.systemctl = (args, rest) => {
  const B = S.B;
  if (B.phaseStart.systemd === undefined) { out('System has not been booted with systemd as init system (PID 1). Can\'t operate.', 'c-err'); return; }
  const verb = args[0];
  if (verb === 'get-default') { out(B.profile.headless ? 'multi-user.target' : 'graphical.target'); return; }
  if (verb === 'list-units') {
    const us = B.units.filter(u => !u.dup && u.t + u.dur <= S.t);
    if (!us.length) { out('(no units are active yet)', 'c-dim'); return; }
    out('  UNIT' + ' '.repeat(38) + 'LOAD   ACTIVE   SUB    JOB');
    for (const u of us)
      out('  ' + u.id.slice(0, 44).padEnd(44) + 'loaded ' +
          (u.failed ? ' <span class="c-err">failed </span>' : 'active ') + ' ' +
          (u.kind === 'target' ? 'active' : u.kind === 'socket' ? 'listening' : u.kind === 'mount' ? 'mounted' : 'running') + '  -');
    out('<span class="c-dim"># ' + us.length + ' units loaded. Only those finished by t=' + (S.t / 1000).toFixed(3) + 's are listed.</span>', 'c-dim');
    return;
  }
  if (verb === 'list-jobs') {
    const pend = B.units.filter(u => !u.dup && u.t <= S.t && u.t + u.dur > S.t);
    if (!pend.length) { out('No jobs are listed.', 'c-dim'); return; }
    out('  JOB UNIT' + ' '.repeat(40) + 'TYPE  STATE');
    pend.forEach((u, i) => out('  ' + String(i + 1).padStart(3) + ' ' + u.id.slice(0, 44).padEnd(44) + 'start  <span class="c-warn">running</span>'));
    if (pend.some(u => u.kind === 'device'))
      out('<span class="c-warn"># A device job that will never complete. This is the 90-second hang.</span>');
    return;
  }
  if (verb === 'status' || verb === 'cat' || verb === 'show') {
    const arg = args[1] || '';
    const STEM = id => id.replace(/\.(service|target|mount|socket|device|timer|path)$/, '');
    const name = STEM(arg);
    const u = B.units.find(x => !x.dup && (x.id === arg || STEM(x.id) === name));
    if (!u) { out('Unit ' + esc(args[1] || '') + ' could not be found.', 'c-err'); return; }
    if (verb === 'show') {
      out('Requires=' + u.deps.filter(d => /target|\.service/.test(d)).join(' '));
      out('Wants=' + u.deps.filter(d => /socket|device/.test(d)).join(' '));
      out('After=' + u.deps.join(' '));
      out('<span class="c-dim"># Ordering (After) and requirement (Requires/Wants) are orthogonal.</span>', 'c-dim');
      return;
    }
    if (verb === 'cat') {
      out('# /usr/lib/systemd/system/' + u.id);
      out('[Unit]');
      for (const d of u.deps) out((/target/.test(d) ? 'Requires=' : 'Wants=') + d);
      out('After=' + u.deps.join(' '));
      out('[Service]'); out('Type=' + (u.kind === 'mount' ? 'oneshot' : /settle|fsck|sysctl|tmpfiles|kmod/.test(u.id) ? 'oneshot' : 'notify'));
      out('ExecStart=/usr/lib/systemd/systemd-' + name);
      out('[Install]'); out('WantedBy=multi-user.target');
      return;
    }
    const done = u.t + u.dur <= S.t, live = u.t <= S.t && u.t + u.dur > S.t;
    out('● ' + esc(u.id) + ' - ' + esc(prettyUnit(u)));
    out('     Loaded: loaded (/usr/lib/systemd/system/' + u.id + '; enabled; preset: enabled)');
    out('     Active: ' + (u.failed ? '<span class="c-err">failed</span>' : live ? '<span class="c-warn">activating</span>' : done ? '<span class="c-ok">active (running)</span>' : 'inactive') +
      ' since ' + (u.t / 1000).toFixed(3) + 's ago; ' + (done ? fmt(u.dur) : 'now') + ' ago');
    out('   Main PID: ' + (procFor(u) || '-') + ' (' + (u.id.split('.')[0]) + ')');
    out('      Jobs: ' + (live ? '1 (start running)' : '0'));
    if (u.failed) out('   Condition: start request repeated too quickly / device never appeared');
    return;
  }
  out('Unknown verb "' + esc(verb || '') + '". Try list-units, status, show, cat, get-default, list-jobs.', 'c-err');
};
function prettyUnit(u) {
  return { target: 'Target', mount: 'Mount Point', socket: 'Socket', device: 'Device' }[u.kind] ||
    (u.id.split('.')[0].replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase()));
}
function procFor(u) {
  const base = u.id.split('.')[0].replace(/\\\\x2d/g, '-');
  const p = S.B.procs.find(x => x.name.replace(/ /g, '-').startsWith(base.slice(0, 8)));
  return p ? p.pid : null;
}

/* ---------------- memory & devices ---------------- */
CMDS.cat = (args, rest) => {
  const f = (args[0] || '').replace(/^\/+/, '');
  const P = S.B.profile;
  if (f === 'proc/cmdline') {
    out('BOOT_IMAGE=/vmlinuz-6.11.0-14-generic root=UUID=3f2a1c8e-9b47-4a1e-8f2d-0c5b7e9a1d43 ro quiet splash' +
        (P.root === 'luks' ? ' cryptdevice=UUID=abcd:nvme0n1p3 root=/dev/mapper/cryptroot' : '') +
        (P.root === 'nfs' ? ' ip=dhcp root=/dev/nbd0 rw' : '') +
        (P.sb ? '' : '') + '\n');
    out('<span class="c-dim"># GRUB assembled this from grub.cfg. Press `e` at the menu to edit it —</span>', 'c-dim');
    out('<span class="c-dim"># add systemd.unit=rescue.target or init=/bin/sh to rescue almost anything.</span>', 'c-dim');
    return;
  }
  if (f === 'proc/iomem') {
    for (const r of [...S.B.mem].sort((a, b) => a.from - b.from))
      if (r.since <= S.t) out(r.from.toString(16).padStart(8, '0') + '-' + r.to.toString(16).padStart(8, '0') +
        ' : ' + r.label.toLowerCase());
    return;
  }
  if (f === 'proc/mdstat') {
    if (!P.raid) { out('Personalities : [linear] [multipath]'); out('unused devices: <none>'); return; }
    out('md0 : active raid1 nvme0n1p5[0] nvme1n1p2[1]');
    out('      937254912 blocks [2/2] [UU]');
    return;
  }
  if (f === 'sys/firmware/efi/efivars') { out('No such file or directory', 'c-err'); return; }
  out('cat: /' + esc(f) + ': No such file or directory — try /proc/cmdline, /proc/iomem, /proc/mdstat', 'c-err');
};

CMDS.lsmem = () => {
  out('MEMORY DEVICE   SIZE  STATE  REMOVABLE  BLOCK');
  for (let i = 0; i < 4; i++)
    out('  ' + String(i).padStart(2) + '          8G  online no          ' + (i * 4) + '-' + (i * 4 + 3));
  out('RAM   online: 32G');
  out('      offline: 0');
  out('<span class="c-dim"># If this disagrees with the firmware, the e820/UEFI map handed to the kernel</span>', 'c-dim');
  out('<span class="c-dim"># in the zero page at 0x10000 was wrong. Check: dmesg | grep -i e820</span>', 'c-dim');
};

CMDS.lsblk = () => {
  const P = S.B.profile;
  out('NAME              MAJ:MIN   RM  SIZE  TYPE  MOUNTPOINTS');
  if (P.root === 'nfs') {
    out('sda                8:0     0   20G  disk  /');
    out('└─sda2             8:2     0   19G  part  /');
    out('<span class="c-dim"># TRAN=iscsi — this "disk" is a TCP session to 192.168.3.1:3260</span>', 'c-dim');
    return;
  }
  out('nvme0n1           259:0     0  1.9T  disk');
  out('├─nvme0n1p1       259:1     0  512M  part  /boot/efi');
  out('├─nvme0n1p2       259:2     0  1.0G  part  /boot');
  if (P.root === 'luks') {
    out('└─nvme0n1p3       259:3     0  1.9T  crypt /');
    out('  └─cryptroot   253:0     0  1.9T  lvm   /');
    out('    └─vg0-root  253:1     0  1.8T  lvm   /');
  } else {
    out('└─nvme0n1p3       259:3     0  1.9T  part  /');
  }
};

CMDS.blkid = () => {
  outLines([
    '/dev/nvme0n1p1: UUID="1B2F-0A4C" BLOCK_SIZE="512" TYPE="vfat" PARTUUID="a11b22c3-01"',
    '/dev/nvme0n1p2: UUID="9c1f2e3a-1111-2222-3333-444455556666" BLOCK_SIZE="4096" TYPE="ext4" PARTUUID="a11b22c3-02"',
    '/dev/nvme0n1p3: UUID="3f2a1c8e-9b47-4a1e-8f2d-0c5b7e9a1d43" BLOCK_SIZE="4096" TYPE="ext4" PARTUUID="a11b22c3-03"',
  ]);
  out('<span class="c-dim"># root=UUID=… is resolved by udev creating /dev/disk/by-uuid/3f2a…</span>', 'c-dim');
  out('<span class="c-dim"># Never use root=/dev/sda3: names are assigned in probe order, not stable.</span>', 'c-dim');
};

CMDS.cryptsetup = (args, rest) => {
  if (S.B.profile.root !== 'luks') { out('No LUKS devices found on this profile — pick "Encrypted root".', 'c-dim'); return; }
  const opened = S.t >= (S.B.T.luks + 1250);
  if (rest.includes('status')) {
    if (!opened) { out('/dev/mapper/cryptroot is not active.', 'c-warn'); return; }
    out('  type:    LUKS2');
    out('  cipher:  aes-xts-plain64');
    out('  keysize: 512 bits');
    out('  device:  /dev/nvme0n1p3');
    out('  mode:    read/write');
    return;
  }
  out('  Version:     2');
  out('  PBKDF:       argon2id');
  out('    time:      4');
  out('    memory:    1048576 (KiB)');
  out('    parallel:  4');
  out('<span class="c-dim"># That KDF cost is why an encrypted boot looks mysteriously slow and no</span>', 'c-dim');
  out('<span class="c-dim"># optimisation touches it. Bind the key to a TPM instead of lowering these:</span>', 'c-dim');
  out('<span class="c-dim">#   systemd-cryptenroll --tpm2-device=auto --wipe-slot=password /dev/nvme0n1p3</span>', 'c-dim');
};

CMDS.udevadm = args => {
  if (args[0] === 'settle') { out('(queue empty)'); return; }
  outLines([
    'P: /devices/pci0000:00/0000:01:00.0/nvme/nvme0/nvme0n1/nvme0n1p3',
    'M: disk',
    'R: p3',
    'E: DEVPATH=/devices/pci0000:00/0000:01:00.0/nvme/nvme0/nvme0n1/nvme0n1p3',
    'E: ID_FS_UUID=3f2a1c8e-9b47-4a1e-8f2d-0c5b7e9a1d43',
    'E: ID_FS_TYPE=ext4',
    'E: ID_SERIAL=S6ZKNX0T912345',
    'E: ID_PATH=pci-0000:01:00.0-nvme-1',
  ]);
  out('<span class="c-dim"># These properties are what the /dev/disk/by-uuid symlink is built from,</span>', 'c-dim');
  out('<span class="c-dim"># and therefore what root=UUID= actually resolves to. Watch live: udevadm monitor</span>', 'c-dim');
};

/* ---------------- processes ---------------- */
CMDS.ps = () => {
  const live = S.B.procs.filter(p => p.born <= S.t);
  if (!live.length) { out('PID TTY TIME CMD', 'c-dim'); return; }
  out('   PID  PPID COMMAND');
  for (const p of live.sort((a, b) => a.pid - b.pid))
    out('  ' + String(p.pid).padStart(4) + '  ' + String(p.ppid === null ? 0 : p.ppid).padStart(4) + ' ' +
        (p.kind === 'kthread' || p.kind === 'idle' ? '[' + esc(p.name) + ']' : esc(p.name)));
  out('<span class="c-dim"># ' + live.length + ' processes exist at t=' + (S.t / 1000).toFixed(3) + 's. Square brackets = kernel thread,</span>', 'c-dim');
  out('<span class="c-dim"># whose real ancestor is PID 2 kthreadd — not systemd. Blaming a kworker on</span>', 'c-dim');
  out('<span class="c-dim"># systemd is the most common misdiagnosis in this area.</span>', 'c-dim');
};

CMDS.pstree = () => {
  const live = S.B.procs.filter(p => p.born <= S.t && p.pid !== 0);
  const kids = {};
  for (const p of live) (kids[p.ppid] = kids[p.ppid] || []).push(p);
  for (const k in kids) kids[k].sort((a, b) => a.pid - b.pid);
  const isK = p => p.kind === 'kthread';
  const line = [];
  const walk = (pid, prefix, filter) => {
    const arr = (kids[pid] || []).filter(filter);
    arr.forEach((p, i) => {
      const last = i === arr.length - 1;
      line.push(prefix + (last ? '└── ' : '├── ') + (isK(p) ? '[' + esc(p.name) + ']' : esc(p.name)) + '(' + p.pid + ')');
      walk(p.pid, prefix + (last ? '    ' : '│   '), filter);
    });
  };
  if (!live.some(p => p.pid === 1)) { out('(nothing running yet)', 'c-dim'); return; }
  out('systemd(1)');
  walk(1, '', p => !isK(p));
  if (live.some(p => p.pid === 2)) {
    out('');
    out('<span class="c-dim"># The kernel threads are not systemd\'s children. <code>ps -ef</code> gives</span>', 'c-dim');
    out('<span class="c-dim"># PID 2 kthreadd a PPID of 0 — blaming a kworker on systemd is wrong.</span>', 'c-dim');
    out('[kthreadd](2)');
    walk(2, '', isK);
  }
};

CMDS.uptime = () => {
  const up = Math.max(0, S.t - S.B.times.kernelEpoch) / 1000;
  out(' 09:14:22 up ' + (up < 60 ? Math.round(up) + ' secs' : Math.round(up / 60) + ' min') +
      ',  1 user,  load average: 0.42, 0.11, 0.04');
  out('<span class="c-dim"># uptime counts from the kernel clock, so it excludes the ' + (S.B.times.kernelEpoch / 1000).toFixed(2) + ' s</span>', 'c-dim');
  out('<span class="c-dim"># of firmware+loader. systemd-analyze time is the only honest total.</span>', 'c-dim');
};

CMDS.reboot = () => { out('Broadcast message: The system is going down for reboot NOW!', 'c-warn'); setTimeout(() => { pause(); seek(0); }, 400); };
CMDS.exit = () => out('<span class="c-dim">logout — but the boot is not finished yet.</span>', 'c-dim');
