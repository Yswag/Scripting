export const STREAM_WORK = String.raw`
ZIP_LOCAL = 0x04034b50
ZIP_UTF8 = 0x800
ZIP_MODE_EXTRA = 0x5a53
ZIP_END = b"PK\x01\x02"
PACKAGE_FRAME = 65536 - 4
PACKAGE_BATCH = 16 * PACKAGE_FRAME
PACKAGE_BATCHES = 8
H2_HEADER = 9
H2_DATA = 0
H2_RESET = 3
H2_SETTINGS = 4
H2_PING = 6
H2_GOAWAY = 7
H2_WINDOW = 8
H2_FLAG = 1
H2_INITIAL_WINDOW = 4
H2_PAYLOAD = 16384 - H2_HEADER
XPC_MAGIC = 0x29b00b92
XPC_HEADER = 24

def h2_frame(kind, flags, stream, data=b""):
    return struct.pack(">IBI", len(data) << 8 | kind, flags, stream) + data

class PackageBody:
    def __init__(self, records, size, wake):
        self.records = records
        self.left = size
        self.wake = wake
        self.changed = threading.Condition()
        self.batches = collections.deque()
        self.problem = None
        self.finished = False
        self.closed = False
        self.handle = None
        self.path = None
        threading.Thread(target=self.produce, daemon=True).start()

    def source(self, path, offset):
        if self.path != path:
            self.release()
            self.handle = open(path, "rb")
            self.path = path
        self.handle.seek(offset)
        return self.handle

    def release(self):
        if self.handle is not None:
            self.handle.close()
        self.handle = None
        self.path = None

    def blocks(self, path, offset, length):
        handle = self.source(path, offset)
        while length:
            block = handle.read(min(PACKAGE_BATCH, length))
            if not block:
                raise ValueError("%s ended %d bytes early" % (path, length))
            length -= len(block)
            yield block

    def contents(self):
        for record in self.records:
            data = base64.b64decode(record["data"]) if "data" in record else None
            crc = record.get("crc")
            if crc is None:
                crc = 0
                for block in [data] if data is not None else self.blocks(record["path"], record["offset"], record["packed"]):
                    crc = zlib.crc32(block, crc)
            name = record["name"].encode()
            yield struct.pack("<IHHHHHIIIHH", ZIP_LOCAL, 20, ZIP_UTF8, record["method"], record["time"], record["date"],
                crc, record["packed"], record["size"], len(name), 6) + name + struct.pack("<HHH", ZIP_MODE_EXTRA, 2, record["mode"])
            if data is not None:
                yield data
            else:
                yield from self.blocks(record["path"], record["offset"], record["packed"])
        yield ZIP_END

    def frame(self, held, length):
        view = memoryview(held)
        parts = []
        for at in range(0, length, PACKAGE_FRAME):
            piece = view[at:min(at + PACKAGE_FRAME, length)]
            parts.append(struct.pack("<I", len(piece)))
            parts.append(piece)
        return b"".join(parts)

    def put(self, batch):
        self.left -= len(batch)
        if self.left < 0:
            raise ValueError("the package is larger than the size it was announced as")
        with self.changed:
            self.changed.wait_for(lambda: self.closed or len(self.batches) < PACKAGE_BATCHES)
            self.batches.append(batch)
        self.wake()
        return not self.closed

    def produce(self):
        try:
            held = bytearray()
            for block in self.contents():
                held += block
                if len(held) >= PACKAGE_BATCH:
                    whole = len(held) - len(held) % PACKAGE_FRAME
                    if not self.put(self.frame(held, whole)):
                        return
                    held = held[whole:]
            if not self.put(self.frame(held, len(held))):
                return
            if self.left:
                raise ValueError("the package is %d bytes shorter than it was announced as" % self.left)
        except Exception as problem:
            self.problem = problem
        finally:
            self.release()
            self.finished = True
            self.wake()

    def take(self):
        with self.changed:
            if self.batches:
                self.changed.notify_all()
                return self.batches.popleft()
        if self.problem is not None:
            raise self.problem
        return None

    def close(self):
        with self.changed:
            self.closed = True
            self.batches.clear()
            self.changed.notify_all()

class StreamWork(Outbox):
    def __init__(self, session, field, wake):
        super().__init__(session)
        self.stream = field["id"]
        self.connection_room = field["connectionWindow"]
        self.stream_room = field["streamWindow"]
        self.initial_window = field["initialWindow"]
        self.stop_on = [bytes.fromhex(pattern) for pattern in field["stopOn"]]
        self.wake = wake
        self.received = bytearray()
        self.messages = {}
        self.body = None
        self.message_id = None
        self.batch = None
        self.offset = 0
        self.size = 0
        self.sent = 0
        self.ended = False
        self.stopped = False
        self.paused = False
        self.rx += base64.b64decode(field["received"])
        self.parse()

    def accept(self, message):
        field = message["fields"]
        if field["kind"] == "pause":
            self.paused = field["paused"]
            self.touched = time.monotonic()
            self.replies.append((message["id"], {"ok": True}))
        elif field["kind"] == "package" and self.body is None:
            self.message_id = message["id"]
            self.size = field["size"]
            self.touched = time.monotonic()
            self.body = PackageBody(field["records"], self.size, self.wake)
        else:
            raise ValueError("a stream carries one package")

    def emit(self):
        if self.body is None or self.paused or self.stopped or self.ended:
            return
        while self.sent < self.size and self.pending_bytes < LEND_FLIGHT // 2:
            if self.batch is None:
                self.batch = self.body.take()
                self.offset = 0
                if self.batch is None:
                    return
            room = min(self.connection_room, self.stream_room, len(self.batch) - self.offset)
            if room <= 0:
                return
            view = memoryview(self.batch)[self.offset:self.offset + room]
            parts = []
            for at in range(0, room, H2_PAYLOAD):
                piece = view[at:at + H2_PAYLOAD]
                parts.append(struct.pack(">IBI", len(piece) << 8 | H2_DATA, 0, self.stream))
                parts.append(piece)
            self.queue(b"".join(parts))
            self.connection_room -= room
            self.stream_room -= room
            self.sent += room
            self.offset += room
            if self.offset == len(self.batch):
                self.batch = None
        if self.sent == self.size:
            if self.body.finished and self.body.problem is not None:
                raise self.body.problem
            if self.body.finished:
                self.ended = True
                self.queue(h2_frame(H2_DATA, H2_FLAG, self.stream))

    def parse(self):
        at = 0
        while len(self.rx) - at >= H2_HEADER:
            end = at + H2_HEADER + (self.rx[at] << 16 | self.rx[at + 1] << 8 | self.rx[at + 2])
            if len(self.rx) < end:
                break
            kind, flags, stream = struct.unpack_from(">BBI", self.rx, at + 3)
            self.frame(kind, flags, stream & 0x7fffffff, bytes(self.rx[at + H2_HEADER:end]))
            if kind in (H2_DATA, H2_RESET, H2_GOAWAY):
                self.received += self.rx[at:end]
            at = end
        if at:
            del self.rx[:at]

    def frame(self, kind, flags, stream, data):
        if kind == H2_SETTINGS and not flags & H2_FLAG:
            for at in range(0, len(data), 6):
                key, value = struct.unpack_from(">HI", data, at)
                if key == H2_INITIAL_WINDOW:
                    self.stream_room += value - self.initial_window
                    self.initial_window = value
            self.queue(h2_frame(H2_SETTINGS, H2_FLAG, 0))
        elif kind == H2_WINDOW:
            room = struct.unpack(">I", data)[0] & 0x7fffffff
            if stream == 0:
                self.connection_room += room
            elif stream == self.stream:
                self.stream_room += room
        elif kind == H2_PING and not flags & H2_FLAG:
            self.queue(h2_frame(H2_PING, H2_FLAG, 0, data))
        elif kind == H2_DATA and data:
            credit = struct.pack(">I", len(data))
            self.queue(h2_frame(H2_WINDOW, 0, 0, credit) + h2_frame(H2_WINDOW, 0, stream, credit))
            self.message(stream, data)
        elif not self.ended and (kind == H2_GOAWAY or kind == H2_RESET and stream == self.stream):
            self.stop()

    def message(self, stream, data):
        held = self.messages.setdefault(stream, bytearray())
        held += data
        while len(held) >= XPC_HEADER:
            magic, _, length = struct.unpack_from("<IIQ", held, 0)
            if magic != XPC_MAGIC:
                raise ValueError("the device sent something that is not XPC")
            end = XPC_HEADER + length
            if len(held) < end:
                return
            if any(held.find(pattern, XPC_HEADER, end) >= 0 for pattern in self.stop_on):
                self.stop()
            del held[:end]

    def stop(self):
        if self.ended:
            return
        self.stopped = True
        self.batch = None
        self.pending.clear()
        self.pending_bytes = 0
        if self.body is not None:
            self.body.close()

    def progress(self):
        return self.sent

    def flushed(self):
        return self.stopped or self.pending_bytes == 0 and self.drained()

    def settle(self):
        if self.error is not None:
            return
        if self.message_id is not None:
            if self.stopped or self.ended and self.flushed():
                self.replies.append((self.message_id, {"ok": True, "bytes": self.sent, "stopped": self.stopped}))
                self.message_id = None
            elif not self.paused and time.monotonic() - self.touched > LEND_STALL:
                self.error = "the device stopped answering for %d s" % LEND_STALL
                return
        if self.ending is not None and self.message_id is None and self.flushed():
            self.done = True

    def fail_all(self, reason):
        if self.body is not None:
            self.body.close()
        if self.message_id is not None:
            self.replies.append((self.message_id, dict({"ok": False, "error": reason, "code": None}, **self.leftover())))
            self.message_id = None

    def leftover(self):
        return {
            "received": base64.b64encode(self.received + self.rx).decode(),
            "streamEnded": self.ended, "connectionWindow": self.connection_room, "initialWindow": self.initial_window,
        }

class LentStream(LentTcp, StreamWork):
    def __init__(self, message, wake):
        field = message["fields"]
        StreamWork.__init__(self, field["session"], field["stream"], wake)
        self.adopt(field["connection"])

    def receive(self, packet):
        if self.stopped:
            return
        super().receive(packet)
        if packet[IPV6_HEADER + 13] & 0x01 and not self.ended and not self.stopped and self.error is None:
            self.error = "the device closed the connection"

    def leftover(self):
        return dict(super().leftover(), **LentTcp.state(self))

    def state(self):
        return self.leftover()
`
