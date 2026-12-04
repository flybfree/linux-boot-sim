/* ==========================================================================
   boot/lab — data model, part 4: profiles, failure paths, memory map,
   the unit graph and the process tree.
   ========================================================================== */

const PROFILES = {
  uefi: {
    label: 'UEFI + GRUB + ext4', blurb: 'the ordinary modern laptop boot',
    fw: 'uefi', sb: false, menuHold: 0, kaslr: true, root: 'ext4',
    lvm: false, raid: false, headless: false, fail: null, slow: false,
  },
  secureboot: {
    label: 'UEFI + Secure Boot (shim)', blurb: 'firmware → shim → GRUB → kernel, each verifying the next',
    fw: 'uefi', sb: true, menuHold: 0, kaslr: true, root: 'ext4',
    lvm: false, raid: false, headless: false, fail: null, slow: false,
  },
  legacy: {
    label: 'Legacy BIOS + MBR', blurb: 'POST, option ROMs, INT 13h, two 446-byte stubs',
    fw: 'bios', sb: false, menuHold: 0, kaslr: true, root: 'ext4',
    lvm: false, raid: false, headless: false, fail: null, slow: false,
  },
  luks: {
    label: 'Encrypted root (LUKS2)', blurb: 'a human and Argon2id are on the critical path',
    fw: 'uefi', sb: true, menuHold: 0, kaslr: true, root: 'luks',
    lvm: true, raid: false, headless: false, fail: null, slow: false,
  },
  netroot: {
    label: 'Network root (iSCSI)', blurb: 'the initramfs must build a network before a disk exists',
    fw: 'uefi', sb: false, menuHold: 0, kaslr: true, root: 'nfs',
    lvm: false, raid: false, headless: true, fail: null, slow: false,
  },
  slow: {
    label: 'Pathologically slow boot', blurb: 'what a "my machine boots slowly" ticket looks like',
    fw: 'uefi', sb: false, menuHold: 2000, kaslr: true, root: 'ext4',
    lvm: false, raid: false, headless: false, fail: null, slow: true,
  },
  panic: {
    label: 'Kernel panic — no init', blurb: 'the initramfs is missing; nothing can be exec’d',
    fw: 'uefi', sb: false, menuHold: 0, kaslr: true, root: 'ext4',
    lvm: false, raid: false, headless: false, fail: 'noinit', noInitrd: true, slow: false,
  },
  emergency: {
    label: 'Failed unit → emergency mode', blurb: 'a stale fstab entry for a disk that was removed',
    fw: 'uefi', sb: false, menuHold: 0, kaslr: true, root: 'ext4',
    lvm: false, raid: false, headless: false, fail: 'emergency', slow: false,
  },
};

/* --------------------------------------------------------------------------
   Failure paths. Appended after the normal stages, which are truncated by
   the caller when the boot cannot continue.
   -------------------------------------------------------------------------- */
function stageFailure(ev, P, sdT) {
  if (P.fail === 'emergency') {
    ev('systemd', 'sstall', 'dev-disk-by\\x2duuid-dead….device times out', sdT + 330, 90000, { crit: true,
      what: 'fstab names a UUID that no longer exists — a USB disk that was removed, or an iSCSI target that is down. systemd creates a .device unit for it and waits. Nothing that depends on local-fs.target can proceed, so the boot stalls for the full `TimeoutStartSec` (90 s by default) while the console prints a countdown.',
      structs: '.device unit generated from the fstab UUID · `x-systemd.device-timeout=` · `nofail` · `systemctl list-jobs` shows the blocked job · default `DefaultTimeoutStartSec=90s`',
      code: 'A start job is running for dev-disk-by\\x2duuid-deadbeef…\\x2d.device (45s / 1min 30s)\n\n$ systemctl list-jobs\nJOB UNIT                                       TYPE  STATE\n 47 dev-disk-by\\x2duuid-deadbeef.device start running\n\n# the fix, in /etc/fstab:\nUUID=deadbeef-… /mnt/usb ext4 nofail,x-systemd.device-timeout=5s 0 2',
      why: 'This is the single most common "my boot hangs then drops to a shell" report, and it is never a systemd bug. `nofail` on anything removable, plus a short device-timeout, converts a broken boot into a normal one. During the hang, `systemctl list-jobs` names the culprit outright.',
      log: [[1000,'sys','A start job is running for dev-disk-by\\x2duuid-deadbeef…\\x2d.device (1s / 1min 30s)','c-warn'],
            [45000,'sys','A start job is running for dev-disk-by\\x2duuid-deadbeef…\\x2d.device (45s / 1min 30s)','c-warn'],
            [89000,'sys','Timed out waiting for device dev-disk-by\\x2duuid-deadbeef.device.','c-err']],
      see: ['Mount /etc/fstab filesystems'] });

    ev('systemd', 'sunits', 'Emergency mode', sdT + 330 + 90000, 40, { crit: true,
      what: 'Because the mount was mandatory, local-fs.target fails, sysinit.target fails, and systemd switches the default target to emergency.target — a root shell with the real root mounted read-only and almost nothing else started. This is a designed destination, not a crash.',
      structs: 'emergency.target (deliberately pulls in almost nothing — no sysinit.target, no fstab mounts) · `systemctl default` to leave · `systemctl is-system-running` → degraded · /run/systemd/emergency-id',
      code: 'Give root password for maintenance\n(or press Control-D to continue): _\n\n# then:\n# mount -o remount,rw /\n# vi /etc/fstab        # remove or nofail the dead entry\n# exit                 # continue the boot',
      why: 'Emergency mode is a feature: a known-good minimal state with the real disk mounted read-only. Knowing that Ctrl-D continues the boot, and that / is read-only until you remount it, is the difference between fixing the machine and reinstalling it.',
      log: [[4,'sys','systemd[1]: Failed to mount mnt-usb.mount.','c-err'],
            [12,'sys','systemd[1]: Dependency failed for local-fs.target.','c-err'],
            [22,'sys','systemd[1]: Reached target emergency.target.','c-warn'],
            [30,'sys','You are in emergency mode. After logging in, type "journalctl -xb"','c-warn']],
      see: ['dev-disk-by\\x2duuid-dead….device times out'] });
  }
}

/* --------------------------------------------------------------------------
   Physical memory map, as a function of time. The addresses are the real
   x86 boot-protocol ABI (docs.kernel.org/arch/x86/boot.html).
   `since`/`until` are absolute ms, so the map morphs as the timeline scrubs.
   -------------------------------------------------------------------------- */
function memRegions(P, T) {
  const uefi = P.fw === 'uefi';
  const R = [];
  const add = (from, to, label, cls, since, until, note) =>
    R.push({ from, to, label, cls, since, until: until === undefined ? Infinity : until, note: note || '' });

  // --- always present -------------------------------------------------------
  add(0x00000000, 0x00000FFF, 'IVT — interrupt vector table', 'r', 0, Infinity, '256 far pointers; on BIOS these are the only way to reach firmware services');
  add(0x00001000, 0x0009E7FF, 'Conventional RAM (usable)', 'g', 0, Infinity, 'the first 640 KiB — the origin of the "640K ought to be enough" joke');
  add(0x0009F000, 0x0009FFFF, 'EBDA / reserved', 'x', 0, Infinity, 'Extended BIOS Data Area; the boot loader must not touch it');
  add(0x000A0000, 0x000BFFFF, 'VGA window / BIOS reserved', 'x', 0, Infinity, 'legacy VGA framebuffer window — reserved, unusable as RAM');
  add(0x00100000, 0x76FEFFFF, 'Low physical RAM (usable)', 'g', 0, Infinity, 'what the kernel eventually hands to the buddy allocator');
  add(0x76FF0000, 0x77FFFFFF, 'ACPI tables / NVS (reserved)', 'x', 0, Infinity, 'RSDP, XSDT, DSDT — read by setup_arch()');
  add(0xFEFE0000, 0xFFFFFFFF, 'Reserved / MMIO / LAPIC', 'x', 0, Infinity, 'local APIC at 0xFEE00000, HPET, PCIe MMIO windows');

  // --- firmware era ---------------------------------------------------------
  if (uefi) {
    add(0xFE000000, 0xFE1FFFFF, 'Cache-as-RAM (SEC/PEI)', 'f', 8, T.dxe, 'the CPU cache masquerading as memory so firmware can run before DRAM is trained');
    add(0x000C0000, 0x000EFFFF, 'UEFI DXE core + drivers', 'f', T.dxe, T.ebs, 'dispatched from the firmware volume; freed by ExitBootServices');
    add(0x60000000, 0x6FFFFFFF, 'UEFI boot services code + data', 'f', T.dxe, T.ebs, 'AllocatePool/LocateProtocol live here — all invalid after ExitBootServices()');
    add(0x50000000, 0x50FFFFFF, 'UEFI runtime services', 'r', T.dxe, Infinity, 'survives: GetTime, GetVariable, SetVirtualAddressMap, ResetSystem');
    add(0xE0000000, 0xE0FFFFFF, 'GOP linear framebuffer', 'f', T.gop, Infinity, 'the firmware-provided framebuffer handed over for KMS');
  } else {
    add(0x000C0000, 0x000EFFFF, 'Option ROMs (PCI expansion)', 'f', 8, T.ebs, '16-bit code blobs scanned for 0x55AA and executed by POST');
    add(0x000F0000, 0x000FFFFF, 'System BIOS ROM', 'f', 0, T.ebs, 'reset vector 0xFFFFFFF0 maps into the top of this region');
    add(0x00007C00, 0x00007DFF, 'MBR / VBR @ 0x7C00', 'b', T.mbr, T.ebs, 'loaded by INT 19h; 446 B code + 64 B partition table + 0xAA55');
    add(0x00008000, 0x0000FFFF, 'core.img (stage 1.5) @ 0x8000', 'b', T.core, T.ebs, 'unbounded: carries the GRUB filesystem drivers');
  }

  // --- bootloader era -------------------------------------------------------
  add(0x00010000, 0x00010FFF, 'zero page — struct boot_params', 'b', T.zero, Infinity, 'the entire firmware→kernel contract: e820 at +0x2d0, acpi_rsdp at +0x70, secure_boot at +0x1ec');
  add(0x00090000, 0x00097FFF, 'kernel real-mode code (setup)', 'k', T.kload, Infinity, 'legacy boot sector + setup code + stack/heap');
  add(0x0009A000, 0x0009A7FF, 'kernel command line', 'k', T.kload, Infinity, 'root=UUID=… ro quiet splash — what you edit with `e` at the GRUB menu');
  add(0x00100000, 0x00AFFFFF, 'compressed kernel (bzImage)', 'k', T.kload, T.decomp, 'loaded at 1 MiB because LOAD_HIGH is set; the self-decompressor lives here');
  add(0x00200000, 0x02BFFFFF, 'decompressed vmlinux', 'k', T.decomp, Infinity, 'the real kernel image, placed by the decompressor (KASLR randomises this)');
  if (!P.noInitrd) add(0x37E00000, 0x39FF0000, 'initrd (compressed cpio)', 'i', T.ird, T.unpk, 'loaded high by GRUB; unpacked into rootfs then freed');

  // --- initramfs era --------------------------------------------------------
  if (!P.noInitrd) {
    add(0x03000000, 0x0A7FFFFF, 'rootfs (initramfs tmpfs)', 'i', T.unpk, T.swrt, 'the unpacked cpio: /init, /bin, /lib/modules — a whole throwaway Linux');
    add(0x03000000, 0x077FFFFF, 'freed initramfs RAM', 'g', T.swrt, Infinity, 'returned to the buddy allocator by switch_root’s delete_tree()');
  }
  return R;
}

/* --------------------------------------------------------------------------
   The systemd unit graph. Times are anchored to the systemd stage start so
   the DAG stays in step with the timeline for every profile.
   -------------------------------------------------------------------------- */
function unitGraph(P, sdT) {
  if (P.fail === 'noinit') return [];   // the kernel panicked before PID 1 could load a unit
  const U = (id, kind, t, dur, deps, opts) => Object.assign(
    { id, kind, t: sdT + t, dur, deps: deps || [] }, opts || {});
  const u = [
    U('kmod-static-nodes.service',      'service',  20,  50, []),
    U('systemd-modules-load.service',   'service',  60,  60, ['kmod-static-nodes.service']),
    U('systemd-udevd.service',          'service',  50, 190, ['kmod-static-nodes.service']),
    U('systemd-udev-settle.service',    'service',  50, 190, ['systemd-udevd.service']),
    U('systemd-sysctl.service',         'service',  42,  40, ['kmod-static-nodes.service']),
    U('local-fs-pre.target',            'target',   20,  10, []),
    U('root.mount',                     'mount',    30,  40, ['local-fs-pre.target']),
    U('boot.mount',                     'mount',    30,  40, ['local-fs-pre.target']),
    U('home.mount',                     'mount',    30,  70, ['local-fs-pre.target']),
    U('systemd-fsck@dev-nvme0n1p3.service', 'service', 30, 60, ['root.mount']),
    U('systemd-tmpfiles-setup.service', 'service',  80,  60, ['local-fs.target']),
    U('local-fs.target',                'target',  100,  30, ['root.mount','boot.mount','home.mount','systemd-fsck@dev-nvme0n1p3.service']),
    U('swap.target',                    'target',  130,  20, []),
    U('sysinit.target',                 'target',  242, 120, ['systemd-udev-settle.service','systemd-sysctl.service','systemd-tmpfiles-setup.service','kmod-static-nodes.service','systemd-modules-load.service','local-fs.target','swap.target']),
    U('ssh.socket',                     'socket',   400, 10, []),
    U('dbus.socket',                    'socket',   400, 10, []),
    U('systemd-journald.socket',        'socket',   400, 10, []),
    U('slices.target',                  'target',   400, 10, []),
    U('sockets.target',                 'target',   400,  45, ['ssh.socket','dbus.socket','systemd-journald.socket']),
    U('basic.target',                   'target',   445,  25, ['sysinit.target','sockets.target','slices.target']),
    U('dbus.service',                   'service',  470,  70, ['basic.target','dbus.socket']),
    U('systemd-logind.service',         'service',  540,  60, ['basic.target','dbus.service']),
    U('NetworkManager.service',         'service',  470, 200, ['basic.target']),
    U('ssh.service',                    'service',  650,  60, ['NetworkManager.service','ssh.socket']),
    U('cron.service',                   'service',  700,  40, ['basic.target']),
    U('multi-user.target',              'target',   900,  30, ['basic.target','NetworkManager.service','ssh.service','cron.service']),
    U('gdm3.service',                   'service',  930, 260, ['multi-user.target','systemd-logind.service']),
    U('graphical.target',               'target',  1110,  25, ['multi-user.target','gdm3.service']),
  ];
  if (P.slow) {
    const bump = (id, d) => { const x = u.find(y => y.id === id); if (x) x.dur += d; };
    bump('NetworkManager.service', 1200);
    bump('gdm3.service', 900);
    u.push(U('ModemManager.service', 'service', 470, 2400, ['basic.target']));
    u.push(U('snapd.service',        'service', 470, 2300, ['basic.target']));
  }
  if (P.root === 'luks') {
    u.push(U('cryptsetup@cryptroot.service', 'service', 100, 1380, ['systemd-udevd.service']));
    u.push(U('root.mount', 'mount', 1500, 95, ['cryptsetup@cryptroot.service'], { dup: true }));
  }
  if (P.fail === 'emergency') {
    u.push(U('dev-disk-by\\x2duuid-deadbeef.device', 'device', 330, 90000, [], { failed: true }));
    u.push(U('mnt-usb.mount', 'mount', 330, 90000, ['dev-disk-by\\x2duuid-deadbeef.device'], { failed: true }));
    u.push(U('local-fs.target', 'target', 100, 90000, ['mnt-usb.mount'], { failed: true, dup: true }));
    u.push(U('emergency.target', 'target', 330 + 90000, 40, [], { failed: true }));
  }
  return u;
}

/* --------------------------------------------------------------------------
   The process tree. `born` is absolute ms, anchored to the built timeline.
   -------------------------------------------------------------------------- */
function procTree(P, T) {
  const p = [];
  const add = (pid, ppid, name, born, kind, note) => p.push({ pid, ppid, name, born, kind, note: note || '' });
  add(0, null, 'swapper/0', T.ebs, 'idle', 'the init_task — becomes the idle task after rest_init()');
  add(1, null, 'systemd', T.pid1, 'init', 'PID 1: exec’d /init, then /sbin/init. Unkillable; the reaper of last resort.');
  // ps -ef really does show kthreadd's PPID as 0: kernel threads are not systemd's children
  add(2, 0, 'kthreadd', T.pid1, 'kthread', 'PID 2: the real parent of every kernel thread. `ps -ef` gives it PPID 0, not 1.');
  const kt = ['rcu_preempt','rcu_sched','migration/0','ksoftirqd/0','kworker/0:0-events','kworker/0:1H-kblockd',
              'kswapd0','fsnotify_mark','jbd2/nvme0n1p3-8','ext4-rsv-conversion','writeback','kcompactd0'];
  kt.forEach((n, i) => add(3 + i, 2, n, T.pid1 + 22 + i * 6, 'kthread'));
  if (P.root === 'luks') add(240, 1, 'cryptsetup', T.luks, 'initrd', 'ran inside the initramfs, before switch_root');
  if (P.root === 'nfs') { add(250, 1, 'iscsistart', T.net, 'initrd', 'the iSCSI initiator, in the initramfs'); }
  if (P.fail === 'noinit') return p;          // nothing ever got as far as services

  add(312, 1, 'systemd-journald', T.sd + 30, 'service');
  add(401, 1, 'systemd-sysctl', T.sd + 42, 'service');
  add(418, 1, 'systemd-tmpfiles', T.sd + 80, 'service');
  add(431, 1, 'systemd-udevd', T.sd + 50, 'service');
  add(452, 1, 'systemd-fsck', T.sd + 30, 'service');
  add(498, 1, 'dbus-daemon', T.sd + 470, 'service');
  add(512, 1, 'NetworkManager', T.sd + 470, 'service');
  add(544, 1, 'cron', T.sd + 700, 'service');
  add(560, 1, 'sshd', T.sd + 650, 'service');
  add(580, 1, 'systemd-logind', T.sd + 540, 'service');
  if (P.slow) { add(566, 1, 'ModemManager', T.sd + 470, 'service'); add(574, 1, 'snapd', T.sd + 470, 'service'); }
  if (P.fail === 'emergency') return p;       // the boot stalls before the display manager

  add(601, 1, 'gdm3', T.sd + 930, 'service');
  add(640, 601, 'gdm-wayland-session', T.sd + 1080, 'session');
  add(700, 1, 'login', T.us, 'session');
  add(742, 1, 'systemd --user', T.us + 170, 'user', 'a second, unprivileged systemd for UID 1000');
  add(760, 742, 'gnome-session-binary', T.us + 300, 'user');
  add(780, 760, 'mutter', T.us + 300, 'user', 'the Wayland compositor, WM and display server in one process');
  add(795, 760, 'Xwayland', T.us + 360, 'user', 'only present for legacy X11 clients');
  return p;
}

/* --------------------------------------------------------------------------
   buildBoot — assemble one boot from a profile.
   -------------------------------------------------------------------------- */
function buildBoot(key) {
  const P = Object.assign({}, PROFILES[key] || PROFILES.uefi);
  P.key = key || 'uefi';
  const seq = [];
  const ev = mkEv(seq);

  stageFirmware(ev, P);
  const tBl = ev.end || 1850;
  stageBootloader(ev, P, tBl);
  const tKn = ev.end;
  stageKernel(ev, P, tKn);

  let tIr = ev.end, tSd = ev.end, tUs = ev.end;
  if (P.fail !== 'noinit') {
    if (P.root === 'nfs') stageInitramfsNet(ev, P, tIr);
    else stageInitramfs(ev, P, tIr);
    tSd = ev.end;
    stageSystemd(ev, P, tSd);
    if (P.fail !== 'emergency') { tUs = ev.end; stageUserspace(ev, P, tUs); }
  }
  stageFailure(ev, P, tSd);

  // slow-boot profile: inflate the services that make `blame` vs `critical-chain` bite
  if (P.slow) {
    const bump = (name, extra) => { const e = seq.find(x => x.name === name); if (e) e.dur += extra; };
    bump('Parallel service start-up', 2400);
    bump('Display manager starts', 900);
    const late = seq.find(x => x.name === 'Parallel service start-up');
    if (late) late.log = late.log.concat([
      [900,'sys','ModemManager[560]: (ttyUSB2) probe timed out after 2.4s','c-warn'],
      [1500,'sys','systemd[1]: Started a service that is NOT on the critical chain.','c-dim'],
      [2300,'sys','systemd[1]: Started snapd.service - Snap Daemon.','c-dim']]);
  }

  // prune `see:` links whose target this profile never reaches
  const names = new Set(seq.map(e => e.name));
  for (const e of seq) e.see = e.see.filter(s => names.has(s));

  const at = name => { const e = seq.find(x => x.name === name); return e ? e.t0 : null; };
  const endAt = name => { const e = seq.find(x => x.name === name); return e ? e.t0 + e.dur : null; };

  const total = seq.reduce((m, e) => Math.max(m, e.t0 + e.dur), 0);
  const phaseEnd = {}, phaseStart = {};
  for (const e of seq) {
    phaseEnd[e.phase]   = Math.max(phaseEnd[e.phase]   || 0, e.t0 + e.dur);
    phaseStart[e.phase] = Math.min(phaseStart[e.phase] || Infinity, e.t0);
  }

  // anchors for the memory map and the process tree, taken from real events
  const T = {
    dxe:   at('DXE core + driver dispatch')  ?? 721,
    gop:   at('Graphics init (GOP)')          ?? 1620,
    mbr:   at('INT 19h — load the MBR')       ?? 1520,
    core:  at('core.img (stage 1.5)')         ?? 1680,
    zero:  at('Load vmlinuz into memory')     ?? 2140,
    kload: at('Load vmlinuz into memory')     ?? 2140,
    decomp:(at('Decompress the kernel') ?? 2434) + 110,
    ird:   at('Load initrd')                  ?? 2245,
    unpk:  at('Unpack initramfs into rootfs') ?? 3354,
    swrt:  at('switch_root — hand over to the real init') ?? 4050,
    pid1:  at('rest_init() — create PID 1 and PID 2') ?? 3330,
    sd:    tSd,
    us:    tUs,
    luks:  at('LUKS passphrase prompt')       ?? 3760,
    net:   at('iSCSI login + NBD connect')    ?? 4110,
    ebs:   endAt('ExitBootServices()') ?? endAt('Jump to the kernel entry point') ?? 2415,
  };

  // the four numbers systemd-analyze prints, derived rather than asserted
  const fwEnd = phaseEnd.firmware || 0, blEnd = phaseEnd.bootloader || fwEnd;
  const kEnd  = phaseEnd.kernel   || blEnd, iEnd = phaseEnd.initramfs || kEnd;
  const times = {
    firmware:  fwEnd,
    loader:    Math.max(0, blEnd - fwEnd),
    kernel:    Math.max(0, iEnd - blEnd),
    userspace: Math.max(0, total - iEnd),
    total:     total,
    kernelEpoch: blEnd,   // where the kernel's own clock restarts at zero
  };
  return { profile: P, events: seq, total, phaseStart, phaseEnd, times, T,
           mem: memRegions(P, T), units: unitGraph(P, tSd), procs: procTree(P, T),
           loads: buildChain(P, seq) };
}
