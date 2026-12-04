/* ==========================================================================
   boot/lab — guided tours, help, and start-up.
   A tour step is data: it moves the playhead, switches the view, selects a
   thing to inspect, and optionally types a command into the shell.
   ========================================================================== */

const TOURS = [
  { id: 'tour', name: 'The whole boot', steps: [
    { t: 0, view: 'timeline', msg: 'Press <b>Space</b> and watch. Six phases, each a band of colour at the top; each row is one subsystem doing one thing at a time. Nothing here is a movie — every bar has a start time and a duration, and the log, the process tree and <code>systemd-analyze</code> are all <em>derived</em> from them.' },
    { t: 400, view: 'timeline', ev: 'PEI — memory training (MRC)', msg: 'The single most expensive thing in most firmware boots is <b>memory training</b>. The memory controller is tuned per-lane against the exact DIMMs fitted, then the result is cached in NVRAM. Fit new RAM or clear CMOS and you pay for it again — which is the whole "why is my first boot after a hardware change so slow" story.' },
    { t: 1600, view: 'timeline', ev: 'BDS — boot device selection', msg: 'BDS reads <code>BootOrder</code> and <code>Boot####</code> from platform NVRAM — the variables <code>efibootmgr</code> edits. Try it: type <code>efibootmgr -v</code> in the shell. A machine that "only boots Windows after a BIOS reset" has a broken BootOrder, not a broken Linux.' },
    { t: 2150, view: 'timeline', ev: 'Load vmlinuz into memory', msg: 'GRUB places the kernel at addresses fixed by the x86 boot protocol in the 1990s and still binding today: real-mode code at <code>0x90000</code>, the compressed kernel at <code>0x100000</code>, and the zero page — <code>struct boot_params</code> — at <code>0x10000</code>. Open the <b>Memory map</b> tab to see them appear.' },
    { t: 2400, view: 'timeline', ev: 'ExitBootServices()', msg: 'The point of no return. One call frees every firmware boot service and invalidates every <code>BS-&gt;</code> pointer. After it there is no firmware left to ask for a disk read, a character on screen, or memory. Everything the kernel will ever need must already be in RAM.' },
    { t: 3350, view: 'timeline', ev: 'Unpack initramfs into rootfs', msg: 'The initramfs is unpacked into <code>rootfs</code> — a tmpfs in RAM. No disk has been read yet. This is the trick that breaks the chicken-and-egg problem: the drivers needed to read the disk are carried <em>in RAM</em> by the bootloader.' },
    { t: 4100, view: 'timeline', ev: 'switch_root — hand over to the real init', msg: '<code>switch_root</code> moves the real root into place, <b>deletes the entire initramfs to reclaim its RAM</b>, and execs <code>/sbin/init</code>. It is still PID 1 — the same unkillable process born in <code>rest_init()</code>, now exec’d four times.' },
    { t: 5000, view: 'units', msg: 'systemd walks a dependency graph and starts everything whose dependencies are satisfied, as early and as parallel as the graph allows. That is why the bars overlap. Note the crucial subtlety: <code>After=</code> orders but does not start; <code>Requires=</code> starts but does not order.' },
    { t: S => S.B.total, view: 'timeline', msg: 'That is the whole thing. Now the useful part: click any bar and read the inspector, then run <code>systemd-analyze blame</code> and <code>systemd-analyze critical-chain</code> and notice they disagree — and that only one of them matters.' },
  ]},

  { id: 'clock', name: 'Why dmesg lies', steps: [
    { t: S => S.B.total, view: 'timeline', msg: 'This machine just booted in about six seconds. Ask the kernel how long it took and you get a very different answer.' },
    { t: S => S.B.total, view: 'timeline', cmd: 'dmesg', msg: 'The first line is <code>[0.000000]</code>. But the machine has been running for six seconds by then. The kernel clock <b>restarts at zero in <code>start_kernel()</code></b>, so every microsecond of firmware and bootloader before it is simply not in this log.' },
    { t: S => S.B.total, view: 'timeline', cmd: 'systemd-analyze time', msg: 'systemd recovers the missing time from EFI variables (<code>LoaderFirmwareTime</code>, <code>LoaderLoaderTime</code>) or by comparing the RTC against the kernel clock. Four numbers, from three different clocks, that do not overlap — which is exactly why <code>dmesg</code> alone can never tell you your boot time.' },
    { t: S => S.B.total, view: 'timeline', cmd: 'uptime', msg: '<code>uptime</code> counts from the kernel clock too, so it quietly omits the firmware and loader time as well. Anyone quoting an <code>uptime</code>-based boot measurement is missing a third of it.' },
  ]},

  { id: 'chain', name: 'What is loaded from where', steps: [
    { t: S => S.B.total, view: 'chain', msg: 'The timeline answers <em>when</em>. This answers the question people actually ask: <b>where did each thing come from?</b> Every row is one artifact moving from a piece of media into memory — the chip or partition it came out of, its format and size, the address or path it lands at, <b>who</b> performed the load, and how it was verified. Nothing here is a separate story: each row is an event on the timeline, and scrubbing lights them up in the same order.' },
    { t: S => S.B.total, view: 'chain', msg: 'The chips across the top are the media this boot actually read from — derived from the rows, so a BIOS profile never offers you an ESP and an encrypted profile always offers the LUKS container. <b>Click one to isolate it.</b> On the right: how many bytes came off what, and how many loads were cryptographically verified.' },
    { t: 0, view: 'chain', load: 'Power good & CPU reset', msg: 'Start at the only thing in this chain nobody can configure: the CPU fetches 16 bytes from the <b>reset vector at <code>0xFFFFFFF0</code></b> because the silicon says so. There is no RAM yet, no filesystem, no concept of a file — so the first code is <em>executed in place out of the flash chip</em>. That address is the trust root, and it is the reason a firmware image written to that flash owns the machine.' },
    { t: 1120, view: 'chain', load: 'ACPI table build', msg: 'Read the <code>verified</code> column on this one: <b>nothing</b>. The tables the kernel relies on to learn how many CPUs exist, what the IOMMU groups are, and where the power buttons live are <em>fabricated at boot by the vendor’s firmware</em> and believed absolutely. When Linux miscounts cores, <code>acpidump</code> is how you read the document that lied.' },
    { t: 1780, view: 'chain', load: 'LoadImage + StartImage', msg: 'The ESP is FAT32 for one reason: it is the only filesystem every UEFI implementation can read. That is not a preference or a legacy accident — it is why <code>/boot/efi</code> exists and why you can never make it ext4. Note also that this row’s loader is <code>fw</code>: the firmware is still doing the loading, and it is still in charge of the hardware.' },
    { t: 0, view: 'chain', profile: 'legacy', msg: 'Same machine, legacy BIOS. Watch the first two rows change completely — this is where the two paths genuinely diverge.' },
    { t: 1600, view: 'chain', profile: 'legacy', load: 'INT 19h — load the MBR', msg: '512 bytes, of which 446 are code, read by a firmware that validates nothing but a two-byte magic number. Every strange thing about legacy bootloading follows from that constraint. Disk access itself comes from a 16-bit <b>option ROM</b> the card vendor shipped, executed because two bytes matched.' },
    { t: 1750, view: 'chain', profile: 'legacy', load: 'core.img (stage 1.5)', msg: 'Two 446-byte stubs that can each only load the next is why legacy bootloading looks baroque. <code>core.img</code> is the escape hatch: it hides in the <b>post-MBR gap</b>, LBA 1–2047, and carries an ext4 driver — so from here GRUB reads <code>/boot</code> by <em>filename</em> instead of by baked-in sector number.' },
    { t: 2100, view: 'chain', load: 'Read grub.cfg + modules', msg: 'GRUB reads ext4 with its <em>own</em> driver, because the firmware cannot. And the file that decides your kernel command line is plain <b>unsigned, world-readable text</b> — which is exactly why <code>GRUB_PASSWORD</code> and Secure Boot are two different defences against two different attackers.' },
    { t: 2300, view: 'chain', load: 'Load vmlinuz into memory', msg: 'The addresses are an ABI frozen in the 1990s: setup at <code>0x90000</code>, compressed kernel at <code>0x100000</code>, because that is where a 1995 PC could put a big image while leaving the first megabyte for BIOS data. Every modern bootloader still obeys it. Click the row and the inspector links straight to those regions in the memory map.' },
    { t: 2400, view: 'chain', load: 'Load initrd', msg: '34 MiB of userspace loaded <b>before the kernel can read a disk</b> — because the kernel cannot read the disk without drivers, and cannot read the drivers off the disk. The initramfs is not bloat; it is the only way out of that cycle. Compare the <code>verified</code> column with the row above: the kernel is signed, the initramfs is not.' },
    { t: 3400, view: 'chain', load: 'Load storage + input modules', msg: 'The drivers that make the disk readable are themselves read <b>out of RAM</b>, because the disk is not yet readable. Look at what is in the list: <code>usbhid.ko</code>. Without it you cannot type a passphrase — the most common reason a hand-built initramfs cannot unlock a disk.' },
    { t: 0, view: 'chain', profile: 'secureboot', msg: 'Now the same chain with Secure Boot on, where the <code>verified</code> column starts to say something.' },
    { t: 1740, view: 'chain', load: 'Secure Boot: verify shim', msg: 'The distro cannot get its own key into every machine, so it pays Microsoft to sign one small program — <b>shim</b> — and shim carries the distro’s key. That indirection is the whole reason Secure Boot works on Linux, and the whole reason “Forbidden Signature” happens when a <code>dbx</code> revocation hits shim.' },
    { t: 2050, view: 'chain', load: 'GRUB verifies kernel + initrd', msg: 'A kernel is an <b>ELF binary carrying a PE/COFF signature</b> — two formats in one file, because the verifier is firmware. And note what is absent: the initramfs is not signed, so anything that can write <code>/boot</code> can still own the machine.' },
    { t: S => S.B.total, view: 'chain', cmd: 'chain', msg: 'The same table in the shell, filtered to what has happened by the playhead. <code>chain esp</code> narrows it to one piece of media; <code>chain -a</code> ignores the playhead. The footer counts how many loads were actually verified — and for most of a boot, the honest answer is a small number.' },
    { t: S => S.B.total, view: 'chain', msg: 'Follow the <code>loaded by</code> column from top to bottom and you have the whole machine: firmware out of flash → shim → GRUB → kernel → <code>/init</code> → systemd → getty → your compositor. Each row’s loader was itself delivered by a row above it — which is the property that makes this chain checkable, and the property that breaks the moment someone drops a file into <code>/etc/systemd/system</code>.' },
  ]},

  { id: 'uefi', name: 'UEFI vs legacy BIOS', steps: [
    { t: 1000, view: 'timeline', msg: 'This is the UEFI path: PI phases (SEC → PEI → DXE → BDS), a real dispatcher with a handle database, PE/COFF images, and a bootloader that is just an EFI application reading a filesystem.' },
    { t: 1700, view: 'timeline', ev: 'LoadImage + StartImage', msg: 'The firmware loads GRUB as an ordinary EFI application and calls its entry point with <code>(ImageHandle, SystemTable)</code>. From here on the firmware is a <em>library the bootloader calls into</em> — and it is still in charge of the hardware.' },
    { t: 0, view: 'timeline', profile: 'legacy', msg: 'Now the same machine on the legacy path. Watch the first two seconds change completely.' },
    { t: 400, view: 'timeline', ev: 'POST (Power-On Self Test)', msg: 'POST runs CPU and RAM tests and then executes <b>option ROMs</b> — 16-bit code blobs in PCI expansion ROM BARs, each scanned for the <code>0x55AA</code> signature and run. An old RAID card ROM can dominate the boot because it is single-threaded 16-bit code.' },
    { t: 1600, view: 'timeline', ev: 'INT 19h — load the MBR', msg: 'The MBR is 446 bytes of code, a 64-byte partition table and a 2-byte signature. That is the entire first stage. It has no filesystem driver — it reads raw sectors through <code>INT 13h</code>.' },
    { t: 1750, view: 'timeline', ev: 'core.img (stage 1.5)', msg: 'Two 446-byte stubs, each only able to load the next, is why legacy bootloading looks baroque. <code>core.img</code> is the escape hatch: unbounded, and carrying filesystem drivers — so from here GRUB reads <code>/boot</code> by <em>filename</em> rather than by sector number. That is the practical difference: with a filesystem driver, moving the kernel on disk does not break the bootloader.' },
    { t: 1700, view: 'timeline', cmd: 'efibootmgr -v', msg: 'And the tell that you are on BIOS, not UEFI: there is no <code>/sys/firmware/efi</code> at all, so <code>efibootmgr</code> has nothing to read. Check any machine with <code>[ -d /sys/firmware/efi ] && echo UEFI || echo BIOS</code>.' },
  ]},

  { id: 'sb', name: 'Secure Boot chain', steps: [
    { t: 0, view: 'timeline', profile: 'secureboot', msg: 'Secure Boot is a chain of signatures, each link verifying the next. Follow it down.' },
    { t: 1740, view: 'timeline', ev: 'Secure Boot: verify shim', msg: 'The firmware checks the PE/COFF signature against <code>db</code> and rejects anything in <code>dbx</code>. The key hierarchy is <b>PK → KEK → db/dbx</b>. On shipping hardware <code>db</code> contains Microsoft’s UEFI CA, which is what lets a third-party shim run at all.' },
    { t: 2050, view: 'timeline', ev: 'GRUB verifies kernel + initrd', msg: 'A signed GRUB refuses to load an unsigned kernel. So the chain is <b>firmware → shim → GRUB → kernel</b>. Note what it does <em>not</em> cover: kernel modules. Those are a separate lockdown / <code>CONFIG_MODULE_SIG_FORCE</code> mechanism.' },
    { t: S => S.B.total, view: 'timeline', cmd: 'mokutil --sb-state', msg: 'The infamous <em>“Forbidden Signature / you need to load the kernel first”</em> is this check failing after a <code>dbx</code> revocation. The fix is a shim update or enrolling your own key — not disabling Secure Boot as a first resort. A self-built kernel failing here is simply <b>unsigned</b>: sign it with <code>sbsign</code>.' },
  ]},

  { id: 'initrd', name: 'Why the initramfs exists', steps: [
    { t: 3400, view: 'timeline', ev: 'Load storage + input modules', msg: 'The kernel cannot read the disk without drivers, and cannot load drivers from a disk it cannot read. The initramfs breaks the cycle: it is a <b>tiny complete Linux system in RAM</b>, carrying the storage drivers — and the USB HID and keyboard modules, so that you can physically type a passphrase.' },
    { t: 3560, view: 'timeline', ev: 'systemd-udevd cold-plug', msg: 'udev walks <code>/sys</code>, creates the device nodes and applies the rules that turn <code>nvme0n1p3</code> into <code>/dev/disk/by-uuid/3f2a…</code> — which is what <code>root=UUID=</code> actually refers to. Device names are assigned in probe order and are <em>not</em> stable; UUIDs are.' },
    { t: S => S.B.total, view: 'timeline', cmd: 'lsinitrd', msg: 'It is a directory tree, not a disk image. A kernel update that renames a module without the initramfs being regenerated gives you <code>VFS: Unable to mount root fs</code> — and the fix is always the same: <code>update-initramfs -u</code> or <code>dracut -f</code>.' },
    { t: 0, view: 'timeline', profile: 'panic', msg: 'Here is what it looks like when that one file is missing.' },
    { t: 3200, view: 'timeline', ev: 'No initramfs to unpack', msg: 'Notice how healthy everything looked until now. NVMe probed, partitions appeared, the disk is <em>visible</em> — so it looks like a disk problem. It is not: the drivers needed to mount it were in an initramfs that was never loaded.' },
    { t: S => S.B.total, view: 'timeline', cmd: 'dmesg', msg: '<b>“No working init found”</b> means the initramfs or the init binary is missing. <b>“VFS: Unable to mount root fs on unknown-block(0,0)”</b> means the root device was never found. The exact wording separates them. Both are survivable with <code>init=/bin/sh</code> if the root filesystem itself is intact.' },
  ]},

  { id: 'luks', name: 'Encrypted root', steps: [
    { t: 0, view: 'timeline', profile: 'luks', msg: 'Same machine, encrypted disk. Watch where the extra second and a half goes.' },
    { t: 3800, view: 'timeline', ev: 'LUKS passphrase prompt', msg: 'This bar is almost entirely <b>a human reading the prompt and typing</b> — plus Argon2id deliberately burning CPU to derive the key. It is charged to the kernel/initramfs bucket, which is why an encrypted laptop reports a slow boot that no optimisation touches.' },
    { t: S => S.B.total, view: 'timeline', cmd: 'cryptsetup luksDump /dev/nvme0n1p3', msg: 'Those <code>time</code>/<code>memory</code>/<code>parallel</code> parameters <em>are</em> the security of your passphrase. Do not lower them to boot faster. Bind the key to a TPM instead and the passphrase is released automatically, with PCR-binding from measured boot thrown in for free.' },
    { t: 5100, view: 'timeline', ev: 'Open the LUKS container', msg: 'dm-crypt sits <b>below</b> the filesystem, so LVM, ext4 and journald never know encryption exists. That layering is why full-disk encryption is a partition-table decision rather than an application one.' },
  ]},

  { id: 'analyze', name: 'blame vs critical-chain', steps: [
    { t: 0, view: 'timeline', profile: 'slow', msg: 'A real support ticket: “my machine takes forever to boot”. Note the GRUB menu timeout — pure human latency, charged to the loader bucket.' },
    { t: S => S.B.total, view: 'timeline', cmd: 'systemd-analyze time', msg: 'The loader bucket is 2.5 s of that. It is <code>GRUB_TIMEOUT</code> in <code>/etc/default/grub</code> — a config line, not a bug, and nothing you do to the kernel will help.' },
    { t: S => S.B.total, view: 'timeline', cmd: 'systemd-analyze blame', msg: '<code>blame</code> sorts by duration. It is the command everyone runs and the one that most often sends you optimising the wrong thing.' },
    { t: S => S.B.total, view: 'units', cmd: 'systemd-analyze critical-chain', msg: '<code>critical-chain</code> shows the path that actually gates the target. A slow unit that is not on it delays your boot by <b>zero</b>. That distinction is the entire discipline of boot-time tuning — compare the two lists and find the unit that is long but absent from the chain.' },
  ]},

  { id: 'hang', name: 'The 90-second hang', steps: [
    { t: 0, view: 'timeline', profile: 'emergency', msg: 'A USB disk was removed from a machine, and someone forgot to edit <code>/etc/fstab</code>. Watch what happens.' },
    { t: 4700, view: 'timeline', ev: 'dev-disk-by\\x2duuid-dead….device times out', msg: 'systemd generates a <code>.device</code> unit for the fstab UUID and waits for a device that will never appear. Everything depending on <code>local-fs.target</code> is stuck behind it, so the boot stalls for the full <code>DefaultTimeoutStartSec</code>.' },
    { t: 4700, view: 'timeline', cmd: 'systemctl list-jobs', msg: 'During the hang this names the culprit outright. It is the single most useful command to know when a boot is stuck — and this is never a systemd bug.' },
    { t: S => S.B.total, view: 'timeline', ev: 'Emergency mode', msg: 'The mount was mandatory, so <code>local-fs.target</code> fails and systemd switches to <code>emergency.target</code>: a root shell with the real disk mounted <b>read-only</b>. That is a designed destination, not a crash. <code>mount -o remount,rw /</code>, fix fstab, <code>exit</code> — and Ctrl-D continues the boot.' },
    { t: S => S.B.total, view: 'timeline', cmd: 'cat /proc/cmdline', msg: 'The prevention is two words in fstab: <code>nofail,x-systemd.device-timeout=5s</code> on anything removable. It turns a broken boot into a normal one.' },
  ]},

  { id: 'mem', name: 'The first megabyte', steps: [
    { t: 2300, view: 'memory', msg: 'The physical map at the moment GRUB has just loaded the kernel. Ordered by address, deliberately <em>not</em> to scale — a linear 4 GiB axis would make the first megabyte, where all the interesting boot structures live, two pixels tall.' },
    { t: 2300, view: 'memory', mem: '0x10000-zero page — struct boot_params', msg: 'One page at <code>0x10000</code> is the <b>entire contract</b> between firmware+bootloader and the kernel: the e820 map at offset <code>0x2d0</code>, <code>acpi_rsdp_addr</code> at <code>0x70</code>, <code>secure_boot</code> at <code>0x1ec</code>, the initrd address and size, the command-line pointer. When a machine “boots but sees only 3 GiB of 32”, the bug is here.' },
    { t: 2300, view: 'memory', mem: '0x90000-kernel real-mode code (setup)', msg: 'Real-mode code at <code>0x90000</code>, command line at <code>0x9A000</code>, compressed kernel at <code>0x100000</code>. These are an ABI frozen since the 1990s, documented in <code>Documentation/arch/x86/boot.rst</code> and honoured by every bootloader.' },
    { t: 100, view: 'memory', msg: 'Scrub back to the start. The bottom of this map — the IVT, the EBDA, the VGA window, the BIOS ROM — is frozen since 1981. The kernel can never use it, even on a 64 GiB machine. That is the 1 MiB “hole”, and it is why <code>zImage</code> must load low and <code>bzImage</code> at 1 MiB.' },
    { t: S => S.B.total, view: 'memory', cmd: 'cat /proc/iomem', msg: 'The kernel’s own view of the same map. Compare it against <code>dmesg | grep -i e820</code> and <code>lsmem</code> to find where a firmware bug truncated your memory.' },
  ]},
];

function buildTours() {
  const box = $('#scen');
  for (const t of TOURS) {
    const b = document.createElement('button');
    b.className = 'chip'; b.textContent = t.name;
    b.onclick = () => startTour(t.id);
    box.appendChild(b);
  }
}
function startTour(id) {
  S.scen = TOURS.find(t => t.id === id); S.step = -1;
  $('#scenbar').classList.add('on');
  tourStep();
}
function tourStep() {
  const st = S.scen.steps[++S.step];
  if (!st) { endTour(); return; }
  if (st.profile && st.profile !== S.key) { S.key = st.profile; $('#profile').value = st.profile; rebuild(); }
  if (st.view) { S.view = st.view; $$('#tabs button').forEach(x => x.classList.toggle('on', x.dataset.v === st.view)); $$('.view').forEach(v => v.classList.toggle('on', v.id === 'v-' + st.view)); }
  pause();
  seek(typeof st.t === 'function' ? st.t(S) : st.t);
  if (st.ev) { const e = S.B.events.find(x => x.name === st.ev); if (e) select({ kind: 'event', id: e.id }); }
  if (st.load) { const r = S.B.loads.find(x => x.evName === st.load); if (r) select({ kind: 'load', id: r.id }); }
  if (st.mem) select({ kind: 'mem', id: st.mem });
  if (st.cmd) { $('#term').innerHTML = ''; runLine(st.cmd); }
  $('#scenmsg').innerHTML = '<b>' + esc(S.scen.name) + ' · ' + (S.step + 1) + '/' + S.scen.steps.length + '</b> — ' + st.msg;
}
function endTour() { S.scen = null; $('#scenbar').classList.remove('on'); }

/* -------------------------------------------------------------------------- */
function openHelp() {
  $('#modalbox').innerHTML = `
<h2>boot/lab</h2>
<p style="color:var(--dim)">An interactive model of what happens between the power button and the login prompt.
Everything on screen is derived from one list of timed events, so the timeline, the log stream, the process tree
and <code>systemd-analyze</code> can never disagree with each other.</p>

<h3>How to drive it</h3>
<ul>
  <li><kbd>Space</kbd> play/pause · <kbd>←</kbd> <kbd>→</kbd> step to the next event boundary · <kbd>Home</kbd>/<kbd>End</kbd> jump</li>
  <li>Click the scrubber to drag through time; <b>fit / 2× / 5× / 20×</b> zoom the time axis</li>
  <li>Click any bar, memory region, unit or process — the inspector explains what it actually does and why it matters</li>
  <li>The shell on the right reads the model <em>at the current playhead</em>, so <code>ps</code> at 4 s and at 6 s genuinely differ</li>
</ul>

<h3>The five tabs</h3>
<ul>
  <li><b>Timeline</b> — one row per subsystem. A row is a single resource, so two bars on one row never overlap; anything that really runs in parallel got its own row.</li>
  <li><b>Load chain</b> — every artifact this boot read, and where it came from: the flash chip, partition, filesystem or path, the format and size, where it landed, who loaded it, and whether anything checked it. Click a media chip to isolate it; click a row to see the same event on the timeline.</li>
  <li><b>Memory map</b> — physical memory as a function of time. Regions appear and disappear as firmware, GRUB, the decompressor and <code>switch_root</code> hand memory back and forth.</li>
  <li><b>Unit graph</b> — the systemd dependency DAG, with the critical chain highlighted.</li>
  <li><b>Processes</b> — the tree as it grows, kernel threads under PID 2, everything else under PID 1.</li>
</ul>

<h3>Start with a tour</h3>
<p>The buttons along the bottom each take you through one idea properly: why <code>dmesg</code> understates boot time,
what gets loaded from where and who verifies it, what Secure Boot actually verifies, why the initramfs is not
optional, where an encrypted boot spends its time, and what a 90-second hang looks like from the inside.</p>

<h3>What is simplified</h3>
<ul>
  <li>Timings are one representative NVMe laptop (DDR5, 8 cores). Real numbers vary by an order of magnitude.</li>
  <li>Event granularity is chosen for teaching, not for fidelity — a real <code>do_initcalls()</code> is thousands of probes.</li>
  <li>Addresses are the real x86 boot-protocol ABI. Sizes are rounded.</li>
  <li>The load chain names one plausible source per artifact. Real machines differ: core.img may live in a BIOS boot partition rather than the post-MBR gap, microcode may come from the initramfs rather than the flash, and a GPT disk has no MBR bootstrap at all.</li>
  <li>One machine, one distro, systemd only. No Upstart/SysVinit, no kexec, no ucode early-load path.</li>
</ul>
<p style="color:var(--dim);margin-top:16px">Press <kbd>Esc</kbd> to close.</p>`;
  $('#modal').classList.add('on');
}

/* --------------------------------------------------------------------------
   start-up
   -------------------------------------------------------------------------- */
function init() {
  const sel = $('#profile');
  for (const k of Object.keys(PROFILES)) {
    const o = document.createElement('option');
    o.value = k; o.textContent = PROFILES[k].label;
    o.title = PROFILES[k].blurb;
    sel.appendChild(o);
  }
  sel.value = S.key;
  sel.onchange = () => { S.key = sel.value; endTour(); rebuild(); termBanner(); };

  buildTours(); wireTransport(); rebuild();

  $('#btn-help').onclick = openHelp;
  $('#modal').onclick = e => { if (e.target.id === 'modal') $('#modal').classList.remove('on'); };
  $('#scen-next').onclick = tourStep;
  $('#scen-exit').onclick = endTour;

  const cmd = $('#cmd');
  cmd.addEventListener('keydown', e => {
    if (e.key === 'Enter') { runLine(cmd.value); cmd.value = ''; }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (histIdx > 0) cmd.value = T_HIST[--histIdx] || ''; }
    else if (e.key === 'ArrowDown') { e.preventDefault(); histIdx = Math.min(T_HIST.length, histIdx + 1); cmd.value = T_HIST[histIdx] || ''; }
    else if (e.key === 'Tab') {
      e.preventDefault();
      const w = cmd.value.split(/\s+/).pop().toLowerCase();
      const hit = Object.keys(CMDS).filter(c => c.startsWith(w))[0];
      if (hit && w) cmd.value = cmd.value.replace(/(\S+)$/, hit);
    }
  });
  const chips = ['chain', 'dmesg', 'systemd-analyze time', 'systemd-analyze blame', 'systemd-analyze critical-chain',
                 'systemctl list-units', 'systemctl list-jobs', 'efibootmgr -v', 'lsinitrd',
                 'cat /proc/cmdline', 'cat /etc/fstab', 'findmnt', 'lsblk -f', 'cryptsetup status', 'ps', 'pstree', 'uptime'];
  for (const c of chips) {
    const b = document.createElement('span');
    b.className = 'chip'; b.textContent = c;
    b.onclick = () => runLine(c);
    $('#chips').appendChild(b);
  }
  termBanner();
}
function termBanner() {
  const P = S.B.profile;
  out('<span class="c-hdr">boot/lab shell</span> <span class="c-dim">— reading the ' + esc(P.label) +
      ' profile at t=' + (S.t / 1000).toFixed(3) + 's. Type <span class="c-ok">help</span>.</span>');
}
init();
