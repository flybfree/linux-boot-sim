# boot/lab

**What actually happens between the power button and the login prompt** — an
interactive, scrubbable model of the Linux boot process.

Single self-contained HTML file — no build step, no dependencies, no network.
Open it in a browser.

```
open index.html          # macOS
xdg-open index.html      # Linux
```

---

## The idea

Boot explanations are usually a *list*: firmware, then GRUB, then the kernel,
then systemd. But a real boot is a **timeline** — things overlap, one subsystem
hands off to the next, and almost every interesting bug is about *when*, not
*what*.

So the spine of this sim is a Gantt chart. Six phases, one swimlane per
subsystem, and a playhead you can drag through time:

```
 ① Firmware    [SEC][ PEI — memory training  ][DXE dispatch][BDS]
 ② Bootloader                                     [GRUB][load][EBS]
 ③ Kernel                                                  [startup_64][decompress][…][rest_init]
 ④ Initramfs                                                        [unpack][udev][mount][switch_root]
 ⑤ systemd                                                              [units — as parallel as the graph allows]
 ⑥ Userspace                                                                                   [getty → session]
                    0ms      1s       2s       3s       4s       5s
```

**Everything on screen is derived from one list of timed events.** The log
stream, the memory map, the unit graph, the process tree and the numbers
`systemd-analyze` prints are all recomputed from those `{t0, dur}` pairs.
Change a duration and every view follows — which is the only reason the tabs
can be trusted to agree with each other.

## The four views

| Tab | What it shows |
|---|---|
| **Timeline** | One row per subsystem. A row is a single resource, so two bars on one row never overlap; anything that genuinely runs in parallel got its own row. |
| **Memory map** | Physical memory *as a function of time*. Regions appear and disappear as firmware, GRUB, the decompressor and `switch_root` hand memory back and forth. |
| **Unit graph** | The systemd dependency DAG, layered by longest dependency path, with the critical chain highlighted. |
| **Processes** | The tree as it grows — kernel threads under PID 2, everything else under PID 1. |

Click any bar, region, unit or process and the inspector explains what it
actually does, which structures are involved, what it looks like on a real
machine, and why it matters.

## The diagnostic shell

The terminal on the right reads the model **at the current playhead**, so the
same command genuinely disagrees with itself depending on where you are in the
boot:

```bash
dmesg                          # starts at [0.000000] — but the machine has been up 6 s
systemd-analyze time           # the four buckets, from three different clocks
systemd-analyze blame          # slowest units  ← usually the wrong list
systemd-analyze critical-chain # the units that actually gate the target
systemctl list-jobs            # what is blocking the boot right now
efibootmgr -v                  # NVRAM boot entries (refuses politely on BIOS)
lsinitrd · cat /proc/iomem · lsblk · cryptsetup status · ps · pstree
```

Run `ps` at 4 s and at 6 s and you get a different process list, because there
*is* a different process list.

## Eight machines

Same hardware, eight different stories. The timings are one representative
NVMe laptop, and the numbers are computed, not typed in:

| Profile | firmware | loader | kernel | userspace | total |
|---|--:|--:|--:|--:|--:|
| UEFI + GRUB + ext4 | 1.85 s | 0.57 s | 1.62 s | 1.88 s | **5.91 s** |
| UEFI + Secure Boot (shim) | 1.91 s | 0.57 s | 1.62 s | 1.88 s | **5.97 s** |
| Legacy BIOS + MBR | 1.85 s | 0.56 s | 1.62 s | 1.88 s | **5.91 s** |
| Encrypted root (LUKS2) | 1.91 s | 0.57 s | **3.19 s** | 1.88 s | **7.54 s** |
| Network root (iSCSI) | 1.85 s | 0.57 s | 2.24 s | 1.88 s | **6.53 s** |
| Pathologically slow boot | 1.85 s | **2.57 s** | 1.62 s | **3.49 s** | **9.53 s** |
| Kernel panic — no init | 1.85 s | 0.57 s | 0.89 s | — | **3.31 s** |
| Failed unit → emergency mode | 1.85 s | 0.57 s | 1.62 s | **90.37 s** | **94.41 s** |

Each one is a lesson on its own:

- **Encrypted root** spends its extra 1.6 s in the *kernel* bucket, because the
  LUKS passphrase prompt and the Argon2id KDF run in the initramfs. No amount
  of userspace tuning touches it.
- **Pathologically slow** is mostly `GRUB_TIMEOUT` — a config line, not a bug.
- **Kernel panic** has `userspace = 0`, and `systemd-analyze` refuses to run.
- **Emergency mode** is a missing USB disk in `/etc/fstab`: a `.device` unit
  waits 90 s for something that will never appear, and everything behind
  `local-fs.target` stalls with it.

## Nine guided tours

The buttons along the bottom each take one idea properly:

**The whole boot** · **Why dmesg lies** · **UEFI vs legacy BIOS** ·
**Secure Boot chain** · **Why the initramfs exists** · **Encrypted root** ·
**blame vs critical-chain** · **The 90-second hang** · **The first megabyte**

## Things worth trying

```
# The kernel clock restarts at zero, so dmesg understates your boot
scrub to the end → dmesg            # first line is [0.000000]
                 → systemd-analyze time   # …but the machine has been up 5.9 s
                 → uptime            # also lies, for the same reason

# Duration is not importance
profile: Pathologically slow boot
systemd-analyze blame          # a long unit that is NOT on the chain
systemd-analyze critical-chain # …costs you exactly nothing

# The 1 MiB hole
tab: Memory map, scrub to 0        # IVT, EBDA, VGA window, BIOS ROM — frozen since 1981
scrub to 2.3 s                     # zero page at 0x10000, setup at 0x90000, bzImage at 0x100000

# A boot that never happens
profile: Kernel panic — no init
# everything looks healthy until 3.3 s: the disk is visible, the drivers probed.
# The drivers needed to MOUNT it were in an initramfs that was never loaded.
```

## What is modelled honestly

- **Lane exclusivity is an invariant.** A lane is an actor or a resource, so no
  two events on one lane may overlap — a test enforces it across all eight
  profiles. Where two things really do run at once, the lane was split.
- **Stages are threaded by a cursor, not by absolute constants.** Each stage
  returns the time it finished, so a longer GRUB menu timeout pushes the kernel
  and everything after it. Delays propagate instead of drifting.
- **The `systemd-analyze` numbers are computed** from the event list, and the
  four buckets are checked to sum to the total.
- **`see:` cross-links are pruned per profile**, so the UI never offers a link
  to something that machine never runs.
- **Addresses are the real x86 boot protocol ABI** — zero page at `0x10000`,
  real-mode setup at `0x90000`, `bzImage` at `0x100000`, e820 table at offset
  `0x2d0`, `acpi_rsdp_addr` at `0x70`, `secure_boot` at `0x1ec` — per
  `Documentation/arch/x86/boot.rst`.

## What is simplified

- Timings are one machine. Real boots vary by an order of magnitude, and a
  server with memory training uncached can spend 40 s in SEC+PEI alone.
- Event granularity is chosen for teaching. A real `do_initcalls()` is
  thousands of probes, not six bars.
- One distro, systemd only. No Upstart/SysVinit, no kexec, no early microcode
  load, no hibernation resume.
- Region sizes are rounded; the memory map is ordered by address but **not** to
  scale — a linear 4 GiB axis would make the first megabyte two pixels tall.

## Layout

```
index.html          the deliverable — generated, never hand-edited
build.sh            concatenates src/ into index.html
src/
  b1_head.html      CSS
  b2_body.html      markup
  b3_data_fw.js     PHASES, LANES, the firmware stage (UEFI PI + legacy POST)
  b4_data_kernel.js the bootloader and kernel stages
  b5_data_user.js   initramfs, systemd and userspace stages
  b6_data_profiles.js  PROFILES, memory map, unit graph, process tree, buildBoot
  b7_render.js      timeline, memory map, DAG, process tree, log stream
  b8_ui.js          inspector, transport, keyboard
  b9_term.js        the diagnostic shell
  b10_scen.js       guided tours, help
tests/              model, DOM and browser suites
```

Edit `src/`, then rebuild:

```sh
./build.sh
./tests/run-all.sh      # 1459 assertions: model invariants, jsdom, headless Chromium
```

The model suite is the interesting one: it checks lane exclusivity, phase
ordering, bucket arithmetic, unit-graph dangling dependencies, process-tree
parentage, log-stream monotonicity and that `buildBoot` is deterministic — for
every profile.
