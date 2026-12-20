import ctypes
import io
import json
import math
import os
import plistlib
import re
import shutil
import struct
import time
import zipfile
import zlib
from collections import Counter

PAGE = os.sysconf("SC_PAGESIZE")
MAP_PRIVATE = 0x0002
PROT_READ = 0x0001
PROT_EXEC = 0x0004
MAP_FAILED = ctypes.c_void_p(-1).value

MH_MAGIC = 0xFEEDFACE
MH_MAGIC_64 = 0xFEEDFACF
THIN_MAGICS = (MH_MAGIC, MH_MAGIC_64)
FAT_MAGIC = 0xCAFEBABE
LC_ENCRYPTION_INFO = 0x21
LC_ENCRYPTION_INFO_64 = 0x2C
LC_CODE_SIGNATURE = 0x1D

F_ADDFILESIGS = 61
F_ADDFILESIGS_RETURN = 67

CHUNK = 4 * 1024 * 1024
SAMPLE = 4 * 1024 * 1024
WINDOWS = 8

RET_WORDS = (0xD65F03C0, 0xD503237F, 0xD65F0FFF)

libc = ctypes.CDLL(None, use_errno=True)
libc.mmap.argtypes = [ctypes.c_void_p, ctypes.c_size_t, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int64]
libc.mmap.restype = ctypes.c_void_p
libc.munmap.argtypes = [ctypes.c_void_p, ctypes.c_size_t]
libc.munmap.restype = ctypes.c_int
libc.mremap_encrypted.argtypes = [ctypes.c_void_p, ctypes.c_size_t, ctypes.c_uint32, ctypes.c_uint32, ctypes.c_uint32]
libc.mremap_encrypted.restype = ctypes.c_int
libc.vm_read_overwrite.argtypes = [ctypes.c_uint32, ctypes.c_uint64, ctypes.c_uint64, ctypes.c_uint64, ctypes.POINTER(ctypes.c_uint64)]
libc.vm_read_overwrite.restype = ctypes.c_int
MACH_TASK_SELF = ctypes.c_uint32.in_dll(libc, "mach_task_self_").value


class FileSignatures(ctypes.Structure):
    _fields_ = [
        ("file_start", ctypes.c_int64),
        ("blob_start", ctypes.c_void_p),
        ("blob_size", ctypes.c_size_t),
    ]


libc.fcntl.argtypes = [ctypes.c_int, ctypes.c_int, ctypes.c_void_p]
libc.fcntl.restype = ctypes.c_int

COMPRESSION_LZFSE = 0x801
compression = ctypes.CDLL("/usr/lib/libcompression.dylib")
compression.compression_decode_buffer.argtypes = [ctypes.c_void_p, ctypes.c_size_t, ctypes.c_void_p, ctypes.c_size_t, ctypes.c_void_p, ctypes.c_int]
compression.compression_decode_buffer.restype = ctypes.c_size_t


def lzfse_decode(raw, size):
    if size == 0:
        return b""
    out = (ctypes.c_ubyte * size)()
    written = compression.compression_decode_buffer(out, size, raw, len(raw), None, COMPRESSION_LZFSE)
    if written != size:
        raise RuntimeError("LZFSE 解壓失敗")
    return bytes(out)


def member_payload(archive, info):
    handle = archive.fp
    handle.seek(info.header_offset)
    header = handle.read(30)
    if header[:4] != b"PK\x03\x04":
        raise RuntimeError("壞掉的本地標頭：%s" % info.filename)
    name_len, extra_len = struct.unpack_from("<HH", header, 26)
    handle.seek(info.header_offset + 30 + name_len + extra_len)
    return handle.read(info.compress_size)


def member_bytes(archive, info):
    if info.compress_type == 99:
        return lzfse_decode(member_payload(archive, info), info.file_size)
    return archive.read(info)


def open_member(archive, info):
    if info.compress_type == 99:
        return io.BytesIO(lzfse_decode(member_payload(archive, info), info.file_size))
    return archive.open(info)


class Logger:
    def __init__(self, path):
        self.handle = open(path, "w", encoding="utf-8")

    def __call__(self, text):
        print(text, flush=True)
        self.handle.write(text + "\n")
        self.handle.flush()

    def close(self):
        self.handle.close()


def align_up(value):
    return (value + PAGE - 1) & ~(PAGE - 1)


def entropy_bytes(data):
    if not data:
        return 0.0
    total = float(len(data))
    result = 0.0
    for count in Counter(data).values():
        p = count / total
        result -= p * math.log2(p)
    return result


def sample_windows(size):
    if size <= SAMPLE:
        return [(0, size)]
    length = (SAMPLE // WINDOWS) // PAGE * PAGE
    if length <= 0 or length > size:
        return [(0, size)]
    step = (size - length) // (WINDOWS - 1)
    windows = []
    for index in range(WINDOWS):
        windows.append((min(index * step, size - length), length))
    return windows


def code_words(buf):
    count = len(buf) // 4
    if count == 0:
        return 0
    words = struct.unpack_from("<%dI" % count, buf, 0)
    return sum(1 for word in words if word in RET_WORDS)


def looks_decrypted(before, after, code_before, code_after):
    if before <= 7.9:
        return False, "來源已是明文"
    drop = before - after
    if after < 7.5 and drop >= 0.5:
        return True, "熵崩"
    if after < 7.8 and drop >= 0.2 and code_after >= code_before + 8:
        return True, "指令特徵暴增"
    if after >= 7.5:
        return False, "熵仍高"
    return False, "熵降不足"


def add_signature(fd, sl):
    if not sl.cs_size or sl.cs_off + sl.cs_size > sl.slice_size:
        return ""
    fields = FileSignatures(sl.slice_off, sl.cs_off, sl.cs_size)
    for command in (F_ADDFILESIGS_RETURN, F_ADDFILESIGS):
        ctypes.set_errno(0)
        if libc.fcntl(fd, command, ctypes.byref(fields)) != -1:
            return ""
        err = ctypes.get_errno()
        if err not in (22, 45, 25):
            return " 加簽 errno=%d" % err
    return " 加簽 errno=%d" % ctypes.get_errno()


def read_pages(address, target, offset, length):
    done = 0
    pages_ok = 0
    first_kr = 0
    first_off = 0
    written = ctypes.c_uint64(0)
    while done < length:
        step = min(PAGE, length - done)
        written.value = 0
        kr = libc.vm_read_overwrite(
            MACH_TASK_SELF, address + done, step, target + offset + done, ctypes.byref(written)
        )
        if kr == 0 and written.value == step:
            pages_ok += 1
        else:
            ctypes.memset(target + offset + done, 0, step)
            if not first_kr:
                first_kr = kr if kr != 0 else -1
                first_off = done
        done += step
    return pages_ok, (length + PAGE - 1) // PAGE, first_kr, first_off


class Slice:
    __slots__ = (
        "slice_off", "slice_size", "cputype", "cpusubtype", "cryptoff", "cryptsize", "cryptid",
        "cryptid_at", "cs_off", "cs_size",
    )

    def __init__(self, slice_off, slice_size, cputype, cpusubtype, cryptoff, cryptsize, cryptid,
                 cryptid_at, cs_off, cs_size):
        self.slice_off = slice_off
        self.slice_size = slice_size
        self.cputype = cputype
        self.cpusubtype = cpusubtype
        self.cryptoff = cryptoff
        self.cryptsize = cryptsize
        self.cryptid = cryptid
        self.cryptid_at = cryptid_at
        self.cs_off = cs_off
        self.cs_size = cs_size


ARM32_NAMES = {6: "armv6", 9: "armv7", 11: "armv7s"}


def arch_name(cputype, cpusubtype):
    if cputype == 0x0000000C:
        return ARM32_NAMES.get(cpusubtype & 0x00FFFFFF, "arm")
    if cputype != 0x0100000C:
        return "cpu:0x%x" % cputype
    return "arm64e" if (cpusubtype & 0x00FFFFFF) == 2 else "arm64"


def parse_slice(handle, offset, size):
    handle.seek(offset)
    header = handle.read(32)
    if len(header) < 32:
        return None
    magic, cputype, cpusubtype, _filetype, ncmds, sizeofcmds = struct.unpack_from("<6I", header, 0)
    if magic not in THIN_MAGICS or ncmds == 0 or sizeofcmds == 0 or sizeofcmds > 4 * 1024 * 1024:
        return None
    head_size = 32 if magic == MH_MAGIC_64 else 28
    if head_size + sizeofcmds > size:
        return None
    handle.seek(offset + head_size)
    commands = handle.read(sizeofcmds)
    if len(commands) < sizeofcmds:
        return None

    found = None
    cs_off = 0
    cs_size = 0
    cursor = 0
    for _ in range(ncmds):
        if cursor + 8 > len(commands):
            break
        cmd, cmdsize = struct.unpack_from("<2I", commands, cursor)
        if cmdsize < 8 or cursor + cmdsize > len(commands):
            break
        if cmd in (LC_ENCRYPTION_INFO, LC_ENCRYPTION_INFO_64):
            cryptoff, cryptsize, cryptid = struct.unpack_from("<3I", commands, cursor + 8)
            if found is None or (found[2] == 0 and cryptid != 0):
                found = (cryptoff, cryptsize, cryptid, offset + head_size + cursor + 16)
        elif cmd == LC_CODE_SIGNATURE:
            cs_off, cs_size = struct.unpack_from("<2I", commands, cursor + 8)
        cursor += cmdsize
    if found is None:
        return None
    return Slice(offset, size, cputype, cpusubtype, found[0], found[1], found[2], found[3], cs_off, cs_size)


def slice_offsets(handle):
    handle.seek(0, os.SEEK_END)
    file_size = handle.tell()
    handle.seek(0)
    head = handle.read(8)
    if len(head) < 8:
        return []
    be_magic = struct.unpack_from(">I", head, 0)[0]
    if be_magic in (FAT_MAGIC, 0xCAFEBABF):
        wide = be_magic == 0xCAFEBABF
        count = struct.unpack_from(">I", head, 4)[0]
        offsets = []
        entry = 32 if wide else 20
        handle.seek(8)
        for _ in range(count):
            raw = handle.read(entry)
            if len(raw) < entry:
                break
            if wide:
                _ct, _cst, off, size = struct.unpack_from(">IIQQ", raw, 0)
            else:
                _ct, _cst, off, size = struct.unpack_from(">IIII", raw, 0)
            offsets.append((off, size))
        return offsets
    if struct.unpack_from("<I", head, 0)[0] in THIN_MAGICS:
        return [(0, file_size)]
    return []


def attempt(path, sl, cryptid, prot, add_sigs, logger):
    if sl.cryptsize <= 0:
        return False, "cryptsize = 0", True
    if sl.slice_off % PAGE or sl.cryptoff % PAGE:
        return False, "未頁對齊", True
    if sl.cryptoff + sl.cryptsize > sl.slice_size:
        return False, "加密範圍超出 slice", True

    started = time.monotonic()
    rfd = os.open(path, os.O_RDONLY)
    try:
        note = add_signature(rfd, sl) if add_sigs else ""
        map_len = align_up(sl.cryptoff + sl.cryptsize)
        ctypes.set_errno(0)
        base = libc.mmap(None, map_len, prot, MAP_PRIVATE, rfd, sl.slice_off)
        if not base or base == MAP_FAILED:
            return False, "mmap errno=%d%s" % (ctypes.get_errno(), note), False
        try:
            ctypes.set_errno(0)
            rc = libc.mremap_encrypted(
                base + sl.cryptoff, sl.cryptsize, cryptid, sl.cputype, sl.cpusubtype
            )
            err = ctypes.get_errno()
            if rc != 0:
                return False, "mremap rc=%d errno=%d%s" % (rc, err, note), False

            cipher = bytearray()
            plain = bytearray()
            code_before = 0
            code_after = 0
            for start, length in sample_windows(sl.cryptsize):
                data = os.pread(rfd, length, sl.slice_off + sl.cryptoff + start)
                if len(data) != length:
                    return False, "讀取原始內容失敗（%d）" % start, False
                buf = (ctypes.c_ubyte * length)()
                pages_ok, pages_total, kr, bad = read_pages(
                    base + sl.cryptoff + start, ctypes.addressof(buf), 0, length
                )
                if pages_ok != pages_total:
                    return False, "取樣 %d/%d 頁讀不回 kr=%d off=0x%x%s" % (
                        pages_ok, pages_total, kr, sl.cryptoff + start + bad, note,
                    ), False
                view = bytes(buf)
                cipher += data
                plain += view
                code_before += code_words(data)
                code_after += code_words(view)

            if cipher == plain:
                return False, "內容沒變%s" % note, False
            h_cipher = entropy_bytes(cipher)
            h_plain = entropy_bytes(plain)
            passed, why = looks_decrypted(h_cipher, h_plain, code_before, code_after)
            detail = "%s entropy %.3f->%.3f code %d->%d" % (
                why, h_cipher, h_plain, code_before, code_after,
            )
            if not passed:
                return False, detail + note, False

            wfd = os.open(path, os.O_RDWR)
            try:
                buf = (ctypes.c_ubyte * CHUNK)()
                target = ctypes.addressof(buf)
                pages_ok = 0
                pages_total = 0
                first_kr = 0
                first_off = 0
                offset = 0
                while offset < sl.cryptsize:
                    size = min(CHUNK, sl.cryptsize - offset)
                    done, total, kr, bad = read_pages(
                        base + sl.cryptoff + offset, target, 0, size
                    )
                    pages_ok += done
                    pages_total += total
                    if kr and not first_kr:
                        first_kr = kr
                        first_off = sl.cryptoff + offset + bad
                    view = memoryview(buf)[:size]
                    written = 0
                    while written < size:
                        written += os.pwrite(
                            wfd, view[written:], sl.slice_off + sl.cryptoff + offset + written
                        )
                    offset += size
                if pages_ok != pages_total:
                    return False, "kernel 成功但 %d/%d 頁讀不回 kr=%d off=0x%x%s" % (
                        pages_ok, pages_total, first_kr, first_off, note,
                    ), True
                os.pwrite(wfd, b"\0\0\0\0", sl.cryptid_at)
                os.fsync(wfd)
            finally:
                os.close(wfd)
            return True, "%s pages %d/%d %.0fms%s" % (
                detail, pages_ok, pages_total, (time.monotonic() - started) * 1000, note,
            ), True
        finally:
            libc.munmap(base, map_len)
    finally:
        os.close(rfd)


def replicate_sinf(app):
    manifest = os.path.join(app, "SC_Info", "Manifest.plist")
    if not os.path.exists(manifest):
        return 0
    try:
        with open(manifest, "rb") as handle:
            data = plistlib.load(handle)
    except Exception:
        return 0
    sources = data.get("SinfPaths") or []
    targets = data.get("SinfReplicationPaths") or []
    if not sources or not targets:
        return 0
    source = os.path.join(app, sources[0])
    if not os.path.exists(source):
        return 0
    with open(source, "rb") as handle:
        blob = handle.read()
    copied = 0
    for relative in targets:
        destination = os.path.join(app, relative)
        directory = os.path.dirname(destination)
        if directory:
            os.makedirs(directory, exist_ok=True)
        with open(destination, "wb") as handle:
            handle.write(blob)
        copied += 1
    return copied


def is_macho_head(head):
    if len(head) < 4:
        return False
    return struct.unpack(">I", head[:4])[0] in (FAT_MAGIC, 0xCAFEBABF) or struct.unpack("<I", head[:4])[0] in THIN_MAGICS


def read_slices(handle):
    pairs = sorted(slice_offsets(handle))
    return [item for item in (parse_slice(handle, offset, size) for offset, size in pairs) if item]


APP_INFO = re.compile(r"^Payload/[^/]+\.app/Info\.plist$")

NOT_MACHO = (
    ".png", ".jpg", ".jpeg", ".car", ".nib", ".storyboardc", ".strings", ".stringsdict", ".plist",
    ".json", ".js", ".css", ".html", ".ttf", ".otf", ".mp3", ".mp4", ".m4a", ".wav", ".caf", ".mov",
    ".mom", ".omo", ".momd", ".db", ".sqlite", ".bundle", ".txt", ".xml", ".pdf", ".gif", ".webp",
    ".mlmodelc", ".metallib", ".lottie", ".svg", ".zip", ".pem", ".der", ".cer",
)


def in_scinfo(name):
    return "/SC_Info/" in name or name.endswith("/SC_Info")


def app_prefix(archive):
    for name in archive.namelist():
        if APP_INFO.match(name):
            return name[: -len("Info.plist")]
    raise RuntimeError("IPA 裡沒有 Payload/*.app/Info.plist")


def raw_name(info):
    if info.flag_bits & 0x800:
        return info.filename.encode("utf-8"), info.flag_bits
    try:
        return info.filename.encode("cp437"), info.flag_bits
    except UnicodeEncodeError:
        return info.filename.encode("utf-8"), info.flag_bits | 0x800


def dos_datetime(stamp):
    year, month, day, hour, minute, second = stamp
    if year < 1980:
        year, month, day, hour, minute, second = 1980, 1, 1, 0, 0, 0
    return (hour << 11) | (minute << 5) | (second // 2), ((year - 1980) << 9) | (month << 5) | day


class ZipWriter:

    def __init__(self, path):
        self.handle = open(path, "wb")
        self.entries = []

    def _local(self, info, flags, method, crc, csize, usize):
        name, flags = raw_name(info)
        flags &= ~0x0008
        dostime, dosdate = dos_datetime(info.date_time)
        extra = b""
        if csize >= 0xFFFFFFFF or usize >= 0xFFFFFFFF:
            extra = struct.pack("<HHQQ", 1, 16, usize, csize)
        offset = self.handle.tell()
        self.handle.write(struct.pack(
            "<IHHHHHIIIHH", 0x04034B50, 45 if extra else 20, flags, method, dostime, dosdate, crc,
            0xFFFFFFFF if extra else csize, 0xFFFFFFFF if extra else usize, len(name), len(extra),
        ))
        self.handle.write(name)
        self.handle.write(extra)
        entry = {
            "name": name, "flags": flags, "method": method, "time": dostime, "date": dosdate,
            "crc": crc, "csize": csize, "usize": usize, "offset": offset,
            "attr": info.external_attr, "system": info.create_system,
        }
        self.entries.append(entry)
        return entry

    def copy_raw(self, source, info, on_bytes):
        source.seek(info.header_offset)
        header = source.read(30)
        if header[:4] != b"PK\x03\x04":
            raise RuntimeError("壞掉的本地標頭：%s" % info.filename)
        name_len, extra_len = struct.unpack_from("<HH", header, 26)
        source.seek(info.header_offset + 30 + name_len + extra_len)
        self._local(info, info.flag_bits, info.compress_type, info.CRC, info.compress_size, info.file_size)
        remaining = info.compress_size
        while remaining:
            chunk = source.read(min(CHUNK, remaining))
            if not chunk:
                raise RuntimeError("資料不完整：%s" % info.filename)
            self.handle.write(chunk)
            remaining -= len(chunk)
            on_bytes(len(chunk))

    def write_file(self, info, path, level, on_bytes):
        usize = os.path.getsize(path)
        entry = self._local(info, info.flag_bits, zipfile.ZIP_DEFLATED, 0, 0, 0)
        if usize >= 0xFFFFFFFF:
            raise RuntimeError("單檔超過 4 GB：%s" % info.filename)
        start = self.handle.tell()
        compressor = zlib.compressobj(level, zlib.DEFLATED, -15)
        crc = 0
        with open(path, "rb") as handle:
            while True:
                chunk = handle.read(CHUNK)
                if not chunk:
                    break
                crc = zlib.crc32(chunk, crc)
                self.handle.write(compressor.compress(chunk))
                on_bytes(len(chunk))
        self.handle.write(compressor.flush())
        end = self.handle.tell()
        entry.update(crc=crc & 0xFFFFFFFF, csize=end - start, usize=usize)
        self.handle.seek(entry["offset"] + 14)
        self.handle.write(struct.pack("<III", entry["crc"], entry["csize"], usize))
        self.handle.seek(end)

    def close(self):
        directory_start = self.handle.tell()
        for entry in self.entries:
            extra = b""
            csize, usize, offset = entry["csize"], entry["usize"], entry["offset"]
            fields = []
            if usize >= 0xFFFFFFFF:
                fields.append(usize)
            if csize >= 0xFFFFFFFF:
                fields.append(csize)
            if offset >= 0xFFFFFFFF:
                fields.append(offset)
            if fields:
                extra = struct.pack("<HH", 1, 8 * len(fields)) + struct.pack("<%dQ" % len(fields), *fields)
            self.handle.write(struct.pack(
                "<IHHHHHHIIIHHHHHII", 0x02014B50, (entry["system"] << 8) | (45 if extra else 20),
                45 if extra else 20, entry["flags"], entry["method"], entry["time"], entry["date"],
                entry["crc"], min(csize, 0xFFFFFFFF), min(usize, 0xFFFFFFFF), len(entry["name"]),
                len(extra), 0, 0, 0, entry["attr"], min(offset, 0xFFFFFFFF),
            ))
            self.handle.write(entry["name"])
            self.handle.write(extra)
        directory_end = self.handle.tell()
        count = len(self.entries)
        size = directory_end - directory_start
        if count >= 0xFFFF or size >= 0xFFFFFFFF or directory_start >= 0xFFFFFFFF:
            self.handle.write(struct.pack(
                "<IQHHIIQQQQ", 0x06064B50, 44, 45, 45, 0, 0, count, count, size, directory_start,
            ))
            self.handle.write(struct.pack("<IIQI", 0x07064B50, 0, directory_end, 1))
        self.handle.write(struct.pack(
            "<IHHHHIIH", 0x06054B50, 0, 0, min(count, 0xFFFF), min(count, 0xFFFF),
            min(size, 0xFFFFFFFF), min(directory_start, 0xFFFFFFFF), 0,
        ))
        self.handle.close()


def strings(value):
    if isinstance(value, str):
        return [value]
    if isinstance(value, list):
        return [item for item in value if isinstance(item, str)]
    return []


def icon_bases(info):
    bases = ["AppIcon"]
    for key in ("CFBundleIcons", "CFBundleIcons~ipad"):
        icons = info.get(key)
        primary = icons.get("CFBundlePrimaryIcon") if isinstance(icons, dict) else None
        if isinstance(primary, dict):
            bases += strings(primary.get("CFBundleIconFiles")) + strings(primary.get("CFBundleIconName"))
        else:
            bases += strings(primary)
    bases += strings(info.get("CFBundleIconFiles")) + strings(info.get("CFBundleIconFile"))
    return [re.sub(r"\.png$", "", base, flags=re.I).lower() for base in bases]


def icon_score(name):
    scale = re.search(r"@(\d)x", name)
    size = re.search(r"(\d+(?:\.\d+)?)x\1", name)
    return (int(scale.group(1)) if scale else 1) * (float(size.group(1)) if size else 60)


def icon_entry(names, prefix, info):
    bases = icon_bases(info)
    found = [
        name[len(prefix):] for name in names
        if name.startswith(prefix) and name.lower().endswith(".png") and "/" not in name[len(prefix):]
        and any(name[len(prefix):].lower().startswith(base) for base in bases)
    ]
    if not found:
        return None
    found.sort(key=icon_score, reverse=True)
    return prefix + found[0]


def read_meta(ipa, icon_path):
    with zipfile.ZipFile(ipa) as archive:
        names = archive.namelist()
        prefix = app_prefix(archive)
        info = plistlib.loads(member_bytes(archive, archive.getinfo(prefix + "Info.plist")))
        if not isinstance(info, dict):
            raise RuntimeError("Info.plist 不是字典")

        icon = False
        try:
            entry = icon_entry(names, prefix, info)
            if entry and icon_path:
                os.makedirs(os.path.dirname(icon_path), exist_ok=True)
                with open_member(archive, archive.getinfo(entry)) as source, open(icon_path, "wb") as target:
                    shutil.copyfileobj(source, target)
                icon = True
        except Exception:
            icon = False

        encrypted = None
        try:
            executable = info.get("CFBundleExecutable")
            if isinstance(executable, str) and (prefix + executable) in names:
                with open_member(archive, archive.getinfo(prefix + executable)) as handle:
                    slices = read_slices(handle)
                encrypted = any(item.cryptid != 0 for item in slices) if slices else None
        except Exception:
            encrypted = None

        fw = prefix + "Frameworks/"
        netflix = any(
            name.startswith(fw + "NetflixGames.framework/") or name.startswith(fw + "NGP.framework/")
            for name in names
        )

        def text(key):
            value = info.get(key)
            return value if isinstance(value, str) else None

        return {
            "name": text("CFBundleDisplayName") or text("CFBundleName") or prefix[len("Payload/"):-len(".app/")],
            "bundleId": text("CFBundleIdentifier") or "—",
            "shortVersion": text("CFBundleShortVersionString") or "",
            "build": text("CFBundleVersion") or "",
            "icon": icon,
            "encrypted": encrypted,
            "netflixSdk": netflix,
        }


def run_meta(params):
    results = []
    for item in params.get("items") or []:
        try:
            results.append(read_meta(item["ipa"], item.get("icon")))
        except Exception as problem:
            results.append({"error": str(problem)})
    return {"ok": True, "items": results}


class Cancelled(Exception):
    pass


class Progress:

    SPANS = {"unpack": (0, 15), "decrypt": (15, 45), "pack": (45, 100)}

    def __init__(self, logger, cancel_path):
        self.logger = logger
        self.cancel_path = cancel_path
        self.last = -1
        self.done = 0
        self.total = 0
        self.span = (0, 0)

    def stage(self, name, total):
        self.logger("@stage " + name)
        self.span = self.SPANS[name]
        self.done = 0
        self.total = total
        self.advance(0)

    def advance(self, amount):
        if self.cancel_path and os.path.exists(self.cancel_path):
            raise Cancelled()
        self.done += amount
        start, end = self.span
        fraction = min(1.0, self.done / self.total) if self.total else 1.0
        value = int(start + (end - start) * fraction)
        if value > self.last:
            self.last = value
            self.logger("@progress %d" % value)


MODES = (
    (2, PROT_READ, False),
    (2, PROT_READ, True),
    (1, PROT_READ | PROT_EXEC, False),
    (1, PROT_READ | PROT_EXEC, True),
)


def clear_cryptid(path, sl):
    handle = os.open(path, os.O_RDWR)
    try:
        os.pwrite(handle, b"\0\0\0\0", sl.cryptid_at)
        os.fsync(handle)
    finally:
        os.close(handle)


def decrypt_file(path, relative, logger, failures, progress):
    with open(path, "rb") as handle:
        slices = read_slices(handle)
    done = 0
    plain = 0
    for sl in slices:
        progress.advance(0)
        tag = "%s [%s]" % (relative, arch_name(sl.cputype, sl.cpusubtype))
        if sl.cryptid == 0:
            plain += 1
            continue
        if sl.cryptsize == 0:
            try:
                clear_cryptid(path, sl)
            except OSError as problem:
                failures.append("%s：清旗標失敗 %s" % (tag, problem))
                continue
            plain += 1
            logger("ok  %s 只清加密旗標" % tag)
            done += 1
            continue
        ok = False
        reason = ""
        tried = []
        for cryptid, prot, add_sigs in MODES:
            ok, reason, fatal = attempt(path, sl, cryptid, prot, add_sigs, logger)
            mode = "cryptid=%d%s%s" % (cryptid, " RX" if prot & PROT_EXEC else "", "+sigs" if add_sigs else "")
            if ok:
                reason += " (%s)" % mode
                break
            tried.append("%s：%s" % (mode, reason))
            if fatal:
                break
        if ok:
            done += 1
            logger("ok  %s %s" % (tag, reason))
        else:
            failures.append("%s：%s" % (tag, "；".join(tried)))
            logger("err %s %s" % (tag, " | ".join(tried)))
    return done, plain


INSTALL_RESTRICTIONS = ("ITSDRMScheme", "UISupportedDevices")


def relax_install_restrictions(archive, work, name, logger):
    try:
        info = archive.getinfo(name)
        blob = member_bytes(archive, info)
    except Exception:
        return None
    try:
        data = plistlib.loads(blob)
    except Exception:
        return None
    if not isinstance(data, dict):
        return None
    removed = [key for key in INSTALL_RESTRICTIONS if key in data]
    if not removed:
        return None
    for key in removed:
        del data[key]
    binary = blob[:8] == b"bplist00"
    target = os.path.join(work, name)
    os.makedirs(os.path.dirname(target), exist_ok=True)
    with open(target, "wb") as handle:
        handle.write(plistlib.dumps(data, fmt=plistlib.FMT_BINARY if binary else plistlib.FMT_XML))
    logger("移除安裝限制：%s" % "、".join(removed))
    return target


def run_decrypt(params, logger):
    ipa = params["ipa"]
    work = params["work"]
    output = params["output"]
    level = int(params.get("level", 1))
    progress = Progress(logger, params.get("cancel"))
    partial = output + ".part"
    seconds = {}
    failures = []
    decrypted = 0
    plain = 0

    with zipfile.ZipFile(ipa) as archive:
        entries = archive.infolist()
        progress.stage("unpack", len(entries))
        started = time.time()
        prefix = app_prefix(archive)
        app_dir = os.path.join(work, prefix)
        extracted = {}
        for info in entries:
            progress.advance(1)
            name = info.filename
            if info.is_dir() or not name.startswith(prefix):
                continue
            if in_scinfo(name):
                pass
            elif info.file_size < 4096 or name.lower().endswith(NOT_MACHO):
                continue
            else:
                with open_member(archive, info) as handle:
                    if not is_macho_head(handle.read(4)):
                        continue
            target = os.path.join(work, name)
            os.makedirs(os.path.dirname(target), exist_ok=True)
            with open_member(archive, info) as source, open(target, "wb") as handle:
                shutil.copyfileobj(source, handle, CHUNK)
            if not in_scinfo(name):
                extracted[name] = target
        seconds["unpack"] = round(time.time() - started, 2)

        progress.stage("decrypt", len(extracted))
        started = time.time()
        replicated = replicate_sinf(app_dir)
        if replicated:
            logger("複製 sinf ×%d" % replicated)
        logger("掃到 %d 個 Mach-O" % len(extracted))
        changed = set()
        for name in sorted(extracted):
            done, skipped = decrypt_file(extracted[name], name[len(prefix):], logger, failures, progress)
            decrypted += done
            plain += skipped
            if done:
                changed.add(name)
            progress.advance(1)
        seconds["decrypt"] = round(time.time() - started, 2)
        if failures:
            return {"ok": False, "decrypted": decrypted, "plain": plain, "failed": failures, "seconds": seconds}

        relaxed = relax_install_restrictions(archive, work, prefix + "Info.plist", logger)
        if relaxed:
            extracted[prefix + "Info.plist"] = relaxed
            changed.add(prefix + "Info.plist")

        kept = [info for info in entries if not in_scinfo(info.filename)]
        progress.stage("pack", sum(info.file_size if info.filename in changed else info.compress_size for info in kept))
        started = time.time()
        os.makedirs(os.path.dirname(output), exist_ok=True)
        writer = ZipWriter(partial)
        try:
            with open(ipa, "rb") as source:
                for info in kept:
                    if info.filename in changed:
                        writer.write_file(info, extracted[info.filename], level, progress.advance)
                    else:
                        writer.copy_raw(source, info, progress.advance)
            writer.close()
        except BaseException:
            writer.handle.close()
            if os.path.exists(partial):
                os.remove(partial)
            raise
        os.replace(partial, output)
        seconds["pack"] = round(time.time() - started, 2)

    logger("清掉 SC_Info，成功 %d，明文 %d" % (decrypted, plain))
    return {"ok": True, "decrypted": decrypted, "plain": plain, "failed": [], "seconds": seconds}


def main():
    params = json.loads(os.environ.get("SCRIPTING_QUERY_PARAMETERS", "{}"))
    command = params.get("command")
    logger = Logger(params["log"]) if params.get("log") else (lambda text: None)
    try:
        try:
            if command == "meta":
                result = run_meta(params)
            elif command == "decrypt":
                result = run_decrypt(params, logger)
            else:
                result = {"ok": False, "failed": ["未知指令：%s" % command]}
        except Cancelled:
            result = {"ok": False, "cancelled": True, "decrypted": 0, "plain": 0, "failed": []}
        except Exception as problem:
            result = {"ok": False, "decrypted": 0, "plain": 0, "failed": [str(problem)]}
        with open(params["result"], "w", encoding="utf-8") as handle:
            json.dump(result, handle, ensure_ascii=False)
    finally:
        if isinstance(logger, Logger):
            logger.close()


if __name__ == "__main__":
    main()
