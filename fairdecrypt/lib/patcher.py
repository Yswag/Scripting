import json
import os
import plistlib
import shutil
import struct
import sys
import tempfile
import time
import zipfile
import zlib

CHUNK = 4 * 1024 * 1024
FAT_MAGICS = (0xCAFEBABE, 0xBEBAFECA, 0xCAFEBABF, 0xBFBAFECA)
MH_MAGIC_64 = 0xFEEDFACF
LC_LOAD_DYLIB = 0x0C
LC_ID_DYLIB = 0x0D
LC_LOAD_WEAK_DYLIB = 0x18
LC_REEXPORT_DYLIB = 0x1F
LC_LAZY_LOAD_DYLIB = 0x20
LC_SEGMENT_64 = 0x19
LC_BUILD_VERSION = 0x32
LC_VERSION_MIN_IPHONEOS = 0x25
LC_ENCRYPTION_INFO = 0x21
LC_ENCRYPTION_INFO_64 = 0x2C

DYLIB_COMMANDS = (LC_LOAD_DYLIB, LC_ID_DYLIB, LC_LOAD_WEAK_DYLIB, LC_REEXPORT_DYLIB, LC_LAZY_LOAD_DYLIB)
SHIM_FRAMEWORK = "NetflixOffline.framework"
SHIM_BINARY = "NetflixOffline"
SHIM_LOAD_PATH = "@rpath/NetflixOffline.framework/NetflixOffline"

GEN2_UNITY_MARKER = b"ngp_request_player_access"
GEN0_UNITY_MARKER = b"ngp_check_user_authentication"
GEN0_OBJC_MARKERS = (b"_OBJC_CLASS_$_NetflixSDK",)
GEN2_OBJC_MARKERS = (b"_OBJC_CLASS_$_NetflixBlobContainer", b"NetflixGames15NetflixGamesSDK")


class Progress:
    SPANS = {"detect": (0, 25), "patch": (25, 40), "pack": (40, 100)}

    def __init__(self, write):
        self.write = write
        self.last = -1
        self.done = 0
        self.total = 0
        self.span = (0, 0)

    def stage(self, name, total=0):
        self.write("@stage " + name)
        self.span = self.SPANS[name]
        self.done = 0
        self.total = total
        self.advance(0)

    def advance(self, amount):
        self.done += amount
        start, end = self.span
        fraction = min(1.0, self.done / self.total) if self.total else 0.0
        value = int(start + (end - start) * fraction)
        if value > self.last:
            self.last = value
            self.write("@progress %d" % value)


def dos_datetime(stamp):
    year, month, day, hour, minute, second = stamp
    if year < 1980:
        year, month, day, hour, minute, second = 1980, 1, 1, 0, 0, 0
    return (hour << 11) | (minute << 5) | (second // 2), ((year - 1980) << 9) | (month << 5) | day


def raw_name(info):
    try:
        return info.filename.encode("cp437"), info.flag_bits
    except UnicodeEncodeError:
        return info.filename.encode("utf-8"), info.flag_bits | 0x800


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

    def write_new(self, name, path, mode, level, on_bytes):
        stamp = time.localtime(os.path.getmtime(path))[:6]
        info = zipfile.ZipInfo(name, stamp)
        info.create_system = 3
        info.external_attr = mode << 16
        info.compress_type = zipfile.ZIP_DEFLATED
        self.write_file(info, path, level, on_bytes)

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


def read_at(handle, position, length):
    handle.seek(position)
    return handle.read(length)


def thin_slices(handle):
    head = read_at(handle, 0, 8)
    if len(head) < 8:
        return []
    magic = int.from_bytes(head[:4], "big")
    if magic in FAT_MAGICS:
        count = int.from_bytes(head[4:8], "big")
        table = read_at(handle, 8, count * 20)
        offsets = []
        for index in range(count):
            entry = index * 20
            offsets.append(int.from_bytes(table[entry + 8:entry + 12], "big"))
        return offsets
    return [0]


def load_commands(handle, slice_offset):
    header = read_at(handle, slice_offset, 32)
    if len(header) < 32 or int.from_bytes(header[:4], "little") != MH_MAGIC_64:
        return None
    ncmds, sizeofcmds = struct.unpack_from("<II", header, 16)
    commands = read_at(handle, slice_offset + 0x20, sizeofcmds)
    if len(commands) < sizeofcmds:
        return None
    return ncmds, commands


def inject_load_dylib(handle, slice_offset, load_name):
    loaded = load_commands(handle, slice_offset)
    if loaded is None:
        return "skip"
    ncmds, commands = loaded
    lc_start = slice_offset + 0x20
    lc_end = lc_start + len(commands)
    wanted = load_name.encode() + b"\0"
    offset = 0
    min_file = None
    for _ in range(ncmds):
        cmd, cmdsize = struct.unpack_from("<II", commands, offset)
        if cmd in DYLIB_COMMANDS:
            name_offset = struct.unpack_from("<I", commands, offset + 8)[0]
            name = commands[offset + name_offset: offset + cmdsize].split(b"\0")[0]
            if name == wanted[:-1]:
                return "already"
        if cmd == LC_SEGMENT_64:
            nsects = struct.unpack_from("<I", commands, offset + 64)[0]
            section = offset + 72
            for _ in range(nsects):
                file_offset = struct.unpack_from("<I", commands, section + 48)[0]
                if file_offset > 0:
                    absolute = slice_offset + file_offset
                    if min_file is None or absolute < min_file:
                        min_file = absolute
                section += 80
        offset += cmdsize

    cmdsize = (24 + len(wanted) + 7) // 8 * 8
    pad_limit = min_file if min_file is not None else lc_end
    if pad_limit - lc_end < cmdsize:
        return "noroom"
    if any(read_at(handle, lc_end, cmdsize)):
        return "noroom"
    command = bytearray(cmdsize)
    struct.pack_into("<IIIIII", command, 0, LC_LOAD_DYLIB, cmdsize, 24, 2, 0x10000, 0x10000)
    command[24:24 + len(wanted)] = wanted
    handle.seek(lc_end)
    handle.write(command)
    handle.seek(slice_offset + 16)
    handle.write(struct.pack("<II", ncmds + 1, len(commands) + cmdsize))
    return "added"


def macho_add_load_dylib(path, load_name):
    with open(path, "rb+") as handle:
        offsets = thin_slices(handle)
        return [inject_load_dylib(handle, offset, load_name) for offset in offsets]


def pack_version(text):
    try:
        parts = [int(part) for part in (str(text).split(".") + ["0", "0"])[:3]]
    except ValueError:
        return None
    return (parts[0] << 16) | (parts[1] << 8) | parts[2]


def macho_set_min_os(path, version):
    packed = pack_version(version)
    if packed is None:
        return False
    changed = False
    with open(path, "rb+") as handle:
        for slice_offset in thin_slices(handle):
            loaded = load_commands(handle, slice_offset)
            if loaded is None:
                continue
            ncmds, commands = loaded
            offset = 0
            for _ in range(ncmds):
                cmd, cmdsize = struct.unpack_from("<II", commands, offset)
                if cmd == LC_BUILD_VERSION:
                    handle.seek(slice_offset + 0x20 + offset + 12)
                    handle.write(struct.pack("<I", packed))
                    changed = True
                elif cmd == LC_VERSION_MIN_IPHONEOS:
                    handle.seek(slice_offset + 0x20 + offset + 8)
                    handle.write(struct.pack("<I", packed))
                    changed = True
                offset += cmdsize
    return changed


def is_encrypted(path):
    with open(path, "rb") as handle:
        for slice_offset in thin_slices(handle):
            loaded = load_commands(handle, slice_offset)
            if loaded is None:
                continue
            ncmds, commands = loaded
            offset = 0
            for _ in range(ncmds):
                cmd, cmdsize = struct.unpack_from("<II", commands, offset)
                if cmd in (LC_ENCRYPTION_INFO, LC_ENCRYPTION_INFO_64):
                    if struct.unpack_from("<I", commands, offset + 16)[0] != 0:
                        return True
                offset += cmdsize
    return False


def stream_has(archive, info, markers):
    overlap = max(len(marker) for marker in markers) - 1
    tail = b""
    with archive.open(info) as handle:
        while True:
            chunk = handle.read(CHUNK)
            if not chunk:
                break
            window = tail + chunk
            for marker in markers:
                if marker in window:
                    return True
            tail = window[-overlap:] if overlap else b""
    return False


class Bundle:
    def __init__(self, archive, prefix):
        self.archive = archive
        self.prefix = prefix
        self.names = set(archive.namelist())
        self.info = self._plist(prefix + "Info.plist")

    def _plist(self, name):
        if name not in self.names:
            return {}
        try:
            return plistlib.loads(self.archive.read(name))
        except Exception:
            return {}

    def entry(self, name):
        return self.archive.getinfo(name)

    def framework_dirs(self):
        base = self.prefix + "Frameworks/"
        found = []
        for name in self.names:
            if not name.startswith(base):
                continue
            rest = name[len(base):]
            directory = rest.split("/")[0]
            if directory.endswith(".framework") and directory not in found:
                found.append(directory)
        return sorted(found)

    def framework_binary(self, directory):
        base = self.prefix + "Frameworks/" + directory + "/"
        info = self._plist(base + "Info.plist")
        executable = info.get("CFBundleExecutable")
        stem = directory[:-len(".framework")]
        name = base + (executable if isinstance(executable, str) else stem)
        return name if name in self.names else base + stem

    def main_binary(self):
        executable = self.info.get("CFBundleExecutable")
        name = self.prefix + (executable if isinstance(executable, str) else self.prefix.rstrip("/").split("/")[-1][:-len(".app")])
        return name if name in self.names else None


def extract_entry(archive, name, destination):
    info = archive.getinfo(name)
    os.makedirs(os.path.dirname(destination), exist_ok=True)
    with archive.open(info) as source, open(destination, "wb") as target:
        shutil.copyfileobj(source, target, CHUNK)


class Handler:
    key = ""
    summary = ""
    shim = ""

    def sdk_binary(self, bundle):
        raise NotImplementedError

    def importers(self, bundle):
        raise NotImplementedError

    def detect(self, bundle):
        raise NotImplementedError

    def targets(self, bundle):
        raise NotImplementedError


class CAbiHandler(Handler):
    sdk_framework = ""
    sdk_marker = b""

    def sdk_binary(self, bundle):
        name = bundle.prefix + "Frameworks/" + self.sdk_framework + "/" + self.sdk_framework[:-len(".framework")]
        return name if name in bundle.names else None

    def importers(self, bundle):
        skip = {self.sdk_framework, "NetflixGames-companion.framework", SHIM_FRAMEWORK}
        out = []
        for directory in bundle.framework_dirs():
            if directory in skip:
                continue
            name = bundle.framework_binary(directory)
            if name in bundle.names and stream_has(bundle.archive, bundle.entry(name), (self.sdk_marker,)):
                out.append(name)
        return out

    def detect(self, bundle):
        sdk = self.sdk_binary(bundle)
        if not sdk:
            return False
        if not stream_has(bundle.archive, bundle.entry(sdk), (self.sdk_marker,)):
            return False
        main = bundle.main_binary()
        if main and stream_has(bundle.archive, bundle.entry(main), (self.sdk_marker,)):
            return True
        return bool(self.importers(bundle))

    def targets(self, bundle):
        main = bundle.main_binary()
        out = [main] if main else []
        out.extend(name for name in self.importers(bundle) if name != main)
        return out


class Gen2Unity(CAbiHandler):
    key = "gen2-unity"
    summary = "gen-2 com.netflix.games SDK，ngp_* C ABI（Unity IL2CPP）"
    sdk_framework = "NetflixGames.framework"
    sdk_marker = GEN2_UNITY_MARKER
    shim = "gen2_unity"


class Gen0Unity(CAbiHandler):
    key = "gen0-unity"
    summary = "gen-0 NGP SDK，ngp_* C ABI、事件式登入（Unity IL2CPP）"
    sdk_framework = "NGP.framework"
    sdk_marker = GEN0_UNITY_MARKER
    shim = "gen0_unity"


class ObjcHandler(Handler):
    sdk_framework = ""
    markers = ()
    markers_all = ()

    def sdk_binary(self, bundle):
        name = bundle.prefix + "Frameworks/" + self.sdk_framework + "/" + self.sdk_framework[:-len(".framework")]
        return name if name in bundle.names else None

    def game_binaries(self, bundle):
        skip = {self.sdk_framework, "NetflixGames-companion.framework", SHIM_FRAMEWORK}
        out = [bundle.main_binary()]
        for directory in bundle.framework_dirs():
            if directory not in skip:
                out.append(bundle.framework_binary(directory))
        return [name for name in out if name]

    def marker_importers(self, bundle):
        return [
            name
            for name in self.game_binaries(bundle)
            if name in bundle.names and stream_has(bundle.archive, bundle.entry(name), self.markers_all)
        ]

    def detect(self, bundle):
        if not self.sdk_binary(bundle):
            return False
        return bool(self.marker_importers(bundle))

    def targets(self, bundle):
        main = bundle.main_binary()
        out = [main] if main else []
        out.extend(name for name in self.marker_importers(bundle) if name != main)
        return out


class Gen0Objc(ObjcHandler):
    key = "gen0-objc"
    summary = "gen-0 NGP SDK，Obj-C NetflixSDK facade（Unreal）"
    sdk_framework = "NGP.framework"
    markers = GEN0_OBJC_MARKERS
    markers_all = GEN0_OBJC_MARKERS
    shim = "gen0_objc"


class Gen2Objc(ObjcHandler):
    key = "gen2-objc"
    summary = "gen-2 com.netflix.games SDK，Swift @objc API（GameMaker）"
    sdk_framework = "NetflixGames.framework"
    markers = GEN2_OBJC_MARKERS
    markers_all = GEN2_OBJC_MARKERS
    shim = "gen2_objc"


HANDLERS = (Gen2Unity(), Gen0Unity(), Gen2Objc(), Gen0Objc())


def app_prefix(archive):
    for name in archive.namelist():
        if name.startswith("Payload/") and ".app/" in name:
            head = name[len("Payload/"):].split("/")[0]
            if head.endswith(".app"):
                return "Payload/" + head + "/"
    raise RuntimeError("IPA 裡沒有 Payload/*.app")


def relax_install_restrictions(bundle, work, progress):
    info_name = bundle.prefix + "Info.plist"
    if info_name not in bundle.names:
        return None, []
    data = plistlib.loads(bundle.archive.read(info_name))
    removed = [key for key in ("UISupportedDevices", "ITSDRMScheme") if key in data]
    for key in removed:
        del data[key]
    changed = bool(removed)
    for key in ("UIFileSharingEnabled", "LSSupportsOpeningDocumentsInPlace"):
        if data.get(key) is not True:
            data[key] = True
            changed = True
    if not changed:
        return None, removed
    target = os.path.join(work, "Info.plist")
    with open(target, "wb") as handle:
        handle.write(plistlib.dumps(data, fmt=plistlib.FMT_BINARY))
    progress.advance(0)
    return target, removed


def run(params, write):
    ipa = params["ipa"]
    output = params["output"]
    work = params["work"]
    shim_dir = params["shimdir"]
    level = int(params.get("level", 1))
    progress = Progress(write)
    os.makedirs(work, exist_ok=True)
    os.makedirs(os.path.dirname(output) or ".", exist_ok=True)

    with zipfile.ZipFile(ipa) as archive:
        prefix = app_prefix(archive)
        bundle = Bundle(archive, prefix)
        app_name = prefix.rstrip("/").split("/")[-1][:-len(".app")]
        bundle_id = bundle.info.get("CFBundleIdentifier")

        progress.stage("detect", 1)
        main = bundle.main_binary()
        if not main:
            raise RuntimeError("找不到主執行檔（CFBundleExecutable）")
        main_path = os.path.join(work, "main")
        extract_entry(archive, main, main_path)
        if is_encrypted(main_path):
            raise RuntimeError("這個 IPA 的主程式仍受 FairPlay 加密。請先用 FairDecrypt 解密後再補丁。")

        handler = None
        for candidate in HANDLERS:
            progress.advance(0)
            if candidate.detect(bundle):
                handler = candidate
                break
        if handler is None:
            sdk = next((name for name in ("NetflixGames.framework", "NGP.framework")
                        if (prefix + "Frameworks/" + name) in archive.namelist()), None)
            if sdk:
                raise RuntimeError("%s 存在，但沒有任何 handler 符合。無法辨識引擎綁定。" % sdk)
            raise RuntimeError("bundle 裡找不到 Netflix SDK framework，這看起來不是 Netflix iOS 遊戲。")

        progress.stage("patch", 1)
        replacements = {}
        wired = []
        for index, name in enumerate(handler.targets(bundle)):
            progress.advance(0)
            target = main_path if name == main else os.path.join(work, "target-%d" % index)
            if name != main:
                extract_entry(archive, name, target)
            results = macho_add_load_dylib(target, SHIM_LOAD_PATH)
            if "added" in results or "already" in results:
                wired.append(name[len(prefix):])
                replacements[name] = target
        if not wired:
            raise RuntimeError("無法把 shim 接進任何執行檔（Mach-O 版面不符預期）")

        relaxed, removed = relax_install_restrictions(bundle, work, progress)
        if relaxed:
            replacements[prefix + "Info.plist"] = relaxed

        shim_source = os.path.join(shim_dir, handler.shim + ".bin")
        if not os.path.exists(shim_source):
            raise RuntimeError("缺少 shim：%s" % handler.shim)
        minimum_os = bundle.info.get("MinimumOSVersion") or "12.0"
        shim_binary = os.path.join(work, SHIM_BINARY)
        shutil.copyfile(shim_source, shim_binary)
        macho_set_min_os(shim_binary, minimum_os)
        shim_plist = os.path.join(work, "shim-Info.plist")
        with open(shim_plist, "wb") as handle:
            handle.write(plistlib.dumps({
                "CFBundleDevelopmentRegion": "en",
                "CFBundleExecutable": SHIM_BINARY,
                "CFBundleIdentifier": "com.netflixoffline.patcher.shim",
                "CFBundleInfoDictionaryVersion": "6.0",
                "CFBundleName": SHIM_BINARY,
                "CFBundlePackageType": "FMWK",
                "CFBundleShortVersionString": "1.0",
                "CFBundleVersion": "1",
                "MinimumOSVersion": minimum_os,
            }))

        entries = archive.infolist()
        total = 0
        for info in entries:
            total += info.file_size if info.filename in replacements else info.compress_size
        total += os.path.getsize(shim_binary) + os.path.getsize(shim_plist)
        progress.stage("pack", total)

        partial = output + ".part"
        writer = ZipWriter(partial)
        try:
            with open(ipa, "rb") as source:
                for info in entries:
                    name = info.filename
                    if name.startswith(prefix + "Frameworks/" + SHIM_FRAMEWORK + "/"):
                        continue
                    if name in replacements:
                        writer.write_file(info, replacements[name], level, progress.advance)
                    else:
                        writer.copy_raw(source, info, progress.advance)
            framework = prefix + "Frameworks/" + SHIM_FRAMEWORK + "/"
            writer.write_new(framework + SHIM_BINARY, shim_binary, 0o100755, level, progress.advance)
            writer.write_new(framework + "Info.plist", shim_plist, 0o100644, level, progress.advance)
            writer.close()
        except BaseException:
            writer.handle.close()
            if os.path.exists(partial):
                os.remove(partial)
            raise
        os.replace(partial, output)

    return {
        "ok": True,
        "appName": app_name,
        "bundleId": bundle_id,
        "handler": handler.key,
        "summary": handler.summary,
        "wired": wired,
        "removed": removed,
        "bytes": os.path.getsize(output),
    }


def run_job(ipa, output, shim_dir, log=None):
    work = tempfile.mkdtemp(prefix="nfxpatch-")
    params = {"ipa": ipa, "output": output, "shimdir": shim_dir, "work": work, "level": 1}

    def write(line):
        if log:
            log(line)

    try:
        return run(params, write)
    finally:
        shutil.rmtree(work, ignore_errors=True)
