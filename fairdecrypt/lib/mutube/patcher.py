import os
import plistlib
import re
import struct
import zipfile
from pathlib import Path

YTTV_NEEDLE = b"yttv"
CSP_PREFIX = b"sponsorblock.inf.re sponsor.ajay.app dearrow-thumb.ajay.app cdn.jsdelivr.net "
LOG_HTML_ENTRY = b"MUTUBE_HTMLSCRIPT ra=%p\n"
LOG_HTML_INJECT = b"MUTUBE_HTMLSCRIPT injected\n"
LOG_CSP_ENTRY = b"MUTUBE_CSP ra=%p\n"
LOG_CSP_INJECT = b"MUTUBE_CSP injected\n"
LOG_VP9_HW_REQUESTED = b"MUTUBE_VP9_HW requested supplemental vp09 decoder registration\n"
LOG_VP9_HW_UNAVAILABLE = b"MUTUBE_VP9_HW symbol unavailable (tvOS < 26.2)\n"
SAVE_SIZE = 0xB0
REG_PAIRS = [(0, 1), (2, 3), (4, 5), (6, 7), (8, 9), (10, 11), (12, 13), (14, 15), (16, 17), (18, 19), (29, 30)]
PATCH_CAVES = ("header", "text_tail", "text_gaps")
MIN_TEXT_GAP_BYTES = 64

PATCHES = [
    {
        "name": "htmlscript",
        "kind": "html",
        "entry_va": 0x100EBD830,
        "expect": ("ldrb", "w8, [x0, #0x4b0]"),
    },
    {
        "name": "csp",
        "kind": "csp",
        "entry_va": 0x101515AC8,
        "expect": ("mov", "x21, x2"),
    },
]

COBALT_HOOKS = [
    {
        "name": "cobalt_vp9_profile2_support",
        "kind": "media_support",
        "entry_va": 0x101180894,
        "expect": ("mov", "x20, x1"),
    },
    {
        "name": "cobalt_vp9_hw_decode",
        "kind": "vp9_hw_decode",
        "entry_va": 0x101150958,
        "patch_va": 0x101150998,
        "expect": ("mov", "w0, #0x3039"),
    },
]

COBALT_HDR_PATCHES = [
    {
        "name": "cobalt_display_criteria_gate",
        "va": 0x101142BE4,
        "expect": ("cbz", "w0, #0x101142d0c"),
        "replacement": 0xD503201F,
    },
    {
        "name": "cobalt_vp9_hdr_hw_gate",
        "va": 0x10114F840,
        "expect": ("cbz", "w0, #0x10114f874"),
        "replacement": 0xD503201F,
    },
    {
        "name": "cobalt_vp9_hdr_4k60_gate",
        "va": 0x10114F870,
        "expect": ("b", "#0x10114f730"),
        "replacement": 0x14000009,
    },
]

MH_MAGIC_64 = 0xFEEDFACF
LC_SYMTAB = 0x2
LC_DYSYMTAB = 0xB
LC_SEGMENT_64 = 0x19
LC_ENCRYPTION_INFO = 0x21
LC_ENCRYPTION_INFO_64 = 0x2C


def reg_index(name):
    if name in ("sp", "xzr", "wzr"):
        return 31
    if name[:1] in ("x", "w") and name[1:].isdigit():
        value = int(name[1:])
        if 0 <= value <= 30:
            return value
    raise ValueError("bad register: %s" % name)


def parse_number(text):
    return int(text.strip(), 0)


def immediate(text):
    if not text.startswith("#"):
        raise ValueError("expected immediate: %s" % text)
    return parse_number(text[1:])


def branch_target(text, labels):
    if text.startswith("#"):
        return parse_number(text[1:])
    if text not in labels:
        raise ValueError("unknown label: %s" % text)
    return labels[text]


def memory_operand(text):
    if not (text.startswith("[") and text.endswith("]")):
        raise ValueError("expected memory operand: %s" % text)
    parts = [part.strip() for part in text[1:-1].split(",")]
    base = parts[0]
    offset = immediate(parts[1]) if len(parts) > 1 else 0
    return base, offset


def encode_instruction(line, pc, labels):
    parts = line.split(None, 1)
    mnemonic = parts[0]
    operands = parts[1].strip() if len(parts) > 1 else ""
    if mnemonic == ".word":
        return parse_number(operands) & 0xFFFFFFFF

    if mnemonic in ("stp", "ldp"):
        match = re.fullmatch(r"(x\d+)\s*,\s*(x\d+)\s*,\s*(\[[^\]]+\])", operands)
        if not match:
            raise ValueError("bad %s: %s" % (mnemonic, line))
        rt = reg_index(match.group(1))
        rt2 = reg_index(match.group(2))
        base, offset = memory_operand(match.group(3))
        rn = reg_index(base)
        if offset % 8 or not -512 <= offset <= 504:
            raise ValueError("%s offset out of range: %d" % (mnemonic, offset))
        opc = 0xA9000000 if mnemonic == "stp" else 0xA9400000
        return opc | (((offset // 8) & 0x7F) << 15) | (rt2 << 10) | (rn << 5) | rt

    if mnemonic in ("ldr", "ldrb"):
        match = re.fullmatch(r"(x\d+|w\d+)\s*,\s*(\[[^\]]+\])", operands)
        if not match:
            raise ValueError("bad %s: %s" % (mnemonic, line))
        rt = reg_index(match.group(1))
        base, offset = memory_operand(match.group(2))
        rn = reg_index(base)
        if mnemonic == "ldr":
            if offset % 8 or not 0 <= offset <= 32760:
                raise ValueError("ldr offset out of range: %d" % offset)
            return 0xF9400000 | ((offset // 8) << 10) | (rn << 5) | rt
        if not 0 <= offset <= 4095:
            raise ValueError("ldrb offset out of range: %d" % offset)
        return 0x39400000 | (offset << 10) | (rn << 5) | rt

    if mnemonic == "mov":
        match = re.fullmatch(r"(x\d+|w\d+)\s*,\s*(.+)", operands)
        if not match:
            raise ValueError("bad mov: %s" % line)
        dst = match.group(1)
        src = match.group(2).strip()
        rd = reg_index(dst)
        if src.startswith("#"):
            value = parse_number(src[1:])
            if not 0 <= value <= 0xFFFF:
                raise ValueError("mov immediate out of range: %s" % line)
            if dst.startswith("w"):
                return 0x52800000 | (value << 5) | rd
            return 0xD2800000 | (value << 5) | rd
        rm = reg_index(src)
        return 0xAA0003E0 | (rm << 16) | rd

    if mnemonic in ("movz", "movk", "movn"):
        match = re.fullmatch(r"(x\d+|w\d+)\s*,\s*(#[0-9a-fA-Fx]+)(?:\s*,\s*lsl\s*#(\d+))?", operands)
        if not match:
            raise ValueError("bad %s: %s" % (mnemonic, line))
        dst = match.group(1)
        rd = reg_index(dst)
        value = parse_number(match.group(2)[1:])
        shift = int(match.group(3)) if match.group(3) else 0
        if shift % 16 or not 0 <= shift <= 48:
            raise ValueError("%s shift out of range: %s" % (mnemonic, line))
        if dst.startswith("w"):
            base = {"movz": 0x52800000, "movk": 0x72800000, "movn": 0x12800000}[mnemonic]
        else:
            base = {"movz": 0xD2800000, "movk": 0xF2800000, "movn": 0x92800000}[mnemonic]
        return base | ((shift // 16) << 21) | ((value & 0xFFFF) << 5) | rd

    if mnemonic in ("add", "sub"):
        match = re.fullmatch(r"(x\d+|sp)\s*,\s*(x\d+|sp)\s*,\s*(.+)", operands)
        if not match:
            raise ValueError("bad %s: %s" % (mnemonic, line))
        rd = reg_index(match.group(1))
        rn = reg_index(match.group(2))
        right = match.group(3).strip()
        if right.startswith("#"):
            value = immediate(right)
            if not 0 <= value <= 0xFFF:
                raise ValueError("%s immediate out of range: %s" % (mnemonic, line))
            opc = 0x91000000 if mnemonic == "add" else 0xD1000000
            return opc | (value << 10) | (rn << 5) | rd
        rm = reg_index(right)
        base = 0x8B000000 if mnemonic == "add" else 0xCB000000
        return base | (rm << 16) | (rn << 5) | rd

    if mnemonic == "cmn":
        match = re.fullmatch(r"(x\d+)\s*,\s*(#[0-9a-fA-Fx]+)", operands)
        if not match:
            raise ValueError("bad cmn: %s" % line)
        rn = reg_index(match.group(1))
        value = parse_number(match.group(2)[1:])
        if not 0 <= value <= 0xFFF:
            raise ValueError("cmn immediate out of range: %s" % line)
        return 0xB1000000 | (value << 10) | (rn << 5) | 31

    if mnemonic == "and":
        match = re.fullmatch(r"(x\d+)\s*,\s*(x\d+)\s*,\s*(#[0-9a-fA-Fx]+)", operands)
        if not match:
            raise ValueError("bad and: %s" % line)
        rd = reg_index(match.group(1))
        rn = reg_index(match.group(2))
        value = parse_number(match.group(3)[1:])
        if value != 0xFFFFFFFFFFFFF000:
            raise ValueError("unsupported and mask: %s" % line)
        return 0x92400000 | (52 << 16) | (51 << 10) | (rn << 5) | rd

    if mnemonic == "adr":
        match = re.fullmatch(r"(x\d+)\s*,\s*(.+)", operands)
        if not match:
            raise ValueError("bad adr: %s" % line)
        rd = reg_index(match.group(1))
        offset = branch_target(match.group(2).strip(), labels) - pc
        if offset % 4 or not -(1 << 20) <= offset < (1 << 20):
            raise ValueError("adr target out of range: %s" % line)
        return 0x10000000 | ((offset & 3) << 29) | (((offset >> 2) & 0x7FFFF) << 5) | rd

    if mnemonic == "b":
        offset = branch_target(operands, labels) - pc
        if offset % 4 or not -(1 << 27) <= offset < (1 << 27):
            raise ValueError("b target out of range: %s" % line)
        return 0x14000000 | ((offset >> 2) & 0x3FFFFFF)

    if mnemonic == "b.eq":
        offset = branch_target(operands, labels) - pc
        if offset % 4 or not -(1 << 20) <= offset < (1 << 20):
            raise ValueError("b.eq target out of range: %s" % line)
        return 0x54000000 | (((offset >> 2) & 0x7FFFF) << 5)

    if mnemonic in ("cbz", "cbnz"):
        match = re.fullmatch(r"([xw]\d+)\s*,\s*(.+)", operands)
        if not match:
            raise ValueError("bad %s: %s" % (mnemonic, line))
        rt = reg_index(match.group(1))
        offset = branch_target(match.group(2).strip(), labels) - pc
        if offset % 4 or not -(1 << 20) <= offset < (1 << 20):
            raise ValueError("%s target out of range: %s" % (mnemonic, line))
        if match.group(1).startswith("x"):
            base = 0xB4000000 if mnemonic == "cbz" else 0xB5000000
        else:
            base = 0x34000000 if mnemonic == "cbz" else 0x35000000
        return base | (((offset >> 2) & 0x7FFFF) << 5) | rt

    if mnemonic in ("tbz", "tbnz"):
        match = re.fullmatch(r"([xw]\d+)\s*,\s*(#\d+)\s*,\s*(.+)", operands)
        if not match:
            raise ValueError("bad %s: %s" % (mnemonic, line))
        rt = reg_index(match.group(1))
        bit = parse_number(match.group(2)[1:])
        offset = branch_target(match.group(3).strip(), labels) - pc
        if offset % 4 or not -(1 << 15) <= offset < (1 << 15):
            raise ValueError("%s target out of range: %s" % (mnemonic, line))
        if mnemonic == "tbz" and bit >= 32 and match.group(1).startswith("w"):
            raise ValueError("bad tbz bit: %s" % line)
        base = 0x36000000 if mnemonic == "tbz" else 0x37000000
        return base | ((bit // 32) << 31) | ((bit % 32) << 19) | (((offset >> 2) & 0x3FFF) << 5) | rt

    if mnemonic == "blr":
        return 0xD63F0000 | (reg_index(operands) << 5)

    if mnemonic == "ret":
        return 0xD65F03C0

    raise ValueError("unsupported instruction: %s" % line)


def assemble(lines, base):
    labels = {}
    address = base
    for raw in lines:
        line = raw.strip()
        if not line:
            continue
        if line.endswith(":"):
            labels[line[:-1]] = address
            continue
        address += 4
    output = bytearray()
    address = base
    for raw in lines:
        line = raw.strip()
        if not line or line.endswith(":"):
            continue
        output += struct.pack("<I", encode_instruction(line, address, labels))
        address += 4
    return bytes(output)


def instruction_matches(word, va, expect):
    try:
        return encode_instruction(("%s %s" % expect).strip(), va, {}) == word
    except ValueError:
        return False


def is_prologue_word(word):
    if word == 0xD503237F:
        return True
    if (word & 0xFFFFFF1F) in (0xD503201F, 0xD503241F):
        return True
    if (word & 0xFFC00000) == 0xD1000000 and ((word >> 5) & 31) == 31 and (word & 31) == 31:
        return True
    if (word & 0xFFC00000) in (0xA8000000, 0xA8800000, 0xA9000000, 0xA9800000) and ((word >> 5) & 31) == 31:
        return True
    if (word & 0xFFC00000) == 0x91000000 and ((word >> 5) & 31) == 31 and (word & 31) == 29:
        return True
    return False


def encode_bl(src_pc, dst):
    offset = dst - src_pc
    if offset % 4:
        raise ValueError("bl target must be 4-byte aligned")
    imm26 = offset >> 2
    if not (-(1 << 25) <= imm26 < (1 << 25)):
        raise ValueError("bl target out of range")
    return 0x94000000 | (imm26 & 0x03FFFFFF)


def read_u32(data, offset):
    return struct.unpack_from("<I", data, offset)[0]


def asm_lines(lines, base=0):
    return assemble(lines, base)


def mov64(reg, value):
    return [
        "movz %s, #0x%x" % (reg, value & 0xFFFF),
        "movk %s, #0x%x, lsl #16" % (reg, (value >> 16) & 0xFFFF),
        "movk %s, #0x%x, lsl #32" % (reg, (value >> 32) & 0xFFFF),
        "movk %s, #0x%x, lsl #48" % (reg, (value >> 48) & 0xFFFF),
    ]


def load_addr(reg, value, slide_reg="x19"):
    return [*mov64(reg, value), "add %s, %s, %s" % (reg, reg, slide_reg)]


def save_regs():
    out = ["sub sp, sp, #0x%x" % SAVE_SIZE]
    for index, (first, second) in enumerate(REG_PAIRS):
        out.append("stp x%d, x%d, [sp, #0x%x]" % (first, second, index * 0x10))
    return out


def restore_regs():
    out = []
    for index, (first, second) in reversed(list(enumerate(REG_PAIRS))):
        out.append("ldp x%d, x%d, [sp, #0x%x]" % (first, second, index * 0x10))
    out.append("add sp, sp, #0x%x" % SAVE_SIZE)
    return out


def load_payload():
    text = Path(__file__).with_name("inject.js").read_text(encoding="ascii")
    lines = [line for line in text.splitlines() if not line.lstrip().startswith("//")]
    cleaned = "\n".join(lines).strip()
    if not cleaned:
        raise ValueError("inject.js is empty")
    return cleaned.encode("ascii")


def find_text_caves(data, segment, text_off, header_end):
    seg_start = segment["fileoff"]
    seg_end = seg_start + min(segment["filesize"], segment["vmsize"])
    sections = sorted(
        (section for section in segment["sections"] if section["size"] > 0 and section["offset"] >= seg_start),
        key=lambda section: section["offset"],
    )
    by_kind = {"header": [], "text_tail": [], "text_gaps": []}
    if header_end < text_off:
        by_kind["header"].append(("header", header_end, text_off))
    if sections:
        tail_start = (max(section["offset"] + section["size"] for section in sections) + 15) & ~15
        if tail_start < seg_end and not any(data[tail_start:seg_end]):
            by_kind["text_tail"].append(("text_tail", tail_start, seg_end))
        prev_end = sections[0]["offset"] + sections[0]["size"]
        for section in sections[1:]:
            gap_start = (prev_end + 15) & ~15
            gap_end = section["offset"]
            if gap_end - gap_start >= MIN_TEXT_GAP_BYTES and not any(data[gap_start:gap_end]):
                by_kind["text_gaps"].append(("gap:" + section["name"], gap_start, gap_end))
            prev_end = max(prev_end, section["offset"] + section["size"])
    caves = []
    for entry in PATCH_CAVES:
        if isinstance(entry, str):
            caves.extend(by_kind.get(entry, []))
        else:
            start, end = entry
            if not (seg_start <= start < end <= seg_end) or any(data[start:end]):
                raise ValueError("invalid custom __TEXT cave: %s..%s" % (hex(start), hex(end)))
            caves.append(("custom:" + hex(start), start, end))
    return caves


def parse_macho_info(data):
    if len(data) < 32:
        raise ValueError("Mach-O header truncated")
    magic = read_u32(data, 0)
    if magic != MH_MAGIC_64:
        raise ValueError("unsupported Mach-O magic: %08x" % magic)
    ncmds, sizeofcmds = struct.unpack_from("<II", data, 16)
    end = 32 + sizeofcmds
    if end > len(data):
        raise ValueError("load commands truncated")
    text = None
    stubs = None
    text_seg = None
    symtab = None
    indirect = None
    cursor = 32
    for _ in range(ncmds):
        if cursor + 8 > end:
            raise ValueError("load commands malformed")
        cmd, cmdsize = struct.unpack_from("<II", data, cursor)
        if cmdsize < 8 or cursor + cmdsize > end:
            raise ValueError("load commands malformed")
        if cmd == LC_SEGMENT_64:
            segname = data[cursor + 8:cursor + 24].split(b"\0")[0].decode("ascii", "replace")
            vmaddr, vmsize, fileoff, filesize = struct.unpack_from("<4Q", data, cursor + 24)
            nsects = read_u32(data, cursor + 64)
            if segname == "__TEXT":
                text_seg = {"vmaddr": vmaddr, "vmsize": vmsize, "fileoff": fileoff, "filesize": filesize, "sections": []}
            for index in range(nsects):
                base = cursor + 72 + index * 80
                if base + 80 > cursor + cmdsize:
                    break
                sectname = data[base:base + 16].split(b"\0")[0].decode("ascii", "replace")
                addr, size = struct.unpack_from("<QQ", data, base + 32)
                offset, _align, _reloff, _nreloc, _flags, r1, r2, _r3 = struct.unpack_from("<8I", data, base + 48)
                if segname == "__TEXT":
                    text_seg["sections"].append({"name": sectname, "offset": offset, "size": size})
                if sectname == "__text":
                    text = {"va": addr, "off": offset, "size": size}
                elif sectname == "__stubs":
                    stubs = {"va": addr, "size": size, "reserved1": r1, "reserved2": r2}
        elif cmd == LC_SYMTAB:
            symoff, nsyms, stroff, strsize = struct.unpack_from("<4I", data, cursor + 8)
            symtab = {"symoff": symoff, "nsyms": nsyms, "stroff": stroff, "strsize": strsize}
        elif cmd == LC_DYSYMTAB:
            indirectsymoff, nindirectsyms = struct.unpack_from("<2I", data, cursor + 8 + 12 * 4)
            indirect = {"symoff": indirectsymoff, "count": nindirectsyms}
        cursor += cmdsize
    if not text or not stubs or not text_seg or not symtab or not indirect:
        raise ValueError("required Mach-O structures missing (__TEXT/__text/__stubs/dysymtab)")
    header_end = text_seg["fileoff"] + 32 + sizeofcmds
    return {
        "data": data,
        "text_va": text["va"],
        "text_off": text["off"],
        "text_size": text["size"],
        "text_seg_va": text_seg["vmaddr"],
        "text_seg_off": text_seg["fileoff"],
        "header_end": header_end,
        "caves": find_text_caves(data, text_seg, text["off"], header_end),
        "stubs": stubs,
        "symtab": symtab,
        "indirect": indirect,
    }


def symbol_name(info, index):
    data = info["data"]
    symtab = info["symtab"]
    if index < 0 or index >= symtab["nsyms"]:
        return None
    strx = read_u32(data, symtab["symoff"] + index * 16)
    if strx == 0:
        return None
    start = symtab["stroff"] + strx
    stop = data.find(b"\0", start)
    if stop < 0:
        stop = len(data)
    try:
        return bytes(data[start:stop]).decode("utf-8")
    except UnicodeDecodeError:
        return None


def va_to_off(info, va):
    offset = info["text_off"] + (va - info["text_va"])
    if offset < info["text_off"] or offset + 4 > info["text_off"] + info["text_size"]:
        raise ValueError("VA out of __text bounds: %s" % hex(va))
    return offset


def resolve_patch_site(data, info, entry_va, max_scan=24):
    first_off = va_to_off(info, entry_va)
    if not is_prologue_word(read_u32(data, first_off)):
        raise ValueError("entry %s is not a prologue start (%08x)" % (hex(entry_va), read_u32(data, first_off)))
    for index in range(1, max_scan + 1):
        site_va = entry_va + index * 4
        site_off = va_to_off(info, site_va)
        word = read_u32(data, site_off)
        if not is_prologue_word(word):
            return site_va, site_off, word, word
    raise ValueError("failed to find first non-prologue instruction after %s" % hex(entry_va))


def resolve_stub_va(info, symbol):
    stubs = info["stubs"]
    stub_size = stubs["reserved2"]
    if stub_size == 0:
        raise ValueError("__stubs has zero stub size")
    data = info["data"]
    indirect = info["indirect"]
    if indirect["symoff"] + indirect["count"] * 4 > len(data):
        raise ValueError("indirect symbol table truncated")
    for index in range(stubs["size"] // stub_size):
        slot = stubs["reserved1"] + index
        if slot >= indirect["count"]:
            break
        symbol_index = read_u32(data, indirect["symoff"] + slot * 4)
        if symbol_name(info, symbol_index) == symbol:
            return stubs["va"] + index * stub_size
    raise ValueError("stub not found for symbol %s" % symbol)


class Allocator:
    def __init__(self, caves):
        if not caves:
            raise ValueError("no __TEXT padding caves available")
        self.caves = [
            {"name": name, "start": start, "end": end, "cursor": start}
            for name, start, end in caves
        ]

    def alloc(self, size, align=1):
        for cave in self.caves:
            offset = (cave["cursor"] + align - 1) & ~(align - 1)
            if offset + size <= cave["end"]:
                cave["cursor"] = offset + size
                return offset
        available = ", ".join("%s:%dB" % (cave["name"], cave["end"] - cave["cursor"]) for cave in self.caves)
        raise ValueError("patch region out of space for %dB (%s)" % (size, available))

    def usage(self):
        return [
            (cave["name"], cave["cursor"] - cave["start"], cave["end"] - cave["start"], cave["start"], cave["end"])
            for cave in self.caves
        ]


def emit_log(addrs, key, include_ra, enabled):
    if not enabled:
        return []
    lines = [*load_addr("x0", addrs[key])]
    if include_ra:
        lines.append("mov x1, x30")
    lines += [*load_addr("x16", addrs["printf"]), "blr x16"]
    return lines


def build_stub(kind, stub_va, addrs, orig_ins, enable_printf_logs):
    label = "stub_%s" % kind
    stub_page = stub_va & ~0xFFF
    lines = ["%s:" % label, *save_regs()]
    lines += [
        "adr x17, %s" % label,
        "and x17, x17, #0xfffffffffffff000",
        *mov64("x16", stub_page),
        "sub x17, x17, x16",
        "mov x19, x17",
    ]
    if kind == "html":
        lines += [
            *emit_log(addrs, "log_html_entry", True, enable_printf_logs),
            "ldr x0, [sp, #0x08]",
            *load_addr("x1", addrs["yttv"]),
            "mov x2, #0",
            *mov64("x3", addrs["yttv_len"]),
            *load_addr("x16", addrs["find"]),
            "blr x16",
            "cmn x0, #1",
            "b.eq html_skip",
            "ldr x0, [sp, #0x08]",
            "mov x1, #0",
            *load_addr("x2", addrs["inject"]),
            *mov64("x3", addrs["inject_len"]),
            *load_addr("x16", addrs["insert"]),
            "blr x16",
            *emit_log(addrs, "log_html_inject", False, enable_printf_logs),
            "html_skip:",
        ]
    elif kind == "csp":
        lines += [
            *emit_log(addrs, "log_csp_entry", True, enable_printf_logs),
            "ldr x0, [sp, #0x10]",
            "mov x1, #0",
            *load_addr("x2", addrs["csp"]),
            *mov64("x3", addrs["csp_len"]),
            *load_addr("x16", addrs["insert"]),
            "blr x16",
            *emit_log(addrs, "log_csp_inject", False, enable_printf_logs),
        ]
    elif kind == "media_support":
        lines += [
            "ldr x0, [sp]",
            "cbz x0, media_profile2_continue",
            *load_addr("x1", addrs["vp9_profile2_full"]),
            *load_addr("x16", addrs["strstr"]),
            "blr x16",
            "cbnz x0, media_profile2_check_hdr",
            "ldr x0, [sp]",
            *load_addr("x1", addrs["vp9_profile2_short"]),
            *load_addr("x16", addrs["strstr"]),
            "blr x16",
            "cbz x0, media_profile2_continue",
            "media_profile2_check_hdr:",
            *load_addr("x0", addrs["avplayer_class_name"]),
            *load_addr("x16", addrs["objc_get_class"]),
            "blr x16",
            "cbz x0, media_profile2_continue",
            "mov x20, x0",
            "movn x0, #1",
            *load_addr("x1", addrs["sel_register_name_symbol"]),
            *load_addr("x16", addrs["dlsym"]),
            "blr x16",
            "cbz x0, media_profile2_continue",
            "mov x16, x0",
            *load_addr("x0", addrs["hdr_eligible_selector"]),
            "blr x16",
            "cbz x0, media_profile2_continue",
            "mov x21, x0",
            "movn x0, #1",
            *load_addr("x1", addrs["class_get_method_symbol"]),
            *load_addr("x16", addrs["dlsym"]),
            "blr x16",
            "cbz x0, media_profile2_continue",
            "mov x16, x0",
            "mov x0, x20",
            "mov x1, x21",
            "blr x16",
            "cbz x0, media_profile2_continue",
            "mov x0, x20",
            "mov x1, x21",
            *load_addr("x16", addrs["objc_msg_send"]),
            "blr x16",
            "tbz w0, #0, media_profile2_continue",
            "media_profile2_supported:",
            *restore_regs(),
            "mov w0, #2",
            "ldp x29, x30, [sp, #0x130]",
            "ldp x20, x19, [sp, #0x120]",
            "ldp x22, x21, [sp, #0x110]",
            "ldp x28, x27, [sp, #0x100]",
            "add sp, sp, #0x140",
            "ret",
            "media_profile2_continue:",
        ]
    elif kind == "vp9_hw_decode":
        lines += [
            "movn x0, #1",
            *load_addr("x1", addrs["vt_register_supplemental_symbol"]),
            *load_addr("x16", addrs["dlsym"]),
            "blr x16",
            "cbz x0, vp9_hw_unavailable",
            "mov x16, x0",
            "movz w0, #0x3039",
            "movk w0, #0x7670, lsl #16",
            "blr x16",
            *emit_log(addrs, "log_vp9_hw_requested", False, enable_printf_logs),
            "b vp9_hw_done",
            "vp9_hw_unavailable:",
            *emit_log(addrs, "log_vp9_hw_unavailable", False, enable_printf_logs),
            "vp9_hw_done:",
        ]
    else:
        raise ValueError("unknown stub kind: %s" % kind)
    lines += [*restore_regs(), ".word 0x%08x" % orig_ins, "ret"]
    return asm_lines(lines, stub_va)


def patch_binary(data, enable_printf_logs=False):
    info = parse_macho_info(data)
    alloc = Allocator(info["caves"])

    def put(blob, align=4):
        offset = alloc.alloc(len(blob), align)
        data[offset:offset + len(blob)] = blob
        return offset

    js = load_payload()
    offsets = {
        "yttv": put(YTTV_NEEDLE + b"\0"),
        "inject": put(js + b"\0"),
        "csp": put(CSP_PREFIX + b"\0"),
        "vp9_profile2_full": put(b"vp09.02\0"),
        "vp9_profile2_short": put(b"vp9.2\0"),
        "avplayer_class_name": put(b"AVPlayer\0"),
        "sel_register_name_symbol": put(b"sel_registerName\0"),
        "class_get_method_symbol": put(b"class_getClassMethod\0"),
        "hdr_eligible_selector": put(b"eligibleForHDRPlayback\0"),
        "vt_register_supplemental_symbol": put(b"VTRegisterSupplementalVideoDecoderIfAvailable\0"),
    }
    if enable_printf_logs:
        offsets |= {
            "log_html_entry": put(LOG_HTML_ENTRY + b"\0"),
            "log_html_inject": put(LOG_HTML_INJECT + b"\0"),
            "log_csp_entry": put(LOG_CSP_ENTRY + b"\0"),
            "log_csp_inject": put(LOG_CSP_INJECT + b"\0"),
            "log_vp9_hw_requested": put(LOG_VP9_HW_REQUESTED + b"\0"),
            "log_vp9_hw_unavailable": put(LOG_VP9_HW_UNAVAILABLE + b"\0"),
        }

    f2v = lambda offset: info["text_seg_va"] + (offset - info["text_seg_off"])
    addrs = {key: f2v(value) for key, value in offsets.items()}
    addrs |= {
        "yttv_len": len(YTTV_NEEDLE),
        "inject_len": len(js),
        "csp_len": len(CSP_PREFIX),
        "find": resolve_stub_va(info, "__ZNKSt3__112basic_stringIcNS_11char_traitsIcEENS_9allocatorIcEEE4findEPKcmm"),
        "insert": resolve_stub_va(info, "__ZNSt3__112basic_stringIcNS_11char_traitsIcEENS_9allocatorIcEEE6insertEmPKcm"),
        "strstr": resolve_stub_va(info, "_strstr"),
        "objc_get_class": resolve_stub_va(info, "_objc_getClass"),
        "objc_msg_send": resolve_stub_va(info, "_objc_msgSend"),
        "dlsym": resolve_stub_va(info, "_dlsym"),
    }
    if enable_printf_logs:
        addrs["printf"] = resolve_stub_va(info, "_printf")

    resolved = []
    for patch in PATCHES + COBALT_HOOKS:
        if "patch_va" in patch:
            site_va = patch["patch_va"]
            site_off = va_to_off(info, site_va)
            orig_ins = read_u32(data, site_off)
            word = orig_ins
        else:
            site_va, site_off, orig_ins, word = resolve_patch_site(data, info, patch["entry_va"])
        if not instruction_matches(word, site_va, patch["expect"]):
            raise ValueError(
                "%s: at %s expected %s %s, got %08x"
                % (patch["name"], hex(site_va), patch["expect"][0], patch["expect"][1], word)
            )
        resolved.append({**patch, "site_va": site_va, "site_off": site_off, "orig": orig_ins})

    stubs = {}
    for patch in resolved:
        stubs[patch["name"]] = {"len": len(build_stub(patch["kind"], 0, addrs, patch["orig"], enable_printf_logs))}
    for patch in resolved:
        offset = alloc.alloc(stubs[patch["name"]]["len"], 16)
        stubs[patch["name"]] |= {"off": offset, "va": f2v(offset)}
    for patch in resolved:
        stubs[patch["name"]]["blob"] = build_stub(
            patch["kind"], stubs[patch["name"]]["va"], addrs, patch["orig"], enable_printf_logs
        )

    out = []
    for patch in resolved:
        stub = stubs[patch["name"]]
        data[stub["off"]:stub["off"] + len(stub["blob"])] = stub["blob"]
        data[patch["site_off"]:patch["site_off"] + 4] = struct.pack("<I", encode_bl(patch["site_va"], stub["va"]))
        out.append(
            {
                "name": patch["name"],
                "entry_va": patch["entry_va"],
                "patch_site_va": patch["site_va"],
                "stub_va": stub["va"],
                "stub_len": len(stub["blob"]),
            }
        )

    for patch in COBALT_HDR_PATCHES:
        patch_off = va_to_off(info, patch["va"])
        word = read_u32(data, patch_off)
        if not instruction_matches(word, patch["va"], patch["expect"]):
            raise ValueError(
                "%s: at %s expected %s %s, got %08x"
                % (patch["name"], hex(patch["va"]), patch["expect"][0], patch["expect"][1], word)
            )
        data[patch_off:patch_off + 4] = struct.pack("<I", patch["replacement"])
        out.append(
            {
                "name": patch["name"],
                "entry_va": patch["va"],
                "patch_site_va": patch["va"],
                "stub_va": 0,
                "stub_len": 0,
            }
        )
    return out


def strip_supported_devices(raw):
    before = plistlib.loads(raw)
    if "UISupportedDevices" not in before:
        return raw, None
    removed = before["UISupportedDevices"]
    if raw.lstrip().startswith(b"<?xml"):
        out = re.sub(
            rb"[ \t]*<key>UISupportedDevices</key>\s*<array>.*?</array>[ \t]*\r?\n?",
            b"",
            raw,
            count=1,
            flags=re.S,
        )
    else:
        stripped = dict(before)
        stripped.pop("UISupportedDevices")
        out = plistlib.dumps(stripped, fmt=plistlib.FMT_BINARY)
    expected = dict(before)
    expected.pop("UISupportedDevices")
    if plistlib.loads(out) != expected:
        raise ValueError("Info.plist edit changed more than UISupportedDevices")
    return out, removed


def main_cryptid(data):
    if len(data) < 32 or read_u32(data, 0) != MH_MAGIC_64:
        return 0
    ncmds = read_u32(data, 16)
    cursor = 32
    for _ in range(ncmds):
        if cursor + 8 > len(data):
            break
        cmd, cmdsize = struct.unpack_from("<II", data, cursor)
        if cmdsize < 8:
            break
        if cmd in (LC_ENCRYPTION_INFO, LC_ENCRYPTION_INFO_64) and cmdsize >= 20:
            cryptid = read_u32(data, cursor + 16)
            if cryptid:
                return cryptid
        cursor += cmdsize
    return 0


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


def run_job(ipa, output, shim_dir, log=None):
    progress = Progress(log or (lambda line: None))
    os.makedirs(os.path.dirname(output) or ".", exist_ok=True)
    partial = output + ".part"
    with zipfile.ZipFile(ipa) as archive:
        entries = archive.infolist()
        progress.stage("detect", 1)
        binary_info = next((info for info in entries if info.filename.endswith("/YouTubeUnstable")), None)
        if binary_info is None:
            raise RuntimeError("這個 IPA 裡找不到 YouTubeUnstable 主程式，不是 YouTube tvOS 4.54.01")
        plist_info = next(
            (info for info in entries if re.fullmatch(r"Payload/[^/]+\.app/Info\.plist", info.filename)), None
        )
        plist = plistlib.loads(archive.read(plist_info.filename)) if plist_info else {}
        prefix = binary_info.filename.rsplit("/", 1)[0]
        app_name = prefix.split("/")[-1][:-len(".app")]
        bundle_id = plist.get("CFBundleIdentifier")
        binary = bytearray(archive.read(binary_info.filename))
        if main_cryptid(binary):
            raise RuntimeError("這個 IPA 的主程式仍受 FairPlay 加密。請先用 FairDecrypt 解密後再補丁。")
        progress.advance(1)

        progress.stage("patch", 1)
        meta = patch_binary(binary, enable_printf_logs=False)
        new_plist = None
        removed = None
        if plist_info is not None:
            new_plist, removed = strip_supported_devices(archive.read(plist_info.filename))
        progress.advance(1)

        total = 0
        for info in entries:
            if info.filename == binary_info.filename:
                total += len(binary)
            elif new_plist is not None and info.filename == plist_info.filename:
                total += len(new_plist)
            else:
                total += info.file_size
        progress.stage("pack", total)
        try:
            with zipfile.ZipFile(partial, "w") as writer:
                for info in entries:
                    if info.filename == binary_info.filename:
                        payload = binary
                    elif new_plist is not None and info.filename == plist_info.filename:
                        payload = new_plist
                    else:
                        payload = archive.read(info)
                    writer.writestr(info, payload)
                    progress.advance(len(payload))
        except BaseException:
            if os.path.exists(partial):
                os.remove(partial)
            raise
        os.replace(partial, output)

    return {
        "ok": True,
        "appName": plist.get("CFBundleDisplayName") or plist.get("CFBundleName") or app_name,
        "bundleId": bundle_id,
        "handler": "mutube",
        "summary": "MuTube",
        "wired": [entry["name"] for entry in meta],
        "removed": ["UISupportedDevices"] if removed is not None else [],
        "bytes": os.path.getsize(output),
    }
