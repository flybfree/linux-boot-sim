/* ==========================================================================
   boot/lab — data model, part 5: the load chain.

   The timeline answers *when*. The memory map answers *where it lands*. This
   answers the question people actually ask: **where did it come from?**

   Each row attaches a provenance descriptor to an existing event: which
   medium, which partition, which filesystem, which path, what format, what
   size, where it ends up, who performed the load, and how — if at all — it
   was verified.

   Rows are *attached* to events by name rather than declared inline, so the
   chain stays one readable story instead of forty scattered fields, and so a
   row whose event does not exist in this profile simply disappears — the same
   pruning rule `see:` links use.

   The `by` / `delivers` pair is not decoration. It makes the chain checkable:
   an actor may only perform a load if an earlier row delivered it. "GRUB loads
   vmlinuz" is only legal if something before it loaded GRUB.
   ========================================================================== */

/* The media. `c` matches the phase colour of the era that reads it. */
const DEVICES = {
  cpu:    { n: 'CPU / silicon',   sub: 'reset vector, microcode, cache-as-RAM', c: '#f0a35e' },
  spi:    { n: 'SPI flash',       sub: '256 Mbit NOR, memory-mapped below 4 GiB', c: '#f0a35e' },
  nvram:  { n: 'UEFI NVRAM',      sub: 'BootOrder, Boot####, PK/KEK/db/dbx, MOK', c: '#f0a35e' },
  esp:    { n: 'NVMe p1 — ESP',   sub: 'FAT32, 512 MiB — the only partition firmware can read', c: '#e879a0' },
  mbr:    { n: 'NVMe LBA 0',      sub: 'the MBR: 446 B code + 64 B table + 0xAA55', c: '#e879a0' },
  gap:    { n: 'post-MBR gap',    sub: 'LBA 1–2047 — where core.img hides', c: '#e879a0' },
  boot:   { n: 'NVMe p2 — /boot', sub: 'ext4, 2 GiB — vmlinuz, initrd, grub/', c: '#e879a0' },
  root:   { n: 'NVMe p3 — root',  sub: 'ext4, 1.7 TiB — /etc, /usr, /lib', c: '#6fd3a8' },
  luks:   { n: 'LUKS2 container', sub: 'AES-XTS-256, Argon2id, 2 key slots', c: '#6fd3a8' },
  lvm:    { n: 'LVM vg0/root',    sub: 'device-mapper, 2 × 1 MiB metadata copies per PV', c: '#6fd3a8' },
  ird:    { n: 'initramfs',       sub: 'the cpio unpacked into RAM — a whole throwaway Linux', c: '#7cc4ff' },
  ram:    { n: 'RAM',             sub: '32 GiB DDR5-5600 — where everything already is', c: '#4cc2ff' },
  net:    { n: 'Network',         sub: 'DHCP + iSCSI target at 192.168.3.1:3260', c: '#7cc4ff' },
  kern:   { n: 'built into vmlinux', sub: 'compiled-in — never read from any disk', c: '#6fd3a8' },
};

/* Actors. `cpu` is the seed; every other actor must be delivered by a row. */
const SEED_ACTORS = ['cpu'];

/* --------------------------------------------------------------------------
   The chain. `ev` is an event name; the row appears only if that event exists
   in the current profile. `when` narrows it further.
   -------------------------------------------------------------------------- */
const LOADS = [
  /* ---------------------------- firmware ---------------------------- */
  { ev: 'Power good & CPU reset', by: 'cpu', delivers: 'fw',
    dev: 'cpu', loc: 'the reset vector 0xFFFFFFF0, decoded from the SPI flash',
    art: 'the first instruction — a far jump into SEC', fmt: '16-bit real mode', size: 16,
    dst: 'executed in place by the BSP', mem: null,
    verify: 'nothing — this is the trust root',
    cmd: 'sudo dmesg | head -1',
    note: 'Nothing is loaded yet: there is no RAM, no filesystem, no concept of a file. The CPU fetches 16 bytes below 4 GiB because the silicon says so, and that address is the one thing in this whole story nobody can configure.' },

  { ev: 'SEC — security phase', when: P => P.fw === 'uefi', by: 'fw', delivers: 'fw',
    dev: 'spi', loc: 'the boot firmware volume (FV), memory-mapped below 4 GiB',
    art: 'SEC core + the FV directory walker', fmt: 'PE32+ / RAW, LZMA-compressed', size: 96 * 1024,
    dst: 'cache-as-RAM at 0xFE000000', mem: 'Cache-as-RAM (SEC/PEI)',
    verify: 'Boot Guard IBB (verified on fused platforms); always measured to TPM PCR[0]',
    cmd: 'sudo dmesg | grep -i "measured boot"',
    note: 'Read straight out of the flash, because DRAM cannot be trusted yet. The chicken-and-egg — firmware needs RAM, RAM needs firmware — is broken by pretending the CPU cache is memory.' },

  { ev: 'POST (Power-On Self Test)', when: P => P.fw === 'bios', by: 'fw', delivers: 'fw',
    dev: 'spi', loc: 'the system BIOS ROM, shadowed out of 0xF0000–0xFFFFF',
    art: 'the legacy POST blob', fmt: '16-bit x86, position-fixed', size: 128 * 1024,
    dst: 'shadow RAM at 0xC0000–0xEFFFF', mem: 'System BIOS ROM',
    verify: 'nothing',
    cmd: 'sudo dmesg | grep -i e820 | head',
    note: 'The whole BIOS is one 16-bit blob copied from flash into the upper 64 KiB of the first megabyte so the CPU can reach it quickly. That shadowing is why the first megabyte is still unusable on a modern machine.' },

  { ev: 'PEI — silicon init', when: P => P.fw === 'uefi', by: 'fw', delivers: 'fw',
    dev: 'spi', loc: 'firmware volumes in the SPI flash',
    art: 'PEIMs — silicon init, microcode patch', fmt: 'PE32+ compressed', size: 512 * 1024,
    dst: 'CAR, then permanent RAM once PeiInstallPeiMemory() runs', mem: 'Cache-as-RAM (SEC/PEI)',
    verify: 'measured to PCR[0]/PCR[1]',
    cmd: 'sudo dmesg | grep -i microcode',
    note: 'CPU microcode arrives here, out of the flash — or, on modern distros, from the initramfs via the early-load path, which is why a microcode bug is fixed by a firmware update or a package, and you should know which one you are relying on.' },

  { ev: 'PEI — memory training (MRC)', when: P => P.fw === 'uefi', by: 'fw', delivers: 'fw',
    dev: 'spi', loc: 'the MRC binary in the FV, plus cached training results in NVRAM',
    art: 'Memory Reference Code', fmt: 'PE32+', size: 256 * 1024,
    dst: 'CAR', mem: 'Cache-as-RAM (SEC/PEI)',
    verify: 'nothing',
    cmd: 'sudo dmesg | grep -i "Memory:", head',
    note: 'The DIMMs’ SPD EEPROMs are read over SMBus and the results are cached back into the flash. A warm boot reads the cache; clearing CMOS throws it away and you pay for full training again.' },

  { ev: 'DXE core + driver dispatch', when: P => P.fw === 'uefi', by: 'fw', delivers: 'fw',
    dev: 'spi', loc: 'the DXE firmware volume',
    art: 'DXE core + 148 DXE drivers', fmt: 'PE32+ relocatable', size: 1.2 * 1024 * 1024,
    dst: '0x000C0000 — boot-services code', mem: 'UEFI DXE core + drivers',
    verify: 'measured to PCR[1]; verified only if the vendor signs its own FVs',
    cmd: 'sudo mount -t efivarfs efivarfs /sys/firmware/efi/efivars && ls /sys/firmware/efi/efivars | head',
    note: 'UEFI drivers are ordinary PE32+ images dispatched out of a firmware volume — the same container Windows uses. That is what makes UEFI an application environment rather than an interrupt shim, and it is why a bootloader can be an ordinary program that reads filesystems itself.' },

  { ev: 'INT 13h / device init', when: P => P.fw === 'bios', by: 'fw', delivers: 'fw',
    dev: 'spi', loc: 'PCIe expansion ROM BARs, scanned for the 0x55AA signature',
    art: 'option ROMs (VGA, storage, PXE)', fmt: '16-bit x86 blobs', size: 192 * 1024,
    dst: '0xC0000–0xEFFFF', mem: 'Option ROMs (PCI expansion)',
    verify: 'nothing',
    cmd: 'dmesg | grep -i "option rom"',
    note: 'Disk access on the legacy path comes from a 16-bit blob shipped by the card vendor, executed because two bytes matched. There is no filesystem, no signature, and no way to ask it what it is doing.' },

  { ev: 'ACPI table build', when: P => P.fw === 'uefi', by: 'fw', delivers: 'fw',
    dev: 'spi', loc: 'AML and the chipset’s own tables, assembled at boot',
    art: 'RSDP, XSDT, DSDT, MADT, SRAT, DMAR …', fmt: 'ACPI tables + AML bytecode', size: 128 * 1024,
    dst: '0x76FF0000 — the ACPI/NVS region', mem: 'ACPI tables / NVS (reserved)',
    verify: 'nothing — the kernel trusts these absolutely',
    cmd: 'sudo acpidump | head -20; dmesg | grep -i ACPI',
    note: 'The tables the kernel relies on to know how many CPUs exist are *fabricated at boot by the vendor’s firmware*. When Linux miscounts cores or gets IOMMU groups wrong, this is the document that lied, and `acpidump` is how you read it.' },

  { ev: 'BDS — boot device selection', when: P => P.fw === 'uefi', by: 'fw', delivers: 'fw',
    dev: 'nvram', loc: 'the BootOrder and Boot0001 variables',
    art: 'the boot policy — a device path to an EFI application', fmt: 'UEFI variable', size: 512,
    dst: 'BDS’s decision, not memory', mem: null,
    verify: 'the variable is only authenticated if it was written under a PK/KEK signature',
    cmd: 'sudo efibootmgr -v',
    note: 'Which OS boots is stored in battery-backed NVRAM, not in a file. That is why `efibootmgr` edits survive a disk wipe, why a CMOS clear restores factory defaults, and why a machine can boot Windows again after a firmware update.' },

  { ev: 'Secure Boot: verify shim', when: P => P.sb, by: 'fw', delivers: 'shim',
    dev: 'esp', loc: '\\EFI\\ubuntu\\shimx64.efi',
    art: 'shim — the second-stage verifier', fmt: 'PE/COFF, Authenticode-signed by Microsoft', size: 940 * 1024,
    dst: 'boot-services code, address chosen by LoadImage', mem: 'UEFI boot services code + data',
    verify: 'Authenticode against db, then checked against dbx (1,104 revocations loaded)',
    cmd: 'sbverify --list /boot/efi/EFI/ubuntu/shimx64.efi; mokutil --sb-state',
    note: 'The distro cannot get its own key into every machine, so it pays Microsoft to sign one small program — shim — and shim carries the distro’s key. That indirection is the whole reason Secure Boot works on Linux, and the whole reason "Forbidden Signature" happens when a dbx revocation hits shim.' },

  { ev: 'LoadImage + StartImage', by: P => P.sb ? 'shim' : 'fw', delivers: 'grub',
    dev: 'esp', loc: P => P.sb ? '\\EFI\\ubuntu\\grubx64.efi' : '\\EFI\\ubuntu\\grubx64.efi',
    art: 'GRUB, as an EFI application', fmt: 'PE32+', size: 1.1 * 1024 * 1024,
    dst: 'boot-services code near 0x60000000', mem: 'UEFI boot services code + data',
    verify: P => P.sb ? 'shim checks its embedded cert and the MOK list, then falls back to db' : 'nothing — Secure Boot is off',
    cmd: 'ls -l /boot/efi/EFI/ubuntu/',
    note: 'The ESP is FAT32 because that is the one filesystem every UEFI implementation can read. It is not a preference or a legacy accident — it is the reason /boot/efi exists at all, and why you can never make it ext4.' },

  /* ---------------------- legacy bootloader chain ---------------------- */
  { ev: 'INT 19h — load the MBR', when: P => P.fw === 'bios', by: 'fw', delivers: 'mbr',
    dev: 'mbr', loc: 'LBA 0 of the boot disk',
    art: 'the MBR bootstrap', fmt: 'raw sector — 446 B code + 64 B table + 0xAA55', size: 512,
    dst: '0x7C00, then jumped to', mem: 'MBR / VBR @ 0x7C00',
    verify: 'the BIOS checks only that the last two bytes are 0xAA55',
    cmd: 'sudo dd if=/dev/nvme0n1 bs=512 count=1 status=none | hexdump -C | tail -2',
    note: '512 bytes, of which 446 are code, read by a firmware that validates nothing but a magic number. Every strange thing about legacy bootloading follows from this one constraint.' },

  { ev: 'Partition VBR (stage 1)', when: P => P.fw === 'bios', by: 'mbr', delivers: 'stage1',
    dev: 'boot', loc: 'the VBR — partition 2, LBA 0 of the partition',
    art: 'GRUB stage 1 (boot.img)', fmt: 'raw sector', size: 512,
    dst: '0x7C00, overwriting the MBR that loaded it', mem: 'MBR / VBR @ 0x7C00',
    verify: 'nothing',
    cmd: 'sudo dd if=/dev/nvme0n1p2 bs=512 count=1 status=none | hexdump -C | head -3',
    note: 'Another 446-byte stub whose only knowledge is the absolute LBA of core.img, baked in at `grub-install` time. Move the file and the boot breaks — which is exactly why the next link exists.' },

  { ev: 'core.img (stage 1.5)', when: P => P.fw === 'bios', by: 'stage1', delivers: 'grub',
    dev: 'gap', loc: 'the post-MBR gap, LBA 1–2047 (or a BIOS boot partition on GPT)',
    art: 'core.img — kernel.img + filesystem drivers', fmt: 'GRUB core image', size: 32 * 1024,
    dst: '0x8000', mem: 'core.img (stage 1.5) @ 0x8000',
    verify: 'nothing',
    cmd: 'sudo fdisk -l /dev/nvme0n1; ls /boot/grub/x86_64-efi/ | head',
    note: 'The escape hatch: unbounded space hiding in the gap between the MBR and the first partition, big enough to hold an ext2 driver. From here GRUB reads files by *name* instead of by sector number — and a kernel that moves on disk stops breaking the boot.' },

  /* ---------------------------- bootloader ---------------------------- */
  { ev: 'GRUB enters (EFI application)', by: 'grub', delivers: 'grub',
    dev: 'ram', loc: 'already resident — the loader put it there',
    art: 'GRUB’s own command environment', size: 1.1 * 1024 * 1024,
    dst: P => P.fw === 'uefi' ? 'runs from boot-services memory' : 'runs from 0x8000, still in 16-bit real mode',
    mem: P => P.fw === 'uefi' ? 'UEFI boot services code + data' : 'core.img (stage 1.5) @ 0x8000',
    verify: 'already done by whoever loaded it',
    fmt: P => P.fw === 'uefi' ? 'PE32+ in memory' : 'GRUB core image, flat binary',
    cmd: 'grub> ls\ngrub> cat (hd0,gpt2)/boot/grub/grub.cfg',
    note: 'Press `c` at the GRUB menu and you are inside a small interactive OS with its own shell, its own device names and its own filesystem drivers. Booting a kernel by hand from that prompt is the single most useful recovery skill on this list.' },

  { ev: 'Read grub.cfg + modules', by: 'grub', delivers: 'grub',
    dev: 'boot', loc: '/boot/grub/grub.cfg and /boot/grub/x86_64-efi/*.mod',
    art: 'the menu, the command line, and GRUB modules', fmt: 'INI text + ELF-32 relocatable', size: 1.4 * 1024 * 1024,
    dst: 'GRUB’s heap', mem: null,
    verify: 'nothing — grub.cfg is unsigned and world-readable',
    cmd: 'ls -l /boot/grub/grub.cfg; grep -c menuentry /boot/grub/grub.cfg',
    note: 'GRUB reads ext4 with its *own* driver — the firmware cannot. And the file that decides your kernel command line is plain unsigned text, which is why `GRUB_PASSWORD` and Secure Boot are two different defences against two different attackers.' },

  { ev: 'GRUB verifies kernel + initrd', when: P => P.sb, by: 'grub', delivers: 'grub',
    dev: 'boot', loc: 'the Authenticode signature embedded in /boot/vmlinuz-6.11.0-14-generic',
    art: 'a PE/COFF signature appended to an ELF kernel', fmt: 'Authenticode + .sbat section', size: 4 * 1024,
    dst: 'a verdict, not data', mem: null,
    verify: 'shim’s embedded cert, then the MOK list, then db',
    cmd: 'sbverify --list /boot/vmlinuz-$(uname -r); sbverify --list /boot/initrd.img-$(uname -r)',
    note: 'A kernel is an ELF binary carrying a *PE/COFF* signature — two formats in one file, because the verifier is firmware. Note what is absent: the initramfs is not signed, so anything that can write /boot can still own the machine.' },

  { ev: 'Load vmlinuz into memory', by: 'grub', delivers: 'kernel',
    dev: 'boot', loc: '/boot/vmlinuz-6.11.0-14-generic',
    art: 'bzImage — real-mode setup + a compressed vmlinux', fmt: 'bzImage (self-decompressing)', size: 9.4 * 1024 * 1024,
    dst: '0x100000, with setup at 0x90000 and the cmdline at 0x9A000', mem: 'compressed kernel (bzImage)',
    verify: P => P.sb ? 'yes — the PE/COFF signature, checked by GRUB before it will load it' : 'nothing',
    cmd: 'file /boot/vmlinuz-$(uname -r); readelf -l /boot/vmlinux-$(uname -r) | head',
    note: 'The addresses are an ABI frozen in the 1990s: setup low, compressed kernel at 1 MiB, because that is where a 1995 PC could put a big image and still leave the first megabyte for BIOS data. Every modern bootloader still obeys it.' },

  { ev: 'Load initrd', when: P => !P.noInitrd, by: 'grub', delivers: 'initrd',
    dev: 'boot', loc: '/boot/initrd.img-6.11.0-14-generic',
    art: 'a whole throwaway Linux — /init, /bin, /lib/modules', fmt: 'cpio newc, zstd/gzip', size: 34 * 1024 * 1024,
    dst: '0x37E00000; address written to boot_params+0x218', mem: 'initrd (compressed cpio)',
    verify: 'nothing — initramfs images are not signed',
    cmd: 'lsinitrd | head -20; ls -l /boot/initrd.img-$(uname -r)',
    note: '34 MiB of userspace loaded before the kernel can read a disk, because the kernel cannot read the disk without drivers, and cannot read the drivers from the disk. The initramfs is not bloat — it is the only way out of that cycle.' },

  { ev: 'Load initrd — file not found', when: P => P.noInitrd, by: 'grub', delivers: null,
    dev: 'boot', loc: '/boot/initrd.img-6.11.0-14-generic — absent',
    art: 'nothing: the file is not there', fmt: '—', size: 0,
    dst: 'boot_params.hdr.ramdisk_image stays 0', mem: null,
    verify: '—',
    cmd: 'ls -l /boot | grep $(uname -r)',
    note: 'vmlinuz and initrd.img are two files that must always move together and nothing enforces it. A killed `apt install linux-image-…` leaves exactly this pair, and the machine then looks healthy for two more seconds before it panics.' },

  { ev: 'Build boot_params (the zero page)', by: 'grub', delivers: 'kernel',
    dev: P => P.fw === 'uefi' ? 'ram' : 'spi',
    loc: P => P.fw === 'uefi'
      ? 'assembled from the UEFI memory map + GetVariable'
      : 'assembled from INT 15h, EAX=E820',
    art: 'struct boot_params — the whole firmware→kernel contract', fmt: 'one 4 KiB page', size: 4096,
    dst: '0x10000; e820 at +0x2d0, acpi_rsdp at +0x70, secure_boot at +0x1ec', mem: 'zero page — struct boot_params',
    verify: 'nothing — the kernel believes every byte of it',
    cmd: 'dmesg | grep -i e820',
    note: 'One page of memory is the entire handover. The kernel has no way to check it, which is why a truncated e820 gives you a machine that boots and sees 3 GiB of 32, and why `dmesg | grep e820` is the first thing to read when memory looks wrong.' },

  /* ------------------------------ kernel ------------------------------ */
  { ev: 'startup_32 / startup_64', by: 'kernel', delivers: 'kernel',
    dev: 'ram', loc: 'the real-mode block GRUB placed at 0x90000',
    art: 'head_64.S — the 32-bit and 64-bit entry code', fmt: 'position-dependent assembly', size: 8 * 1024,
    dst: 'runs in place, then jumps to 0xffffffff81000000', mem: 'kernel real-mode code (setup)',
    verify: 'nothing',
    cmd: 'sudo nm /usr/lib/debug/boot/vmlinux-$(uname -r) | grep startup_64',
    note: 'The last hand-written assembly the boot ever runs. It turns on paging, and from that instruction onward the physical addresses firmware used become a detail.' },

  { ev: 'Decompress the kernel', by: 'kernel', delivers: 'kernel',
    dev: 'ram', loc: 'the compressed image GRUB left at 0x100000',
    art: 'vmlinux — the real kernel', fmt: 'ELF-64, LZ4/zstd-compressed inside bzImage', size: 42 * 1024 * 1024,
    dst: '0x200000, randomised by KASLR', mem: 'decompressed vmlinux',
    verify: 'nothing — the decompressor trusts its own input',
    cmd: 'ls -l /boot/System.map-$(uname -r)',
    note: 'The kernel carries its own decompressor, so the bootloader only ever sees a small compressed stub. That is why `file` calls vmlinuz a "self-extracting kernel" and why the memory map shows the image moving from 1 MiB to 2 MiB mid-boot.' },

  { ev: 'setup_arch() — memory map + cmdline', by: 'kernel', delivers: 'kernel',
    dev: 'ram', loc: 'the zero page at 0x10000',
    art: 'the e820 map, the command line, the RSDP pointer', fmt: 'struct boot_params fields', size: 4096,
    dst: 'the kernel’s memblock and boot arguments', mem: 'zero page — struct boot_params',
    verify: 'nothing',
    cmd: 'cat /proc/cmdline; cat /proc/iomem | head',
    note: 'Everything the kernel thinks it knows about the machine arrives in this one page, unverified. `cat /proc/cmdline` is the user-visible half of it, and the reason editing a line at the GRUB menu can rescue any boot.' },

  { ev: 'ACPI interpreter + subsystem init', by: 'kernel', delivers: 'kernel',
    dev: 'ram', loc: 'the ACPI tables at 0x76FF0000, found via acpi_rsdp_addr',
    art: 'DSDT and SSDT — AML bytecode', fmt: 'ACPI Differentiated Descriptor', size: 96 * 1024,
    dst: 'the AML interpreter’s namespace', mem: 'ACPI tables / NVS (reserved)',
    verify: 'nothing',
    cmd: 'sudo acpidump > /tmp/acpi.dat; iasl -d /tmp/acpi.dsl',
    note: 'The kernel runs a bytecode interpreter written by a third party over tables the vendor’s firmware invented this morning. Most "Linux sees the wrong hardware" bugs are here, and the tables are readable.' },

  { ev: 'do_initcalls() — driver probe', by: 'kernel', delivers: 'kernel',
    dev: 'kern', loc: 'compiled into vmlinux — never read from any disk',
    art: 'built-in drivers: NVMe, AHCI, XHCI, ext4, i915', fmt: 'initcall table entries', size: 6 * 1024 * 1024,
    dst: 'kernel text and data', mem: 'decompressed vmlinux',
    verify: 'nothing — it is already running',
    cmd: 'grep "=y" /boot/config-$(uname -r) | head; lsmod | head',
    note: 'These drivers came from the kernel image itself, which is the distinction that matters: `=y` code is available before the root filesystem exists, `=m` code is not. Anything needed to mount root must be `=y` or must be in the initramfs — there is no third option.' },

  { ev: 'Unpack initramfs into rootfs', when: P => !P.noInitrd, by: 'kernel', delivers: 'init',
    dev: 'ird', loc: 'the cpio at 0x37E00000 that GRUB left behind',
    art: 'the initramfs — /init, /bin, /lib, /lib/modules', fmt: 'cpio newc → tmpfs', size: 118 * 1024 * 1024,
    dst: 'rootfs at 0x03000000', mem: 'rootfs (initramfs tmpfs)',
    verify: 'nothing',
    cmd: 'lsinitrd | wc -l; lsinitrd | grep "nvme.ko"',
    note: 'A 34 MiB compressed archive becomes 118 MiB of live filesystem in RAM. It is the only filesystem the kernel creates before there is a disk, and it is deleted later — which is why an initramfs that never gets freed is a memory leak you can measure.' },

  { ev: 'run_init_process() — /init from the initramfs', when: P => !P.noInitrd, by: 'kernel', delivers: 'init',
    dev: 'ird', loc: '/init inside the unpacked initramfs',
    art: 'a shell script, becoming PID 1', fmt: '/bin/sh script', size: 24 * 1024,
    dst: 'PID 1’s address space', mem: 'rootfs (initramfs tmpfs)',
    verify: 'nothing',
    cmd: 'mkdir /tmp/i && cd /tmp/i && zcat /boot/initrd.img-$(uname -r) | cpio -idm ./init && less init',
    note: 'PID 1 has exec’d three times by now and never changed its PID. The kernel tries /init, then /sbin/init, then /bin/sh, then /bin/bash — which is why a missing /init gives "No working init found" rather than a clear error.' },

  /* ---------------------------- initramfs ---------------------------- */
  { ev: '/init runs (dracut/mkinitcpio)', by: 'init', delivers: 'init',
    dev: 'ird', loc: 'the initramfs rootfs — /init, /conf.d, /hooks',
    art: 'the dracut init script and its hook set', fmt: 'shell', size: 24 * 1024,
    dst: 'PID 1, still', mem: 'rootfs (initramfs tmpfs)',
    verify: 'nothing',
    cmd: 'rd.break on the kernel command line, then ls /',
    note: 'Add `rd.break` or `rd.shell` to the command line and you get a shell inside a working Linux before the real root is mounted. It is the best debugging environment in this whole area and almost nobody uses it.' },

  { ev: 'Load storage + input modules', by: 'init', delivers: 'init',
    dev: 'ird', loc: '/usr/lib/modules/6.11.0-14-generic/… inside the initramfs',
    art: 'nvme.ko, ahci.ko, ext4.ko, usbhid.ko, xhci-hcd.ko', fmt: 'ELF-64 relocatable kernel modules', size: 28 * 1024 * 1024,
    dst: 'the kernel module area (vmalloc)', mem: null,
    verify: P => P.sb ? 'module signatures are checked only with CONFIG_MODULE_SIG_FORCE; distros usually taint instead' : 'nothing',
    cmd: 'lsmod | head; modinfo nvme | head -4',
    note: 'The drivers that make the disk readable are themselves read from RAM, because the disk is not yet readable. Note USB HID in the list: without it you cannot type a passphrase, which is the most common reason a hand-built initramfs cannot unlock a disk.' },

  { ev: 'systemd-udevd cold-plug', by: 'init', delivers: 'init',
    dev: 'ird', loc: '/lib/udev/rules.d and /etc/udev/rules.d inside the initramfs',
    art: 'udev rules that name devices', fmt: 'udev rule files', size: 180 * 1024,
    dst: 'the udev database in /run/udev, and /dev nodes', mem: null,
    verify: 'nothing',
    cmd: 'udevadm info --query=all --name=/dev/nvme0n1p3 | head',
    note: 'This is what turns a raw `nvme0n1p3` into `/dev/disk/by-uuid/3f2a…`, which is what `root=UUID=` actually names. Device names are assigned in probe order and are not stable; the symlinks are.' },

  { ev: 'LUKS passphrase prompt', when: P => P.root === 'luks', by: 'init', delivers: 'init',
    dev: 'luks', loc: 'the LUKS2 header at the start of /dev/nvme0n1p3',
    art: 'JSON metadata + key slots; then the master key', fmt: 'LUKS2 (magic LUKS\xba\xbe)', size: 16 * 1024 * 1024,
    dst: 'the kernel keyring, then a dm-crypt target', mem: null,
    verify: 'the passphrase, stretched with Argon2id (4 s / 1 GiB / 4 threads)',
    cmd: 'cryptsetup luksDump /dev/nvme0n1p3',
    note: 'The header is read before anything is decrypted, and it tells you the KDF cost — which is the security of your passphrase, not a performance knob. Almost all of the 1.25 s here is a human typing, charged to the kernel bucket.' },

  { ev: 'Open the LUKS container', when: P => P.root === 'luks', by: 'init', delivers: 'init',
    dev: 'luks', loc: 'the dm-crypt table written against /dev/nvme0n1p3',
    art: 'a transparent block device', fmt: 'device-mapper target', size: 4096,
    dst: '/dev/mapper/cryptroot', mem: null,
    verify: 'already done',
    cmd: 'dmsetup table cryptroot; cryptsetup status cryptroot',
    note: 'Encryption sits *below* the filesystem, so LVM, ext4 and journald never learn it exists. That layering is why full-disk encryption is a partitioning decision rather than an application one.' },

  { ev: 'Assemble RAID / activate LVM', when: P => P.raid || P.lvm, by: 'init', delivers: 'init',
    dev: 'lvm', loc: 'the PV metadata labels — 2 × 1 MiB copies near the start of each device',
    art: 'volume group and logical volume metadata', fmt: 'LVM text metadata', size: 1024 * 1024,
    dst: '/dev/vg0/root — a new device-mapper node', mem: null,
    verify: 'nothing',
    cmd: 'pvs; vgs; lvs; dmsetup ls',
    note: 'The root filesystem does not exist as a device until this row finishes. LVM keeps two metadata copies per PV precisely because losing them makes every LV unreadable — and `vgcfgrestore` from a backup is the only way back.' },

  { ev: 'fsck the root filesystem', by: 'init', delivers: 'init',
    dev: 'root', loc: 'the ext4 superblock at byte 1024 of the partition, plus the journal',
    art: 'the filesystem state and a journal replay', fmt: 'ext4 superblock + journal', size: 4096,
    dst: 'the page cache, then back to disk', mem: null,
    verify: 'checksums on the superblock and, with metadata_csum, every metadata block',
    cmd: 'sudo tune2fs -l /dev/nvme0n1p3 | grep -E "state|checked|interval"',
    note: 'Normally a no-op: a clean unmount means fsck reads one field and exits. If it takes minutes every boot, `Maximum mount count` is forcing full checks — a tuning mistake, not a failing disk.' },

  { ev: 'Mount the real root', by: 'init', delivers: 'init',
    dev: P => P.root === 'luks' ? 'lvm' : 'root',
    loc: P => P.root === 'luks' ? '/dev/mapper/cryptroot (ext4)' : '/dev/nvme0n1p3 (ext4)',
    art: 'the real root filesystem', fmt: 'ext4', size: 4096,
    dst: 'mounted read-only on /mnt/sysroot', mem: null,
    verify: 'nothing',
    cmd: 'findmnt -t ext4; cat /etc/fstab',
    note: 'Read-only first, deliberately: the real / is remounted read-write later, and `errors=remount-ro` can only downgrade a filesystem that started read-only. This is the moment the machine stops depending on RAM for its files.' },

  { ev: 'switch_root — hand over to the real init', by: 'init', delivers: 'systemd',
    dev: 'root', loc: '/sbin/init on the real root — a symlink to /lib/systemd/systemd',
    art: 'PID 1, for real this time', fmt: 'ELF-64 PIE', size: 2.1 * 1024 * 1024,
    dst: 'PID 1’s address space, after delete_tree() frees the initramfs', mem: 'freed initramfs RAM',
    verify: 'nothing',
    cmd: 'ls -l /sbin/init; systemctl --version | head -1',
    note: 'switch_root deletes the initramfs before exec’ing, which is the only reason 118 MiB of throwaway Linux does not leak into every running system. `chroot` does not do that — which is why chroot is for rescue and switch_root is for booting.' },

  /* --------------------------- network root --------------------------- */
  { ev: '/init runs (dracut, net root)', by: 'init', delivers: 'init',
    dev: 'ird', loc: 'the initramfs rootfs — /init plus the netroot hooks',
    art: 'the dracut net-root script set', fmt: 'shell', size: 28 * 1024,
    dst: 'PID 1', mem: 'rootfs (initramfs tmpfs)',
    verify: 'nothing',
    cmd: 'cat /proc/cmdline',
    note: '`ip=dhcp root=/dev/nbd0` tells dracut not to look for a disk at all. The initramfs stops being a convenience and becomes the entire bootstrap.' },

  { ev: 'Load NIC + network modules', by: 'init', delivers: 'init',
    dev: 'ird', loc: '/usr/lib/modules/…/drivers/net plus iscsi_tcp.ko and nbd.ko, inside the initramfs',
    art: 'igc.ko, iscsi_tcp.ko, nbd.ko, nfsv4.ko', fmt: 'ELF-64 kernel modules', size: 22 * 1024 * 1024,
    dst: 'the kernel module area', mem: null,
    verify: 'nothing',
    cmd: 'lsinitrd | grep -E "igc|iscsi|nbd"',
    note: 'Strictly serial, and that is the whole cost: NIC driver before DHCP, DHCP before iSCSI, iSCSI before the root filesystem. A missing igc.ko is a machine that never boots, not a degraded one.' },

  { ev: 'DHCP + link up', by: 'init', delivers: 'init',
    dev: 'net', loc: 'the DHCP server on the boot network — option 17, root-path',
    art: 'an address, a router, and the iSCSI target name', fmt: 'DHCP ACK + options', size: 576,
    dst: 'the interface configuration', mem: null,
    verify: 'nothing — DHCP has no authentication as deployed',
    cmd: 'cat /var/lib/NetworkManager/internal-*state 2>/dev/null; nmcli dev show eno0',
    note: 'The disk’s identity arrives from an unauthenticated UDP broadcast. On a lab network that is fine; on a shared one it is the reason diskless boot wants a private VLAN or iBFT from the NIC firmware.' },

  { ev: 'iSCSI login + NBD connect', by: 'init', delivers: 'init',
    dev: 'net', loc: 'iqn.2024-01.net.lab:disk0 at 192.168.3.1:3260',
    art: 'a block device that is really a TCP stream', fmt: 'iSCSI (RFC 7143)', size: 0,
    dst: '/dev/sda — 41,943,040 logical blocks', mem: null,
    verify: 'CHAP, if configured — often not',
    cmd: 'iscsiadm -m session -P 3; lsblk -o NAME,TRAN',
    note: 'From here every read the filesystem performs is a network round trip. The disk is now a latency problem, and an initramfs that mounts read-only and lets systemd remount matters far more than it does on a local disk.' },

  { ev: 'Mount the network root', by: 'init', delivers: 'init',
    dev: 'net', loc: '/dev/sda2 — the iSCSI LUN',
    art: 'the root filesystem, over the network', fmt: 'ext4', size: 4096,
    dst: 'mounted read-only on /mnt/sysroot', mem: null,
    verify: 'nothing',
    cmd: 'lsblk -o NAME,TRAN,MOUNTPOINT',
    note: 'The cleanest proof that the initramfs is not optional: drivers, TCP/IP, DHCP and iSCSI all had to be in RAM, because none of them could be read from the disk being reached.' },

  /* ------------------------------ systemd ------------------------------ */
  { ev: 'systemd PID 1 starts', by: 'systemd', delivers: 'systemd',
    dev: 'root', loc: '/lib/systemd/systemd, reached through the /sbin/init symlink',
    art: 'PID 1 — the init system', fmt: 'ELF-64 PIE, dynamically linked', size: 2.1 * 1024 * 1024,
    dst: 'PID 1’s address space', mem: null,
    verify: 'nothing — nothing verifies PID 1',
    cmd: 'ls -l /sbin/init; systemctl --version',
    note: 'The end of the chain of trust, which is to say: nothing checks it. Everything above could be signed; the process that then starts every other process on the machine is trusted because it is on a disk only root can write.' },

  { ev: 'Load units + build the dependency graph', by: 'systemd', delivers: 'systemd',
    dev: 'root', loc: '/etc/systemd/system, then /run/systemd/system, then /lib/systemd/system',
    art: '~1,200 unit files, parsed into a dependency graph', fmt: 'INI text', size: 1.6 * 1024 * 1024,
    dst: 'PID 1’s heap', mem: null,
    verify: 'nothing',
    cmd: 'systemctl list-unit-files | head; systemctl show ssh.service -p FragmentPath',
    note: 'The search order is the lesson: /etc beats /run beats /lib, so `systemctl edit` (which writes a drop-in under /etc) always beats the packaged unit, and a stray file in /etc can silently override anything.' },

  { ev: 'sysinit.target — the API filesystems', by: 'systemd', delivers: 'systemd',
    dev: 'kern', loc: 'the kernel’s own pseudo-filesystems — no disk involved',
    art: 'proc, sysfs, devtmpfs, cgroup2, pstore, securityfs', fmt: 'virtual filesystems', size: 0,
    dst: '/proc, /sys, /dev, /sys/fs/cgroup', mem: null,
    verify: 'nothing',
    cmd: 'findmnt -t proc,sysfs,devtmpfs,cgroup2',
    note: 'These are not on any disk. They are windows into kernel data structures, mounted before anything else because almost every later tool reads them — which is why a failure here is fatal and a failure of a real mount usually is not.' },

  { ev: 'Mount /etc/fstab filesystems', by: 'systemd', delivers: 'systemd',
    dev: 'root', loc: '/etc/fstab, turned into .mount units by systemd-fstab-generator',
    art: 'five mount units, generated at boot', fmt: 'INI text → generated units in /run/systemd/generator', size: 2048,
    dst: 'the mount table', mem: null,
    verify: 'nothing',
    cmd: 'ls /run/systemd/generator/*.mount; findmnt',
    note: 'fstab is not read by the kernel at boot; a generator turns each line into a unit at every boot. That is why a bad fstab line becomes a *job* with a timeout — and why one dead UUID can stall the whole boot for 90 seconds.' },

  { ev: 'Parallel service start-up', by: 'systemd', delivers: 'systemd',
    dev: 'root', loc: 'ExecStart= paths from /lib/systemd/system/*.service → /usr/bin/*',
    art: 'service binaries and their shared-library closures', fmt: 'ELF-64 + libc/libsystemd .so', size: 96 * 1024 * 1024,
    dst: 'each service’s own address space', mem: null,
    verify: 'nothing — root ownership of the path is the only trust boundary',
    cmd: 'systemd-analyze blame | head; ldd /usr/bin/NetworkManager | head',
    note: 'A service is started because a root-owned text file names a root-owned binary. That is the entire security model of a Linux boot after the kernel — which is why `systemd-analyze security` listing writable paths for a unit is a real finding.' },

  { ev: 'Display manager starts', by: 'systemd', delivers: 'systemd',
    dev: 'root', loc: '/usr/bin/gdm3 and its session descriptors in /usr/share/gdm',
    art: 'the display manager, then gnome-shell', fmt: 'ELF-64 + GSettings/GResource blobs', size: 40 * 1024 * 1024,
    dst: 'the VT, as a new session', mem: null,
    verify: 'nothing',
    cmd: 'systemctl status gdm3; loginctl list-sessions',
    note: 'The display manager is just another service — which means a graphical boot failure is a service failure, diagnosable with the same `systemctl status` and `journalctl -u` you use for sshd.' },

  /* ---------------------------- userspace ---------------------------- */
  { ev: 'getty / greeter on the VT', by: 'systemd', delivers: 'login',
    dev: 'root', loc: '/sbin/agetty, templated by /lib/systemd/system/getty@.service',
    art: 'the login prompt on tty1', fmt: 'ELF-64', size: 80 * 1024,
    dst: 'the virtual terminal', mem: null,
    verify: 'nothing',
    cmd: 'systemctl status getty@tty1; cat /etc/issue',
    note: 'getty@.service is a template unit: one file, one instance per VT, spawned by the kernel’s `ctrl-alt-del` and respawned when you log out. `systemctl list-units getty@*` shows the family.' },

  { ev: 'PAM authentication + session', by: 'login', delivers: 'login',
    dev: 'root', loc: '/etc/pam.d/login, /etc/shadow, and pam_*.so from /lib/x86_64-linux-gnu/security',
    art: 'the PAM stack and the password hash', fmt: 'config text + ELF modules + yescrypt hashes', size: 3 * 1024 * 1024,
    dst: 'an authenticated session', mem: null,
    verify: 'the password, against a yescrypt hash in /etc/shadow',
    cmd: 'cat /etc/pam.d/login; sudo grep $USER /etc/shadow | cut -d: -f2 | cut -c1-20',
    note: 'The last verification in the boot, and the only one a normal user ever interacts with. Everything above it was trusted; this is where identity is actually established.' },

  { ev: 'user@1000.service — the user manager', by: 'systemd', delivers: 'userman',
    dev: 'root', loc: '/usr/lib/systemd/system/user@.service → a second systemd, unprivileged',
    art: 'systemd --user, one per logged-in UID', fmt: 'ELF-64 (the same binary)', size: 2.1 * 1024 * 1024,
    dst: 'the user’s slice, as a child of PID 1', mem: null,
    verify: 'nothing',
    cmd: 'systemctl --user status; loginctl user-status',
    note: 'There are two init systems running: PID 1 for the machine, and one per user for their session, timers and user services. `systemctl --user` talks to the second one, and most "my systemd timer did not fire" reports are about the one nobody looks at.' },

  { ev: 'Desktop session (compositor)', by: 'userman', delivers: 'userman',
    dev: 'root', loc: '/usr/bin/mutter and /usr/share/gnome-shell — from the user manager',
    art: 'the Wayland compositor, window manager and display server', fmt: 'ELF-64 + GResource + JS for the shell', size: 60 * 1024 * 1024,
    dst: 'the Wayland session on the VT', mem: null,
    verify: 'nothing',
    cmd: 'loginctl show-session $XDG_SESSION_ID -p Type; echo $WAYLAND_DISPLAY',
    note: 'The end of the line: a program started by a user manager started by PID 1 started by the kernel started by GRUB started by firmware read out of a flash chip at power on. That is the chain this tab exists to make visible.' },
];

/* --------------------------------------------------------------------------
   buildChain — resolve the descriptors against the events this profile has.
   Rows whose event does not exist are dropped, so a profile never shows a
   load it did not perform.
   -------------------------------------------------------------------------- */
function buildChain(P, seq) {
  const rows = [];
  for (const L of LOADS) {
    if (L.when && !L.when(P)) continue;
    const e = seq.find(x => x.name === L.ev);
    if (!e) continue;
    const pick = v => (typeof v === 'function' ? v(P) : v);
    rows.push({
      id: L.ev + '#' + rows.length,
      evId: e.id, evName: e.name, phase: e.phase,
      t0: e.t0, dur: e.dur,
      dev: pick(L.dev), loc: pick(L.loc),
      art: pick(L.art), fmt: pick(L.fmt), size: pick(L.size),
      dst: pick(L.dst), mem: pick(L.mem) || null,
      by: pick(L.by), delivers: pick(L.delivers) === undefined ? null : pick(L.delivers),
      verify: pick(L.verify), cmd: L.cmd || '', note: L.note,
    });
  }
  rows.sort((a, b) => a.t0 - b.t0 || a.id.localeCompare(b.id));
  return rows;
}
