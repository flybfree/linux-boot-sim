/* ==========================================================================
   boot/lab — data model, part 1: phases, lanes, and the firmware stage.

   Everything here is a *model*, not a script: events carry a start time and a
   duration, and the timeline, the log stream, the process tree and the
   `systemd-analyze` output are all derived from them. Change a duration and
   every view follows, which is the whole point of building it this way.

   Timings are a representative modern laptop (NVMe, DDR5, 8 cores):
   firmware ~1.85 s, loader ~0.5 s, kernel ~1.9 s, userspace ~1.8 s.
   ========================================================================== */

const PHASES = [
  { id: 'firmware',  n: '① Firmware',   sub: 'CPU reset → POST → UEFI/BIOS',      c: '#f0a35e' },
  { id: 'bootloader',n: '② Bootloader', sub: 'GRUB → load kernel + initrd',       c: '#e879a0' },
  { id: 'kernel',    n: '③ Kernel',     sub: 'decompress → start_kernel → initcalls', c: '#6fd3a8' },
  { id: 'initramfs', n: '④ Initramfs',  sub: '/init → modules → unlock → mount',  c: '#7cc4ff' },
  { id: 'systemd',   n: '⑤ systemd',    sub: 'PID 1 → units → targets → services',c: '#b79bff' },
  { id: 'userspace', n: '⑥ Userspace',  sub: 'login → session → desktop',         c: '#ffd166' },
];

/* Lanes are the rows of the timeline. `p` = the phase they belong to. */
const LANES = [
  { id: 'cpu',    p: 'firmware',   n: 'CPU / cores' },
  { id: 'mem',    p: 'firmware',   n: 'Memory (MRC)' },
  { id: 'uefi',   p: 'firmware',   n: 'UEFI core' },
  { id: 'dev',    p: 'firmware',   n: 'Devices' },
  { id: 'sec',    p: 'firmware',   n: 'Verified boot' },

  { id: 'grub',   p: 'bootloader', n: 'GRUB' },
  { id: 'bload',  p: 'bootloader', n: 'Image loading' },
  { id: 'bsec',   p: 'bootloader', n: 'Verified boot' },
  { id: 'bfirm',  p: 'bootloader', n: 'Firmware hand-off' },

  { id: 'kcpu',   p: 'kernel',     n: 'CPU / startup' },
  { id: 'kmm',    p: 'kernel',     n: 'MM / paging' },
  { id: 'ksched', p: 'kernel',     n: 'Scheduler' },
  { id: 'kdrv',   p: 'kernel',     n: 'Drivers' },
  { id: 'kfs',    p: 'kernel',     n: 'VFS / rootfs' },

  { id: 'iinit',  p: 'initramfs',  n: '/init' },
  { id: 'iudev',  p: 'initramfs',  n: 'udev' },
  { id: 'iblk',   p: 'initramfs',  n: 'Block / crypto' },
  { id: 'istor',  p: 'initramfs',  n: 'Storage stack' },

  { id: 'spid1',  p: 'systemd',    n: 'PID 1' },
  { id: 'sunits', p: 'systemd',    n: 'Unit graph' },
  { id: 'ssvc',   p: 'systemd',    n: 'Services' },
  { id: 'smnt',   p: 'systemd',    n: 'Mounts' },
  { id: 'sdev',   p: 'systemd',    n: 'Device waits' },
  { id: 'ssock',  p: 'systemd',    n: 'Sockets' },
  { id: 'sgui',   p: 'systemd',    n: 'Display' },
  { id: 'sstall', p: 'systemd',    n: 'Stalled job' },

  { id: 'ulogin', p: 'userspace',  n: 'Login' },
  { id: 'usess',  p: 'userspace',  n: 'Session' },
];

/* --------------------------------------------------------------------------
   Event builder. Called inside buildBoot() with a shared cursor.
   -------------------------------------------------------------------------- */
function mkEv(seq) {
  return function ev(phase, lane, name, t0, dur, o) {
    o = o || {};
    seq.push({
      id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + seq.length,
      phase, lane, name, t0, dur,
      crit:  !!o.crit,            // on the critical path (nothing else could start earlier)
      par:   !!o.par,             // runs concurrently with its neighbours
      cpu:   o.cpu || 'BSP',      // which core: BSP | all | any
      what:  o.what  || '',
      structs: o.structs || '',
      code:  o.code  || '',
      why:   o.why   || '',
      log:   o.log   || [],       // [[offsetMs, source, text, class], ...]
      see:   o.see   || [],       // related event names
    });
    // running maximum end-time: stages are sequential, so this is the cursor
    ev.end = Math.max(ev.end || 0, t0 + dur);
    return seq[seq.length - 1];
  };
}

/* --------------------------------------------------------------------------
   FIRMWARE — UEFI (PI spec phases) and the legacy BIOS path.
   -------------------------------------------------------------------------- */
function stageFirmware(ev, P) {
  if (P.fw === 'uefi') {

    ev('firmware', 'cpu', 'Power good & CPU reset', 0, 8, { crit: true,
      what: 'The PCH asserts PWRGOOD. All cores come out of reset but only the bootstrap processor (BSP, the one with APIC ID 0) is released to execute; the rest stay parked until the kernel wakes them at boot. x86 CPUs begin at the physical reset vector 0xFFFFFFF0 — 16 bytes below 4 GiB, mapped to the SPI flash — in 16-bit real mode with paging off, caches off, and CS base 0xF0000 so the first instruction is effectively at 0xF0000:FFF0.',
      structs: 'Reset vector 0xFFFFFFF0 · CS base 0xF0000 · CR0.PE=0, CR0.CD=1 (cache disabled) · BSP only, APs in INIT wait',
      code: '; the entire hand-off from hardware to firmware\nmov eax, 0x000E0000   ; far jump\njmp dword 0x0000:E0000   ; -> SEC entry point in the flash',
      why: 'This is why the first firmware code must be 16-bit and position-fixed: the CPU dictates the entry point, not the firmware. Everything after this is the firmware choosing its own destiny.',
      log: [[0,'fw','PWRGOOD asserted — releasing BSP (APIC ID 0) from reset','c-fw']],
      see: ['SEC — security phase'] });

    ev('firmware', 'cpu', 'SEC — security phase', 8, 38, { crit: true,
      what: 'The Security phase of the UEFI Platform Initialization (PI) model. Runs from SPI flash with essentially no RAM. Its job is to establish *some* writable memory before anything real can happen — usually by carving a region out of the CPU cache itself (Cache-as-RAM / CAR), because DRAM cannot be trusted yet. It also measures the firmware into the TPM (the root of trust for measured boot) and locates the boot firmware volume.',
      structs: 'Cache-as-RAM (CAR) MTRR range · SPI flash FV header · TPM PCR0 extended with the IBB hash · NEM (No-Eviction Mode)',
      code: '; SEC is tiny — it exists to make RAM, then get out of the way\nCacheAsRam(BIT0, CAR_MAX_INDEX);   // MTRR: make a cache range uncacheable\n                                     // and treat it as RAM\nFindBootFv(&FwVolHeader);          // locate the DXE core FV',
      why: 'A chicken-and-egg problem: firmware needs RAM to run, but initialising RAM needs firmware. Cache-as-RAM is the standard answer — the CPU cache is writable before DRAM is, so it is temporarily masqueraded as memory.',
      log: [[2,'fw','SEC: CAR established at 0xFE000000 (2 MiB as RAM)','c-fw'],
            [18,'fw','SEC: measured boot — IBB hash extended to TPM PCR[0]','c-dim']],
      see: ['PEI — memory training (MRC)'] });

    ev('firmware', 'cpu', 'PEI — silicon init', 46, 140, { par: true,
      what: 'Pre-EFI Initialisation. Runs PEI modules (PEIMs) from a temporary memory file system. Configures the boot straps, microcode load, the memory controller’s electrical settings, and the early silicon. The SEC/PEI hand-off is the last point where the CPU is still in a pre-protected-mode state on many platforms.',
      structs: 'HOB list (Hand-Off Blocks) — the only channel from PEI to DXE · PEIMs in the flash FV · microcode patch applied here',
      code: 'PeiInstallPeiMemory (MemoryBase, MemorySize);  // declare permanent RAM\nPeiServicesInstallFvInfoPpi(&BootFv);',
      why: 'PEI is where a platform stops being generic silicon and becomes *this* board. It is also why firmware updates that touch memory training can brick a machine.',
      log: [[10,'fw','PEI: microcode patch 0x0F000039 loaded','c-dim']] });

    ev('firmware', 'mem', 'PEI — memory training (MRC)', 46, 675, { crit: true, par: true,
      what: 'Memory Reference Code: the single most expensive step of most firmware boots. The memory controller is trained against the specific DIMMs fitted — per-lane read/write levelisation, Vref tuning, write-leveling, and a full pattern test of every row and column. Result is cached in non-volatile storage, so a warm boot with unchanged DIMMs skips most of it (which is why clearing CMOS or fitting new RAM makes the *next* boot dramatically slower).',
      structs: 'MRC training data NVRAM cache · SPD EEPROM on each DIMM (read over I²C/SMBus) · per-lane deskew, Vref, CA training results',
      code: '// the shape of it, per rank, per lane\nfor (lane = 0; lane < lanes; lane++) {\n  TrainWriteLeveling();  TrainReadDQS();  TrainVref();\n  MarginTest(patterns);  // full row/column pattern test\n}\nSaveTrainingResultsToNvram();   // warm boot reuses this',
      why: 'If your machine takes 5 s to reach the bootloader and 1 s thereafter, this is almost always why. Fast Boot settings skip retraining; a memory overclock or new DIMMs invalidate the cache and you pay it again.',
      log: [[40,'fw','MRC: SPD read — 2 × 16 GiB DDR5-5600, rank 1','c-dim'],
            [300,'fw','MRC: write leveling complete','c-dim'],
            [610,'fw','MRC: DRAM training complete — 32 GiB usable','c-dim']],
      see: ['Power good & CPU reset', 'DXE core + driver dispatch'] });

    ev('firmware', 'uefi', 'DXE core + driver dispatch', 721, 260, { crit: true,
      what: 'The Driver Execution Environment is where UEFI starts to look like a small operating system: real memory, a real dispatcher, protocols and handles. The DXE core is dispatched from the firmware volume, initialises the CPU arch protocols, sets up the page tables and GDT/IDT for protected mode, then repeatedly dispatches any DXE driver whose dependencies are satisfied — a dependency graph, in firmware.',
      structs: 'EFI_SYSTEM_TABLE · EFI_BOOT_SERVICES (AllocatePool, LocateProtocol, …) · EFI_RUNTIME_SERVICES (GetTime, GetVariable, SetVirtualAddressMap) · handle database',
      code: 'CoreInitializeDispatcher();\nCoreDispatchAll();   // repeatedly dispatch until no driver is ready\n// drivers publish protocols; others wait on them — like a build system',
      why: 'UEFI is not a BIOS interrupt shim any more — it is a UEFI application environment with a C ABI, a device model and loadable PE/COFF images. That is what makes it possible for a bootloader to be an ordinary EFI application that reads filesystems itself.',
      log: [[20,'fw','DXE: GDT/IDT installed, protected mode entered','c-fw'],
            [90,'fw','DXE: 148 DXE drivers dispatched','c-dim']] });

    ev('firmware', 'dev', 'PCIe enumeration', 900, 280, { par: true,
      what: 'Every root port is walked, configuration space read, BARs sized and allocated from MMIO windows, and an EFI driver is connected to each device class that has one — NVMe, USB (XHCI), SATA/AHCI, network. The NVMe driver here is what later lets GRUB read /boot directly.',
      structs: 'PCI config space (bus/dev/func, BAR0-5) · MMIO/PMEM resource descriptors · EFI_DRIVER_BINDING_PROTOCOL · device paths',
      code: 'PciEnumerateBridges();\nfor (each device) PciAllocateBarSpace(dev, &Resources);\nCoreConnectDevicePath(DevicePath, NULL);  // bind a driver',
      why: 'The "waiting for storage" class of slow boots lives here. A flaky NVMe link training or an unresponsive PCIe device stalls the whole dispatch loop.',
      log: [[60,'fw','PCI: 00:14.0 XHCI controller — XhcDriver bound','c-dim'],
            [150,'fw','PCI: 01:00.0 NVMe (Samsung 990) — NvmeDriver bound','c-dim'],
            [240,'fw','NVMe: namespace 1 identified, 1.9 TiB, LBA 512','c-fw']] });

    ev('firmware', 'uefi', 'ACPI table build', 1120, 150, { par: true,
      what: 'The firmware constructs the ACPI tables the kernel will later parse: RSDP → XSDT → DSDT/SSDT (AML bytecode describing devices and methods), MADT (which CPUs exist, where the local APIC is), SRAT/HMAT (NUMA topology), DMAR (IOMMU groups), and the SMBIOS structures.',
      structs: 'RSDP → XSDT → {DSDT, SSDT*, MADT, HPET, MCFG, DMAR, SRAT, SLIT, TPM2} · E820/UEFI memory map · SMBIOS type 0 (BIOS info)',
      code: 'AcpiTableProtocol->InstallAcpiTable(&Rsdp);\n// MADT tells the kernel how many CPUs and the APIC base:\n//   Local APIC at 0xFEE00000, 8 enabled processors + 8 threads',
      why: 'Most "Linux sees the wrong number of CPUs" or "IOMMU groups are wrong" bugs are ACPI table bugs in firmware. `acpidump` and `dmesg | grep ACPI` are how you read what the firmware actually claimed.',
      log: [[30,'fw','ACPI: RSDP 0x77FF0014, XSDT 0x77FE0014, 17 tables','c-dim'],
            [95,'fw','ACPI: MADT: 8 processors, local APIC at 0xFEE00000','c-dim']] });

    ev('firmware', 'dev', 'Graphics init (GOP)', 1450, 170, { par: true,
      what: 'The GPU’s UEFI GOP (Graphics Output Protocol) driver is connected and a framebuffer mode is chosen. GOP is the UEFI replacement for VGA BIOS calls — it gives the bootloader a linear framebuffer and simple pointer/blit services without any driver knowledge.',
      structs: 'EFI_GRAPHICS_OUTPUT_PROTOCOL (Mode, QueryMode, Blt) · GOP framebuffer address + pitch · EFI_SIMPLE_POINTER_PROTOCOL',
      code: 'gop->QueryMode(gop, gop->Mode->Mode, &W, &H, &Pixel);\n// 1920x1080 BGRA, LFB @ 0xE0000000, pitch 7680 — GRUB draws its menu here',
      why: 'This is why GRUB can show a graphical menu with themes before any OS driver exists, and why the screen flickers to a different resolution when the kernel loads its own GPU driver and does its own mode set.' });

    ev('firmware', 'uefi', 'BDS — boot device selection', 1520, 260, { crit: true,
      what: 'Boot Device Selection reads the `Boot####` and `BootOrder` variables from the platform NVRAM (what `efibootmgr` edits), builds the candidate list, connects the required drivers for each, and tries them in order. If none loads, it falls back to the removable-media path `\\EFI\\BOOT\\BOOTX64.EFI` on any ESP it can find — the path that makes USB sticks and "recover the machine" media work.',
      structs: 'NVRAM vars: BootOrder, Boot0000..BootNNNN, BootNext, DriverOrder · EFI_SIMPLE_FILE_SYSTEM_PROTOCOL on the ESP (FAT32) · fallback \\EFI\\BOOT\\BOOTX64.EFI',
      code: '# efibootmgr -v, read straight from these variables\nBootOrder: 0001,0000,2001,2002\nBoot0001* ubuntu   HD(1,GPT,…)/File(\\EFI\\ubuntu\\shimx64.efi)\nBoot0000* Windows Boot Manager  HD(1,GPT,…)/File(\\EFI\\Microsoft\\Boot\\bootmgfw.efi)',
      why: 'A machine that boots fine until you unplug a USB drive, or that boots Windows after a BIOS reset, is a BootOrder/BootNext problem — the NVRAM is the whole state, and a CMOS clear rewrites it from factory defaults.',
      log: [[20,'fw','BDS: BootOrder = 0001,0000,2001','c-dim'],
            [60,'fw','BDS: Boot0001 "ubuntu" → \\EFI\\ubuntu\\shimx64.efi','c-fw'],
            [140,'fw','FS: ESP (FAT32, 512 MiB, GPT partition 1) mounted','c-dim']],
      see: P.sb ? ['Secure Boot: verify shim', 'LoadImage + StartImage'] : ['LoadImage + StartImage'] });

    if (P.sb) {
      ev('firmware', 'sec', 'Secure Boot: verify shim', 1740, 95, { crit: true, par: true,
        what: 'Before any image is started, the firmware checks its PE/COFF signature against the `db` allow-list and rejects anything whose hash or signer is in `dbx` (the revocation list). The chain of trust is: the platform owner holds the PK; PK signs the KEK(s); KEK(s) sign `db`/`dbx`. On most shipping machines `db` contains Microsoft’s UEFI CA, which is what lets a third-party shim run.',
        structs: 'PK (platform key) → KEK → db (allow) / dbx (revoke) · PE/COFF authenticode signature · CERT_EFI_IMAGE_SIGNER · dbx updates via `sbctl`/`dbxtool`',
        code: 'Status = SecurityArch->HashImage(...);      // SHA-256 of the image\nStatus = SecurityArch->VerifyImage(...);     // match against db, then dbx\nif (Status == EFI_SECURITY_VIOLATION) return; // -> "Forbidden Signature"',
        why: 'The infamous "Forbidden Signature / you need to load the kernel first" is this check failing on shim or GRUB after a dbx revocation. The fix is `mokutil --sb-state`, a shim update, or enrolling your own keys — not disabling Secure Boot as a first resort.',
        log: [[10,'fw','SecureBoot: enabled (SetupMode=User)','c-ok'],
              [40,'fw','SecureBoot: shimx64.efi signature OK — CN="Microsoft Windows UEFI CA"','c-ok'],
              [70,'fw','SecureBoot: dbx check — 1,104 revocations loaded','c-dim']],
        see: ['GRUB verifies kernel + initrd'] });
    }

    ev('firmware', 'uefi', 'LoadImage + StartImage', P.sb ? 1835 : 1780, 70, { crit: true,
      what: 'The BDS loads the chosen EFI application from the ESP into boot-services memory, relocates it, applies its relocations and IAT, and calls its entry point with the standard `(ImageHandle, SystemTable)` arguments. The firmware is now a library the bootloader calls into — and it is still fully in charge of the hardware.',
      structs: 'EFI_LOADED_IMAGE_PROTOCOL (ImageBase, ImageSize, ParentHandle, DeviceHandle) · EFI_SYSTEM_TABLE passed as the 2nd argument · boot-services memory type',
      code: 'Status = BS->LoadImage(FALSE, ParentHandle, &FilePath, NULL, 0, &ImageHandle);\nStatus = BS->StartImage(ImageHandle, &ExitDataSize, &ExitData);',
      why: 'Everything the bootloader knows about the machine it gets from this SystemTable. It is also the last moment firmware is running code on the CPU on its own terms.' });

  } else { /* ---------------- legacy BIOS / MBR path ---------------- */

    ev('firmware', 'cpu', 'Power good & CPU reset', 0, 8, { crit: true,
      what: 'Identical to UEFI at this instant: PWRGOOD, BSP released, execution begins at the reset vector 0xFFFFFFF0 in 16-bit real mode. The difference is what is mapped there — a legacy BIOS blob rather than a PI firmware volume.',
      why: 'The first 8 ms of a BIOS and a UEFI boot are the same hardware behaviour. The fork is what the flash contains.',
      log: [[0,'fw','PWRGOOD asserted — releasing BSP from reset','c-fw']] });

    ev('firmware', 'cpu', 'POST (Power-On Self Test)', 8, 620, { crit: true,
      what: 'The legacy BIOS runs its POST: CPU and register tests, RAM countdown and pattern test, chipset init, then option-ROM execution. Option ROMs are 16-bit x86 code blobs in PCI expansion ROM BARs and the system BIOS image; each is scanned for the 0x55AA signature and executed at 0xC0000-ish. A disk controller’s option ROM is what historically gave you INT 13h disk services.',
      structs: 'Option ROM header 0x55 0xAA at offset 0 · BIOS data area (BDA) at 0040:0000 · EBDA below 0x9FC00 · INT vectors in the IVT at 0000:0000',
      code: 'for (seg = 0xC000; seg < 0xF000; seg += 0x10) {\n  if (*(u16*)(seg<<4) == 0xAA55) exec_option_rom(seg<<4);  // PCI ROM scan\n}',
      why: 'The classic "hangs at the RAM count" or "beeps 3 times and stops" failure lives here. It is also why an old SCSI or RAID card option ROM can dominate boot time — it runs single-threaded 16-bit code.',
      log: [[30,'fw','POST: CPU0 ID 0x90672, 8 cores / 16 threads','c-dim'],
            [210,'fw','POST: memory test 32768 MB OK','c-dim'],
            [540,'fw','POST: option ROMs executed: 4','c-dim']] });

    ev('firmware', 'dev', 'INT 13h / device init', 620, 240, { par: true,
      what: 'BIOS services are installed: INT 10h (video), INT 13h (disk), INT 15h (memory/e820), INT 16h (keyboard). The IVT at physical 0 holds 256 vectors. Disk access is via CHS or LBA packets through INT 13h — the bootloader has no filesystem driver and must read raw sectors.',
      structs: 'IVT at 0000:0000 (256 × 4-byte far pointers) · E820 map via INT 15h, EAX=E820 · INT 13h AH=42h extended read (LBA) · drive numbers 0x80, 0x81…',
      code: 'mov eax, 0xE820 ; mov edi, buffer ; mov ecx, 24 ; int 0x15  ; get memory map\nmov ah, 0x42    ; extended read\n  ; DAP: {size, packets, LBA, seg:off}',
      why: 'This is the root constraint of the MBR path: 446 bytes of bootstrap, no filesystem, raw sector reads, and a 512-byte read buffer at 0x7C00. Everything clever about GRUB’s two-stage design exists to escape it.' });

    ev('firmware', 'uefi', 'INT 19h — load the MBR', 1520, 90, { crit: true,
      what: 'INT 19h (the bootstrap loader service) reads the first sector of the boot drive — LBA 0, the MBR — into memory at 0x7C00 and jumps there. The BIOS only checks the last two bytes are the 0xAA55 boot signature; it validates nothing else. The MBR holds 446 bytes of bootstrap code plus a 64-byte partition table with four entries.',
      structs: 'MBR @ LBA 0: 446 B code | 64 B partition table (4 × 16 B) | 2 B 0xAA55 · loaded at 0x7C00 · DS=ES=CS=0, SS=SP=0x7C00',
      code: '; the entire MBR bootstrap, compressed into 446 bytes\nmov ax, 0x07C0 ; mov ds, ax ; mov es, ax ; mov ss, ax ; mov sp, 0x7C00\nmov bx, 0x7C00 ; ... read the active partition\'s VBR via INT 13h ...\njmp 0x0000:0x7C00',
      why: 'The 446-byte limit is why GRUB needs stage 1.5 / core.img, and why "reinstall the bootloader" (`grub-install`) is a different operation from "reinstall GRUB’s files". It is also why MBR disks cap at 2 TiB — the partition table uses 32-bit LBA.',
      log: [[10,'fw','INT 19h: reading LBA 0 from 0x80 (disk 0)','c-dim'],
            [50,'fw','MBR: 0xAA55 signature OK, active partition = 2','c-fw']],
      see: ['Partition VBR (stage 1)'] });

    ev('firmware', 'uefi', 'Partition VBR (stage 1)', 1610, 70, { crit: true,
      what: 'The MBR bootstrap finds the active (bootable) partition and loads its Volume Boot Record — GRUB’s stage 1, again 446 bytes — to 0x7C00, overwriting the MBR, and jumps to it. Stage 1 knows only how to read sectors via INT 13h and where to find core.img.',
      structs: 'VBR @ partition LBA 0 · stage1 embeds the absolute LBA of core.img · INT 13h read buffer',
      code: '; stage1 is a stub: read N sectors starting at EMBEDDED_LBA to 0x8000\nmov ax, 0x301        ; read 1 sector\nmov cx, SECTORS      ; loop counter\nmov bx, 0x8000       ; destination\nint 0x13\njmp 0x0000:0x8000',
      why: 'Two 446-byte stubs, each only able to load the next, is the whole reason legacy bootloading looks so baroque. Each link in the chain is size-limited by the sector it lives in.' });

    ev('firmware', 'uefi', 'core.img (stage 1.5)', 1680, 170, { crit: true,
      what: 'Stage 1 loads GRUB’s core.img to 0x8000. This is the escape hatch: core.img is unbounded (it lives in the post-MBR gap or a BIOS boot partition) and contains filesystem drivers and disk drivers, so from here GRUB can read `/boot/grub` by *filename* rather than by sector number.',
      structs: 'core.img = boot.img + kernel.img + modules (ext2.mod, fat.mod, normal.mod, linux.mod, …) · loaded at 0x8000 · BIOS boot partition (GUID 21686148-…) on GPT',
      code: 'grub> ls\n(hd0,msdos2)\ngrub> cat /boot/grub/grub.cfg      # works because core.img has ext2.mod',
      why: 'The sector-number vs filename distinction is the practical one: with a filesystem driver, moving the kernel on disk does not break the bootloader. Without one (pure MBR), it does.',
      log: [[20,'fw','GRUB stage1: loading core.img (32 KiB) from LBA 2048','c-dim'],
            [120,'fw','GRUB: filesystem ext2 detected on (hd0,msdos2)','c-fw']] });
  }
  return ev.end;
}
