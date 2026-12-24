const TEMPLATE = String.raw`
import base64, collections, contextlib, ctypes, errno, hashlib, hmac, io, itertools, json, os, plistlib, select, socket, ssl, struct, sys, tempfile, threading, time, traceback, zlib

CONTROL_PORT = __CONTROL_PORT__
THREAD_STACK = 1 << 20
threading.stack_size(THREAD_STACK)
stop = threading.Event()
send_lock = threading.Lock()
threads = []
reflector_state = {"peer": None}
REFLECTORS = sys.__dict__.setdefault("sideinstaller_reflectors", {})

def reply(conn, payload):
    line = (json.dumps(payload) + "\n").encode()
    with send_lock:
        try:
            conn.sendall(line)
        except OSError:
            stop.set()

crypto = ctypes.PyDLL(None)
crypto.EVP_chacha20_poly1305.restype = ctypes.c_void_p
crypto.EVP_CIPHER_CTX_new.restype = ctypes.c_void_p
crypto.EVP_CIPHER_CTX_free.argtypes = [ctypes.c_void_p]
crypto.EVP_CipherInit_ex.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_char_p, ctypes.c_char_p, ctypes.c_int]
crypto.EVP_CipherUpdate.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.POINTER(ctypes.c_int), ctypes.c_void_p, ctypes.c_int]
crypto.EVP_CipherFinal_ex.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.POINTER(ctypes.c_int)]
crypto.EVP_CIPHER_CTX_ctrl.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_void_p]
crypto.EVP_PKEY_new_raw_private_key.restype = ctypes.c_void_p
crypto.EVP_PKEY_new_raw_private_key.argtypes = [ctypes.c_int, ctypes.c_void_p, ctypes.c_char_p, ctypes.c_size_t]
crypto.EVP_PKEY_new_raw_public_key.restype = ctypes.c_void_p
crypto.EVP_PKEY_new_raw_public_key.argtypes = [ctypes.c_int, ctypes.c_void_p, ctypes.c_char_p, ctypes.c_size_t]
crypto.EVP_PKEY_get_raw_public_key.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.POINTER(ctypes.c_size_t)]
crypto.EVP_PKEY_CTX_new.restype = ctypes.c_void_p
crypto.EVP_PKEY_CTX_new.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
crypto.EVP_PKEY_derive_init.argtypes = [ctypes.c_void_p]
crypto.EVP_PKEY_derive_set_peer.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
crypto.EVP_PKEY_derive.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.POINTER(ctypes.c_size_t)]
crypto.EVP_PKEY_free.argtypes = [ctypes.c_void_p]
crypto.EVP_PKEY_CTX_free.argtypes = [ctypes.c_void_p]

libc = ctypes.CDLL(None, use_errno=True)
libc.recvmsg_x.argtypes = [ctypes.c_int, ctypes.c_void_p, ctypes.c_uint, ctypes.c_int]
libc.recvmsg_x.restype = ctypes.c_ssize_t
libc.sendmsg_x.argtypes = [ctypes.c_int, ctypes.c_void_p, ctypes.c_uint, ctypes.c_int]
libc.sendmsg_x.restype = ctypes.c_ssize_t

class IoVec(ctypes.Structure):
    _fields_ = [("base", ctypes.c_void_p), ("length", ctypes.c_size_t)]

class MessageX(ctypes.Structure):
    _fields_ = [("name", ctypes.c_void_p), ("name_length", ctypes.c_uint32), ("iov", ctypes.POINTER(IoVec)), ("iov_count", ctypes.c_int),
                ("control", ctypes.c_void_p), ("control_length", ctypes.c_uint32), ("flags", ctypes.c_int), ("data_length", ctypes.c_size_t)]

BATCH = 64
MESSAGE_SIZE = ctypes.sizeof(MessageX)
SOCKADDR_SIZE = 16
RECEIVE_TIMEOUT = struct.pack("qi4x", 0, 300000)
RETRYABLE = (errno.EAGAIN, errno.EINTR)

class Batch:
    def __init__(self, size):
        self.inputs = [ctypes.create_string_buffer(65536) for _ in range(size)]
        self.in_views = [memoryview(buffer).cast("B") for buffer in self.inputs]
        self.in_bases = [ctypes.addressof(buffer) for buffer in self.inputs]
        self.outputs = [ctypes.create_string_buffer(65600) for _ in range(size)]
        self.out_views = [memoryview(buffer).cast("B") for buffer in self.outputs]
        self.out_bases = [ctypes.addressof(buffer) for buffer in self.outputs]
        self.names = ctypes.create_string_buffer(SOCKADDR_SIZE * size)
        self.name_addresses = [ctypes.addressof(self.names) + SOCKADDR_SIZE * i for i in range(size)]
        self.received_iov = (IoVec * size)()
        self.outgoing_iov = (IoVec * size)()
        self.received = (MessageX * size)()
        self.outgoing = (MessageX * size)()
        for i in range(size):
            self.received_iov[i].base = self.in_bases[i]
            self.received_iov[i].length = 65536
            self.received[i].iov = ctypes.pointer(self.received_iov[i])
            self.received[i].iov_count = 1
            self.received[i].name = self.name_addresses[i]
            self.received[i].name_length = SOCKADDR_SIZE
            self.outgoing_iov[i].base = self.out_bases[i]
            self.outgoing[i].iov = ctypes.pointer(self.outgoing_iov[i])
            self.outgoing[i].iov_count = 1
            self.outgoing[i].name_length = SOCKADDR_SIZE
        self.received_address = ctypes.addressof(self.received)
        self.outgoing_address = ctypes.addressof(self.outgoing)

    def endpoint(self, index):
        raw = ctypes.string_at(self.name_addresses[index], 8)
        return socket.inet_ntoa(raw[4:8]), struct.unpack(">H", raw[2:4])[0]

NID_X25519 = 1034
GET_TAG = 0x10
SET_TAG = 0x11
CHACHA_POLY = crypto.EVP_chacha20_poly1305()

class Aead:
    def __init__(self):
        self.ctx = ctypes.c_void_p(crypto.EVP_CIPHER_CTX_new())
        self.out = ctypes.create_string_buffer(70000)
        self.tag = ctypes.create_string_buffer(16)
        self.size = ctypes.c_int(0)

    def seal(self, key, nonce, plain, aad=b""):
        ctx = self.ctx
        crypto.EVP_CipherInit_ex(ctx, CHACHA_POLY, None, key, nonce, 1)
        if aad:
            crypto.EVP_CipherUpdate(ctx, None, ctypes.byref(self.size), aad, len(aad))
        crypto.EVP_CipherUpdate(ctx, self.out, ctypes.byref(self.size), plain, len(plain))
        written = self.size.value
        crypto.EVP_CipherFinal_ex(ctx, self.out, ctypes.byref(self.size))
        crypto.EVP_CIPHER_CTX_ctrl(ctx, GET_TAG, 16, self.tag)
        return ctypes.string_at(self.out, written) + self.tag.raw

    def open(self, key, nonce, sealed, aad=b""):
        ctx = self.ctx
        body = sealed[:-16]
        crypto.EVP_CipherInit_ex(ctx, CHACHA_POLY, None, key, nonce, 0)
        if aad:
            crypto.EVP_CipherUpdate(ctx, None, ctypes.byref(self.size), aad, len(aad))
        crypto.EVP_CipherUpdate(ctx, self.out, ctypes.byref(self.size), body, len(body))
        written = self.size.value
        crypto.EVP_CIPHER_CTX_ctrl(ctx, SET_TAG, 16, ctypes.c_char_p(sealed[-16:]))
        if crypto.EVP_CipherFinal_ex(ctx, self.out, ctypes.byref(self.size)) != 1:
            return None
        return ctypes.string_at(self.out, written)

def x25519_public(private):
    key = crypto.EVP_PKEY_new_raw_private_key(NID_X25519, None, private, 32)
    out = ctypes.create_string_buffer(32)
    size = ctypes.c_size_t(32)
    crypto.EVP_PKEY_get_raw_public_key(key, out, ctypes.byref(size))
    crypto.EVP_PKEY_free(key)
    return out.raw

def x25519(private, public):
    mine = crypto.EVP_PKEY_new_raw_private_key(NID_X25519, None, private, 32)
    peer = crypto.EVP_PKEY_new_raw_public_key(NID_X25519, None, public, 32)
    ctx = crypto.EVP_PKEY_CTX_new(mine, None)
    crypto.EVP_PKEY_derive_init(ctx)
    crypto.EVP_PKEY_derive_set_peer(ctx, peer)
    out = ctypes.create_string_buffer(32)
    size = ctypes.c_size_t(32)
    ok = crypto.EVP_PKEY_derive(ctx, out, ctypes.byref(size))
    crypto.EVP_PKEY_CTX_free(ctx)
    crypto.EVP_PKEY_free(peer)
    crypto.EVP_PKEY_free(mine)
    return out.raw if ok == 1 else None

IDENTIFIER = b"WireGuard v1 zx2c4 Jason@zx2c4.com"
LABEL_MAC1 = b"mac1----"
INITIAL_CHAIN_KEY = hashlib.blake2s(b"Noise_IKpsk2_25519_ChaChaPoly_BLAKE2s").digest()

def b2s(part):
    return hashlib.blake2s(part).digest()

def b2s2(first, second):
    return hashlib.blake2s(first + second).digest()

def mac_b2s(key, data):
    return hmac.new(key, data, hashlib.blake2s).digest()

def mac_b2s2(key, first, second):
    return hmac.new(key, first + second, hashlib.blake2s).digest()

def mac16(key, data):
    return hashlib.blake2s(data, key=key, digest_size=16).digest()

KEPT_SESSIONS = 3
INITIATION_INTERVAL = 2.0
TAI64_BASE = 0x400000000000000A
ZERO4 = b"\0\0\0\0"
UNPACK_INDEX = struct.Struct("<I").unpack_from
UNPACK_COUNTER = struct.Struct("<Q").unpack_from
PACK_COUNTER = struct.Struct("<Q").pack
PACK_DATA_HEADER = struct.Struct("<IIQ").pack_into

def zero_nonce(counter):
    return ZERO4 + PACK_COUNTER(counter)

class Session:
    def __init__(self, local_index, peer_index, sending, receiving):
        self.local_index = local_index
        self.peer_index = peer_index
        self.sending = sending
        self.receiving = receiving
        self.send_counter = 0
        self.recv_counter = 0
        self.rx = ctypes.c_void_p(crypto.EVP_CIPHER_CTX_new())
        self.tx = ctypes.c_void_p(crypto.EVP_CIPHER_CTX_new())
        crypto.EVP_CipherInit_ex(self.rx, CHACHA_POLY, None, receiving, None, 0)
        crypto.EVP_CipherInit_ex(self.tx, CHACHA_POLY, None, sending, None, 1)

    def __del__(self):
        crypto.EVP_CIPHER_CTX_free(self.rx)
        crypto.EVP_CIPHER_CTX_free(self.tx)

class Peer:
    def __init__(self, static_private, peer_public):
        self.static_private = static_private
        self.static_public = x25519_public(static_private)
        self.peer_public = peer_public
        self.static_shared = x25519(static_private, peer_public)
        self.mac1_key = b2s2(LABEL_MAC1, self.static_public)
        self.reply_mac1_key = b2s2(LABEL_MAC1, peer_public)
        self.last_timestamp = b"\0" * 12
        self.next_index = 1
        self.sessions = {}
        self.aead = Aead()
        self.plain = ctypes.create_string_buffer(65600)
        self.plain_view = memoryview(self.plain).cast("B")
        self.plain_base = ctypes.addressof(self.plain)
        self.size = ctypes.c_int(0)
        self.size_ref = ctypes.pointer(self.size)
        self.pending = None
        self.last_initiation = 0.0
        self.lost_index = False
        self.handshakes = 0
        self.received = 0
        self.sent = 0
        self.problem = None

    def refuse(self, reason):
        self.problem = reason
        return None

    def add_session(self, local_index, peer_index, sending, receiving):
        session = Session(local_index, peer_index, sending, receiving)
        self.sessions[local_index] = session
        while len(self.sessions) > KEPT_SESSIONS:
            del self.sessions[min(self.sessions)]
        self.handshakes += 1
        return session

    def initiate(self):
        now = time.time()
        if now - self.last_initiation < INITIATION_INTERVAL:
            return None
        self.last_initiation = now
        ephemeral_private = os.urandom(32)
        ephemeral_public = x25519_public(ephemeral_private)
        local_index = self.next_index
        self.next_index += 1
        chaining = mac_b2s(mac_b2s(INITIAL_CHAIN_KEY, ephemeral_public), b"\x01")
        hashed = b2s2(b2s2(b2s2(INITIAL_CHAIN_KEY, IDENTIFIER), self.peer_public), ephemeral_public)
        temp = mac_b2s(chaining, x25519(ephemeral_private, self.peer_public))
        chaining = mac_b2s(temp, b"\x01")
        sealed_static = self.aead.seal(mac_b2s2(temp, chaining, b"\x02"), zero_nonce(0), self.static_public, hashed)
        hashed = b2s2(hashed, sealed_static)
        temp = mac_b2s(chaining, self.static_shared)
        chaining = mac_b2s(temp, b"\x01")
        seconds = int(now)
        stamp = struct.pack(">QI", TAI64_BASE + seconds, int((now - seconds) * 1e9))
        sealed_stamp = self.aead.seal(mac_b2s2(temp, chaining, b"\x02"), zero_nonce(0), stamp, hashed)
        hashed = b2s2(hashed, sealed_stamp)
        self.pending = (local_index, ephemeral_private, chaining, hashed)
        body = struct.pack("<II", 1, local_index) + ephemeral_public + sealed_static + sealed_stamp
        return body + mac16(self.reply_mac1_key, body) + bytes(16)

    def complete(self, packet):
        pending = self.pending
        if pending is None or len(packet) != 92:
            return None
        if mac16(self.mac1_key, packet[:60]) != packet[60:76]:
            return self.refuse("a handshake response whose mac1 did not verify")
        local_index, ephemeral_private, chaining, hashed = pending
        if UNPACK_INDEX(packet, 8)[0] != local_index:
            return None
        peer_index = UNPACK_INDEX(packet, 4)[0]
        their_ephemeral = packet[12:44]
        hashed = b2s2(hashed, their_ephemeral)
        temp = mac_b2s(chaining, their_ephemeral)
        chaining = mac_b2s(temp, b"\x01")
        temp = mac_b2s(chaining, x25519(ephemeral_private, their_ephemeral))
        chaining = mac_b2s(temp, b"\x01")
        temp = mac_b2s(chaining, x25519(self.static_private, their_ephemeral))
        chaining = mac_b2s(temp, b"\x01")
        temp = mac_b2s(chaining, bytes(32))
        chaining = mac_b2s(temp, b"\x01")
        temp2 = mac_b2s2(temp, chaining, b"\x02")
        key = mac_b2s2(temp, temp2, b"\x03")
        if self.aead.open(key, zero_nonce(0), packet[44:60], b2s2(hashed, temp2)) != b"":
            return self.refuse("a handshake response that did not confirm")
        self.pending = None
        temp1 = mac_b2s(chaining, b"")
        sending = mac_b2s(temp1, b"\x01")
        receiving = mac_b2s2(temp1, sending, b"\x02")
        session = self.add_session(local_index, peer_index, sending, receiving)
        session.send_counter = 1
        return struct.pack("<IIQ", 4, peer_index, 0) + self.aead.seal(sending, zero_nonce(0), b"")

    def respond(self, packet):
        if len(packet) != 148:
            return self.refuse("a handshake initiation of %d bytes" % len(packet))
        if mac16(self.mac1_key, packet[:116]) != packet[116:132]:
            return self.refuse("mac1 did not verify")
        peer_index = struct.unpack_from("<I", packet, 4)[0]
        peer_ephemeral = packet[8:40]
        chaining = mac_b2s(INITIAL_CHAIN_KEY, peer_ephemeral)
        chaining = mac_b2s(chaining, b"\x01")
        hashed = b2s2(b2s2(INITIAL_CHAIN_KEY, IDENTIFIER), self.static_public)
        hashed = b2s2(hashed, peer_ephemeral)
        shared = x25519(self.static_private, peer_ephemeral)
        temp = mac_b2s(chaining, shared)
        chaining = mac_b2s(temp, b"\x01")
        key = mac_b2s2(temp, chaining, b"\x02")
        encrypted_static = packet[40:88]
        static_plain = self.aead.open(key, zero_nonce(0), encrypted_static, hashed)
        if static_plain is None or static_plain != self.peer_public:
            return self.refuse("the initiator's static key did not decrypt to the peer key")
        hashed = b2s2(hashed, encrypted_static)
        temp = mac_b2s(chaining, self.static_shared)
        chaining = mac_b2s(temp, b"\x01")
        key = mac_b2s2(temp, chaining, b"\x02")
        encrypted_timestamp = packet[88:116]
        stamp = self.aead.open(key, zero_nonce(0), encrypted_timestamp, hashed)
        if stamp is None or len(stamp) != 12 or stamp <= self.last_timestamp:
            return self.refuse("the timestamp was refused")
        self.last_timestamp = stamp
        hashed = b2s2(hashed, encrypted_timestamp)

        ephemeral_private = os.urandom(32)
        ephemeral_public = x25519_public(ephemeral_private)
        local_index = self.next_index
        self.next_index += 1
        hashed2 = b2s2(hashed, ephemeral_public)
        temp = mac_b2s(chaining, ephemeral_public)
        chaining = mac_b2s(temp, b"\x01")
        temp = mac_b2s(chaining, x25519(ephemeral_private, peer_ephemeral))
        chaining = mac_b2s(temp, b"\x01")
        temp = mac_b2s(chaining, x25519(ephemeral_private, self.peer_public))
        chaining = mac_b2s(temp, b"\x01")
        temp = mac_b2s(chaining, bytes(32))
        chaining = mac_b2s(temp, b"\x01")
        temp2 = mac_b2s2(temp, chaining, b"\x02")
        key = mac_b2s2(temp, temp2, b"\x03")
        hashed3 = b2s2(hashed2, temp2)
        encrypted_nothing = self.aead.seal(key, zero_nonce(0), b"", hashed3)

        body = struct.pack("<III", 2, local_index, peer_index) + ephemeral_public + encrypted_nothing
        mac1 = mac16(self.reply_mac1_key, body)
        response = body + mac1 + bytes(16)

        temp1 = mac_b2s(chaining, b"")
        receiving = mac_b2s(temp1, b"\x01")
        sending = mac_b2s2(temp1, receiving, b"\x02")
        self.add_session(local_index, peer_index, sending, receiving)
        return response

    def reflect(self, view, length, base, out_view, out_base):
        if length < 32:
            return 0
        session = self.sessions.get(UNPACK_INDEX(view, 4)[0])
        if session is None:
            self.lost_index = True
            return 0
        counter = UNPACK_COUNTER(view, 8)[0]
        if counter < session.recv_counter:
            return 0
        body = length - 32
        rx = session.rx
        crypto.EVP_CipherInit_ex(rx, None, None, None, ZERO4 + view[8:16].tobytes(), 0)
        crypto.EVP_CipherUpdate(rx, self.plain_base, self.size_ref, base + 16, body)
        crypto.EVP_CIPHER_CTX_ctrl(rx, SET_TAG, 16, base + 16 + body)
        if crypto.EVP_CipherFinal_ex(rx, self.plain_base, self.size_ref) != 1 or body < 20:
            return 0
        plain = self.plain_view
        version = plain[0] >> 4
        if version == 4:
            source = plain[12:16].tobytes()
            plain[12:16] = plain[16:20]
            plain[16:20] = source
        elif version != 6:
            return 0
        session.recv_counter = counter + 1
        send = session.send_counter
        session.send_counter = send + 1
        PACK_DATA_HEADER(out_view, 0, 4, session.peer_index, send)
        tx = session.tx
        crypto.EVP_CipherInit_ex(tx, None, None, None, ZERO4 + PACK_COUNTER(send), 1)
        crypto.EVP_CipherUpdate(tx, out_base + 16, self.size_ref, self.plain_base, body)
        crypto.EVP_CipherFinal_ex(tx, out_base + 16 + body, self.size_ref)
        crypto.EVP_CIPHER_CTX_ctrl(tx, GET_TAG, 16, out_base + 16 + body)
        self.received += 1
        self.sent += 1
        return body + 32

def retire(entry):
    entry["retired"].set()
    thread = entry.get("thread")
    if thread is not None and thread is not threading.current_thread():
        thread.join(1)
        if not thread.is_alive():
            return
    try:
        entry["socket"].close()
    except OSError:
        pass

def serve_reflector(conn, message, announce, halt, ports):
    field = message["fields"]
    private = bytes.fromhex(field["privateKey"])
    peer_public = bytes.fromhex(field["peerPublicKey"])
    earlier = REFLECTORS.get(field["port"]) if field["port"] else None
    reusable = earlier is not None and "thread" in earlier and earlier["thread"].is_alive()
    if reusable and earlier["peer"].static_private == private and earlier["peer"].peer_public == peer_public:
        reflector_state["peer"] = earlier["peer"]
        announce(field["port"], earlier["peer"].static_public.hex())
        return
    if earlier is not None:
        REFLECTORS.pop(field["port"], None)
        retire(earlier)
    server = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        server.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 4 << 20)
        server.setsockopt(socket.SOL_SOCKET, socket.SO_SNDBUF, 4 << 20)
        server.setsockopt(socket.SOL_SOCKET, socket.SO_RCVTIMEO, RECEIVE_TIMEOUT)
        server.bind(("127.0.0.1", field["port"]))
    except OSError as error:
        server.close()
        reply(conn, {"id": message["id"], "ok": False, "error": "bind failed: %s" % error})
        return
    peer = Peer(private, peer_public)
    reflector_state["peer"] = peer
    ports.append(server.getsockname()[1])
    retired = threading.Event()
    outlives_host = field["port"] != 0
    REFLECTORS[server.getsockname()[1]] = {"retired": retired, "socket": server, "peer": peer, "thread": threading.current_thread()}
    announce(server.getsockname()[1], peer.static_public.hex())
    batch = Batch(BATCH)
    fd = server.fileno()
    received = batch.received
    outgoing = batch.outgoing
    outgoing_iov = batch.outgoing_iov
    in_views = batch.in_views
    in_bases = batch.in_bases
    out_views = batch.out_views
    out_bases = batch.out_bases
    name_addresses = batch.name_addresses
    received_address = batch.received_address
    outgoing_address = batch.outgoing_address
    receive = libc.recvmsg_x
    send = libc.sendmsg_x
    reflect = peer.reflect
    filled = 0
    while not retired.is_set() and (outlives_host or not halt.is_set()):
        for i in range(filled):
            received[i].name_length = SOCKADDR_SIZE
        count = receive(fd, received_address, BATCH, 0)
        if count <= 0:
            filled = 0
            if count < 0 and ctypes.get_errno() not in RETRYABLE:
                break
            continue
        filled = count
        ready = 0
        for i in range(count):
            length = received[i].data_length
            if length == 0:
                continue
            view = in_views[i]
            kind = view[0]
            if kind == 4:
                written = reflect(view, length, in_bases[i], out_views[ready], out_bases[ready])
                if written:
                    outgoing_iov[ready].length = written
                    outgoing[ready].name = name_addresses[i]
                    ready += 1
                    continue
                if not peer.lost_index:
                    continue
                peer.lost_index = False
                answer = peer.initiate()
            elif kind == 1 and length == 148:
                answer = peer.respond(view[:148].tobytes())
            elif kind == 2 and length == 92:
                answer = peer.complete(view[:92].tobytes())
            else:
                continue
            if answer is not None:
                try:
                    server.sendto(answer, batch.endpoint(i))
                except OSError:
                    pass
        sent = 0
        while sent < ready:
            result = send(fd, outgoing_address + sent * MESSAGE_SIZE, ready - sent, 0)
            if result <= 0:
                break
            sent += result
    for key, entry in list(REFLECTORS.items()):
        if entry["socket"] is server:
            del REFLECTORS[key]
    server.close()

def run_script(conn, message):
    buffer = io.StringIO()
    code = 0
    namespace = {"__name__": "__main__", "__host__": globals()}
    try:
        with contextlib.redirect_stdout(buffer):
            exec(compile(message["script"], "<run>", "exec"), namespace)
    except SystemExit as exit:
        if exit.code is not None and int(exit.code) not in (0, None):
            code = int(exit.code)
    except BaseException:
        print(traceback.format_exc(), file=buffer)
        code = 1
    reply(conn, {"id": message["id"], "ok": True, "exitCode": code, "output": buffer.getvalue()})

RELAY_CHUNK = 262144
TLS1_2_VERSION = 0x0303
SSL_CTRL_SET_MIN_PROTO_VERSION = 123
SSL_CTRL_SET_MAX_PROTO_VERSION = 124
SSL_CTRL_SET_MAX_SEND_FRAGMENT = 52
SSL_ERROR_WANT_READ = 2
SSL_ERROR_WANT_WRITE = 3
PskCallback = ctypes.CFUNCTYPE(ctypes.c_uint, ctypes.c_void_p, ctypes.c_char_p, ctypes.c_void_p, ctypes.c_uint, ctypes.c_void_p, ctypes.c_uint)

def load_libssl():
    try:
        lib = ctypes.CDLL(None)
        lib.OpenSSL_version_num.restype = ctypes.c_ulong
        if lib.OpenSSL_version_num() < 0x10101000:
            return None
        lib.TLS_client_method.restype = ctypes.c_void_p
        lib.SSL_CTX_new.restype = ctypes.c_void_p
        lib.SSL_CTX_new.argtypes = [ctypes.c_void_p]
        lib.SSL_CTX_ctrl.restype = ctypes.c_long
        lib.SSL_CTX_ctrl.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_long, ctypes.c_void_p]
        lib.SSL_CTX_set_cipher_list.argtypes = [ctypes.c_void_p, ctypes.c_char_p]
        lib.SSL_CTX_set_psk_client_callback.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
        lib.SSL_CTX_free.argtypes = [ctypes.c_void_p]
        lib.SSL_new.restype = ctypes.c_void_p
        lib.SSL_new.argtypes = [ctypes.c_void_p]
        lib.SSL_set_fd.argtypes = [ctypes.c_void_p, ctypes.c_int]
        lib.SSL_connect.argtypes = [ctypes.c_void_p]
        lib.SSL_get_error.argtypes = [ctypes.c_void_p, ctypes.c_int]
        lib.SSL_write.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_int]
        lib.SSL_read.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_int]
        lib.SSL_pending.argtypes = [ctypes.c_void_p]
        lib.SSL_free.argtypes = [ctypes.c_void_p]
        return lib
    except (AttributeError, OSError):
        return None

LIBSSL = load_libssl()

class PythonTls:
    name = "python"

    def __init__(self, psk):
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        context.minimum_version = ssl.TLSVersion.TLSv1_2
        context.maximum_version = ssl.TLSVersion.TLSv1_2
        context.check_hostname = False
        context.verify_mode = ssl.CERT_NONE
        context.set_ciphers("PSK")
        context.set_psk_client_callback(lambda hint: (None, psk))
        self.context = context
        self.raw = None
        self.tls = None

    def connect(self, raw):
        self.raw = raw
        self.tls = self.context.wrap_socket(raw)
        self.tls.settimeout(None)
        return self.tls

    def pending(self):
        return self.tls.pending() > 0

    def receive(self, buffer, view):
        return self.tls.recv_into(view)

    def send(self, buffer, view, length):
        self.tls.sendall(view[:length])

    def close(self):
        if self.tls is not None:
            self.tls.close()
        elif self.raw is not None:
            self.raw.close()

class NativeTls:
    name = "libssl"

    def __init__(self, lib, psk):
        def give(session, hint, identity, identity_limit, out, psk_limit):
            if identity_limit < 1 or psk_limit < len(psk):
                return 0
            ctypes.memset(identity, 0, 1)
            ctypes.memmove(out, psk, len(psk))
            return len(psk)
        self.lib = lib
        self.callback = PskCallback(give)
        self.context = lib.SSL_CTX_new(lib.TLS_client_method())
        if not self.context:
            raise OSError("SSL_CTX_new failed")
        self.session = None
        self.raw = None
        lib.SSL_CTX_ctrl(self.context, SSL_CTRL_SET_MIN_PROTO_VERSION, TLS1_2_VERSION, None)
        lib.SSL_CTX_ctrl(self.context, SSL_CTRL_SET_MAX_PROTO_VERSION, TLS1_2_VERSION, None)
        lib.SSL_CTX_set_cipher_list(self.context, b"PSK")
        lib.SSL_CTX_set_psk_client_callback(self.context, ctypes.cast(self.callback, ctypes.c_void_p))

    def connect(self, raw):
        self.raw = raw
        self.session = self.lib.SSL_new(self.context)
        if not self.session or self.lib.SSL_set_fd(self.session, raw.fileno()) != 1:
            raise OSError("SSL_new failed")
        result = self.lib.SSL_connect(self.session)
        if result != 1:
            raise OSError("SSL_connect failed (error %d)" % self.lib.SSL_get_error(self.session, result))
        return raw

    def pending(self):
        return self.lib.SSL_pending(self.session) > 0

    def receive(self, buffer, view):
        result = self.lib.SSL_read(self.session, buffer, len(view))
        if result > 0:
            return result
        if self.lib.SSL_get_error(self.session, result) in (SSL_ERROR_WANT_READ, SSL_ERROR_WANT_WRITE):
            return None
        return 0

    def send(self, buffer, view, length):
        if self.lib.SSL_write(self.session, buffer, length) != length:
            raise EOFError

    def close(self):
        if self.session is not None:
            self.lib.SSL_free(self.session)
            self.session = None
        if self.context:
            self.lib.SSL_CTX_free(self.context)
            self.context = None
        if self.raw is not None:
            self.raw.close()

def load_checksum():
    try:
        function = ctypes.CDLL(None).os_cpu_in_cksum
    except (AttributeError, OSError):
        return None
    function.restype = ctypes.c_uint32
    function.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_uint32]
    return function

CHECKSUM = load_checksum() if sys.byteorder == "little" else None
CDTUNNEL_MAGIC = b"CDTunnel"
CDTUNNEL_HEADER = 10
IPV6_HEADER = 40
TCP_PROTOCOL_WORD = 0x0600

class Uplink:
    def __init__(self, checksum, base):
        self.checksum = checksum
        self.base = base
        self.preamble = True

    def complete(self, view, filled):
        position = 0
        if self.preamble:
            if filled < CDTUNNEL_HEADER:
                return 0
            if view[0:8] == CDTUNNEL_MAGIC:
                position = CDTUNNEL_HEADER + ((view[8] << 8) | view[9])
                if filled < position:
                    return 0
            self.preamble = False
        while filled - position >= IPV6_HEADER:
            if view[position] >> 4 != 6:
                raise ValueError("relay: not an IPv6 packet")
            total = IPV6_HEADER + ((view[position + 4] << 8) | view[position + 5])
            if filled - position < total:
                break
            segment = total - IPV6_HEADER
            if view[position + 6] == 6 and segment >= 20:
                view[position + 56] = 0
                view[position + 57] = 0
                start = self.base + position
                partial = self.checksum(start + 8, 32, ((segment & 0xff) << 8) + (segment >> 8) + TCP_PROTOCOL_WORD)
                value = ~self.checksum(start + IPV6_HEADER, segment, partial) & 0xffff
                view[position + 56] = value & 0xff
                view[position + 57] = value >> 8
            position += total
        return position

AFC_MAGIC = b"CFA6LPAA"
AFC_STATUS = 0x01
AFC_WRITE = 0x10
AFC_HEADER = 40
LEND_CHUNK = 4 << 20
LEND_FLIGHT = 4 << 20
LEND_BATCH = 256 * 1024
LEND_STALL = 30.0
TCP_DATA_FLAGS = 0x18
TCP_ACK_FLAG = 0x10
TCP_HEADER = 20
ADVERTISED_WINDOW = 0xfffe
RELAYS = {}
RELAY_FAILURES = {}

class Downlink:
    def __init__(self):
        self.carry = b""
        self.preamble = True

    def split(self, chunk, lent):
        data = self.carry + bytes(chunk) if self.carry else bytes(chunk)
        position = 0
        if self.preamble:
            if len(data) < CDTUNNEL_HEADER:
                self.carry = data
                return [], []
            if data[0:8] == CDTUNNEL_MAGIC:
                position = CDTUNNEL_HEADER + ((data[8] << 8) | data[9])
                if len(data) < position:
                    self.carry = data
                    return [], []
            self.preamble = False
        runs = []
        taken = []
        forward_from = 0
        while len(data) - position >= IPV6_HEADER:
            total = IPV6_HEADER + ((data[position + 4] << 8) | data[position + 5])
            if len(data) - position < total:
                break
            if lent and data[position + 6] == 6 and total >= IPV6_HEADER + TCP_HEADER:
                job = lent.get((data[position + 42] << 8) | data[position + 43])
                if job is not None:
                    if position > forward_from:
                        runs.append(data[forward_from:position])
                    taken.append((job, data[position:position + total]))
                    forward_from = position + total
            position += total
        if position > forward_from:
            runs.append(data[forward_from:position])
        self.carry = data[position:]
        return runs, taken

AFC_OPEN = 0x0d
AFC_OPEN_RESULT = 0x0e
AFC_MAKE_DIR = 0x09
AFC_FILE_INFO = 0x0a
AFC_CLOSE = 0x14
AFC_REMOVE_ALL = 0x22
AFC_WRITE_ONLY = 3
AFC_APPEND = 5

LEND_INFLATE_CHUNK = 1 << 18
LEND_OPEN_AHEAD = 8
LEND_INFLATERS = 3
LEND_INFLATE_FILES = 32
LEND_INFLATE_BLOCKS = 4
LEND_INFLATE_BYTES = 48 << 20

class PartReader:
    def __init__(self, parts):
        self.parts = collections.deque(parts)
        self.handle = None
        self.path = None
        self.left = 0
        self.part = None
        self.inflater = None
        self.packed = b""
        self.produced = 0
        self.crc = 0
        self.buffer = b""
        self.at = 0

    def begin(self):
        self.part = self.parts.popleft()
        path = self.part["path"]
        if self.handle is not None and self.path != path:
            self.handle.close()
            self.handle = None
        if self.handle is None:
            self.handle = open(path, "rb")
            self.path = path
        self.handle.seek(self.part["offset"])
        self.left = self.part["length"]
        self.inflater = zlib.decompressobj(-15) if self.part.get("inflate") is not None else None
        self.packed = b""
        self.produced = 0
        self.crc = 0

    def finish(self):
        expected = self.part.get("inflate")
        tail = b""
        if self.inflater is not None:
            tail = self.inflater.flush()
            if not self.inflater.eof:
                raise ValueError("%s at %d does not end where its deflate stream ends" % (self.part["path"], self.part["offset"]))
        self.produced += len(tail)
        self.crc = zlib.crc32(tail, self.crc)
        if expected is not None and (self.produced != expected["size"] or self.crc != expected["crc"]):
            raise ValueError("%s at %d inflates to %d bytes with crc %08x, not %d with %08x" % (
                self.part["path"], self.part["offset"], self.produced, self.crc, expected["size"], expected["crc"]))
        self.part = None
        self.inflater = None
        return tail

    def read(self, size):
        out = bytearray()
        while len(out) < size:
            if self.at < len(self.buffer):
                take = min(size - len(out), len(self.buffer) - self.at)
                out += self.buffer[self.at:self.at + take]
                self.at += take
                continue
            if self.part is None:
                if not self.parts:
                    break
                self.begin()
            if self.left == 0 and not self.packed:
                self.buffer, self.at = self.finish(), 0
                continue
            if self.inflater is None:
                block = self.handle.read(min(size - len(out), self.left))
                if not block:
                    raise ValueError("%s ended %d bytes early" % (self.part["path"], self.left))
                self.left -= len(block)
                if not out and len(block) == size:
                    return block
                out += block
                continue
            if not self.packed:
                self.packed = self.handle.read(min(LEND_INFLATE_CHUNK, self.left))
                if not self.packed:
                    raise ValueError("%s ended %d bytes early" % (self.part["path"], self.left))
                self.left -= len(self.packed)
            inflated = self.inflater.decompress(self.packed, size - len(out))
            self.packed = self.inflater.unconsumed_tail
            self.produced += len(inflated)
            self.crc = zlib.crc32(inflated, self.crc)
            out += inflated
        return bytes(out)

    def end(self):
        if self.read(1):
            raise ValueError("the parts hold more than the size they were sent as")

    def close(self):
        if self.handle is not None:
            self.handle.close()
            self.handle = None
        self.path = None

class InflatedFile:
    def __init__(self, ahead, parts, size):
        self.ahead = ahead
        self.parts = parts
        self.left = size
        self.held = min(size, LEND_INFLATE_BLOCKS * LEND_CHUNK)
        self.blocks = collections.deque()
        self.problem = None
        self.finished = False
        self.closed = False

    def inflate(self):
        reader = PartReader(self.parts)
        try:
            while self.left > 0 and self.wait_for_room():
                block = reader.read(min(LEND_CHUNK, self.left))
                if not block:
                    return
                self.left -= len(block)
                with self.ahead.changed:
                    if self.closed:
                        return
                    self.blocks.append(block)
                    self.ahead.changed.notify_all()
            if self.left == 0:
                reader.end()
        except Exception as problem:
            self.problem = problem
        finally:
            reader.close()
            with self.ahead.changed:
                self.finished = True
                self.ahead.changed.notify_all()

    def wait_for_room(self):
        with self.ahead.changed:
            self.ahead.changed.wait_for(lambda: self.closed or len(self.blocks) < LEND_INFLATE_BLOCKS)
            return not self.closed

    def read(self, size):
        with self.ahead.changed:
            self.ahead.changed.wait_for(lambda: self.blocks or self.finished)
            if self.blocks:
                block = self.blocks.popleft()
                self.ahead.changed.notify_all()
                return block
        if self.problem is not None:
            raise self.problem
        return b""

    def end(self):
        if self.read(1):
            raise ValueError("the parts hold more than the size they were sent as")

    def close(self):
        with self.ahead.changed:
            if not self.closed:
                self.closed = True
                self.blocks.clear()
                self.ahead.held -= self.held
                self.ahead.changed.notify_all()

class InflateAhead:
    def __init__(self):
        self.changed = threading.Condition()
        self.waiting = collections.deque()
        self.workers = 0
        self.held = 0

    def room(self, size):
        return self.held == 0 or self.held + min(size, LEND_INFLATE_BLOCKS * LEND_CHUNK) <= LEND_INFLATE_BYTES

    def open(self, parts, size):
        file = InflatedFile(self, parts, size)
        with self.changed:
            if self.workers < LEND_INFLATERS:
                try:
                    threading.Thread(target=self.work, daemon=True).start()
                    self.workers += 1
                except RuntimeError:
                    if self.workers == 0:
                        raise
            self.held += file.held
            self.waiting.append(file)
            self.changed.notify_all()
        return file

    def work(self):
        while True:
            with self.changed:
                if not self.changed.wait_for(lambda: self.waiting, 0.5):
                    self.workers -= 1
                    return
                file = self.waiting.popleft()
            if not file.closed:
                file.inflate()

class LentOperation:
    def __init__(self, message):
        field = message["fields"]
        self.message_id = message["id"]
        self.kind = field["kind"]
        self.path = field["path"].encode()
        self.local = field.get("local")
        self.parts = field.get("parts")
        self.inflates = self.parts is not None and any(part.get("inflate") is not None for part in self.parts)
        self.append = field.get("append") is True
        self.size = field.get("size", 0)
        self.remaining = self.size
        self.file = None
        self.handle = None
        self.opening = False
        self.written = 0
        self.error = None
        self.code = None

    def close(self):
        if self.file is not None:
            self.file.close()
            self.file = None

class AfcWork:
    local_port = None
    request_limit = float("inf")

    def __init__(self, session, number):
        self.session = session
        self.number = number
        self.operations = []
        self.awaiting = collections.deque()
        self.pending = collections.deque()
        self.pending_bytes = 0
        self.rx = bytearray()
        self.error = None
        self.ending = None
        self.done = False
        self.replies = []
        self.touched = time.monotonic()
        self.ahead = InflateAhead()

    def open_contents(self, operation):
        if operation.inflates:
            return self.ahead.open(operation.parts, operation.size)
        return PartReader(operation.parts) if operation.parts is not None else open(operation.local, "rb")

    def inflate_ahead(self):
        for operation in self.operations[:LEND_INFLATE_FILES]:
            if not operation.inflates or operation.file is not None or operation.remaining == 0 or operation.error is not None:
                continue
            if not self.ahead.room(operation.size):
                return
            operation.file = self.open_contents(operation)

    def request(self, code, header_payload, body, operation, kind):
        header_length = AFC_HEADER + len(header_payload)
        head = AFC_MAGIC + struct.pack("<QQQQ", header_length + len(body), header_length, self.number, code) + header_payload
        self.number += 1
        self.pending.append([head, 0])
        self.pending_bytes += len(head)
        if body:
            self.pending.append([body, 0])
            self.pending_bytes += len(body)
        if not self.awaiting:
            self.touched = time.monotonic()
        self.awaiting.append((operation, kind, len(body)))

    def open_ahead(self):
        paths = set()
        for operation in self.operations[:LEND_OPEN_AHEAD]:
            if operation.kind != "upload" or operation.path in paths:
                return
            paths.add(operation.path)
            if operation.handle is None and not operation.opening and operation.error is None:
                operation.opening = True
                mode = AFC_APPEND if operation.append else AFC_WRITE_ONLY
                self.request(AFC_OPEN, struct.pack("<Q", mode) + operation.path, b"", operation, "open")

    def emit(self):
        while self.operations and self.pending_bytes < LEND_FLIGHT and len(self.awaiting) < self.request_limit:
            self.open_ahead()
            self.inflate_ahead()
            operation = self.operations[0]
            if operation.kind == "mkdir":
                self.request(AFC_MAKE_DIR, operation.path, b"", operation, "mkdir")
            elif operation.kind == "remove":
                self.request(AFC_REMOVE_ALL, operation.path, b"", operation, "remove")
            elif operation.kind == "exists":
                self.request(AFC_FILE_INFO, operation.path, b"", operation, "exists")
            elif operation.kind == "upload":
                if operation.handle is None:
                    if operation.error is not None:
                        self.operations.pop(0)
                        continue
                    return
                handle = struct.pack("<Q", operation.handle)
                if operation.remaining > 0 and operation.error is None:
                    if operation.file is None:
                        operation.file = self.open_contents(operation)
                    try:
                        data = operation.file.read(min(LEND_CHUNK, operation.remaining))
                    except (OSError, ValueError, zlib.error) as problem:
                        operation.error = "lend: %s" % problem
                        operation.remaining = 0
                        continue
                    if not data:
                        operation.error = "lend: %s is shorter than %d bytes" % (operation.local or "the parts", operation.size)
                        operation.remaining = 0
                        continue
                    operation.remaining -= len(data)
                    self.request(AFC_WRITE, handle, data, operation, "write")
                    continue
                if operation.error is None and operation.parts is not None and operation.file is not None:
                    try:
                        operation.file.end()
                    except (OSError, ValueError, zlib.error) as problem:
                        operation.error = "lend: %s" % problem
                operation.close()
                self.request(AFC_CLOSE, handle, b"", operation, "close")
            else:
                operation.error = "lend: unknown operation %r" % operation.kind
                self.complete(operation)
            self.operations.pop(0)

    def complete(self, operation, result=None):
        operation.close()
        if operation.error is None:
            self.replies.append((operation.message_id, dict({"ok": True}, **(result or {}))))
        else:
            self.replies.append((operation.message_id, {"ok": False, "error": operation.error, "code": operation.code}))

    def fail_operation(self, operation, code):
        if operation.error is None:
            operation.error = "afc: operation failed with status %d" % code
            operation.code = code

    def answer(self, code, header_payload):
        if not self.awaiting:
            self.error = "the device answered a request nobody made"
            return
        operation, kind, length = self.awaiting.popleft()
        status = struct.unpack_from("<Q", header_payload, 0)[0] if code == AFC_STATUS and len(header_payload) >= 8 else 0
        failed = code == AFC_STATUS and status != 0
        if kind == "open":
            if failed or code != AFC_OPEN_RESULT or len(header_payload) < 8:
                self.fail_operation(operation, status)
                self.complete(operation)
            else:
                operation.handle = struct.unpack_from("<Q", header_payload, 0)[0]
        elif kind == "write":
            if failed:
                self.fail_operation(operation, status)
            else:
                operation.written += length
        elif kind == "close":
            if failed:
                self.fail_operation(operation, status)
            self.complete(operation, {"bytes": operation.written})
        elif kind == "exists":
            self.complete(operation, {"exists": not failed})
        else:
            if failed:
                self.fail_operation(operation, status)
            self.complete(operation)

    def fill(self, view, at, length):
        end = at + length
        while at < end:
            piece = self.pending[0]
            data, offset = piece
            take = min(end - at, len(data) - offset)
            view[at:at + take] = memoryview(data)[offset:offset + take]
            at += take
            piece[1] += take
            if piece[1] == len(data):
                self.pending.popleft()
        self.pending_bytes -= length

    def parse(self):
        while len(self.rx) >= AFC_HEADER:
            if self.rx[0:8] != AFC_MAGIC:
                self.error = "the device sent something that is not AFC"
                return
            entire, header_length = struct.unpack_from("<QQ", self.rx, 8)
            if entire < AFC_HEADER or header_length < AFC_HEADER or header_length > entire:
                self.error = "the device sent an AFC header with impossible lengths"
                return
            if len(self.rx) < entire:
                break
            code = struct.unpack_from("<Q", self.rx, 32)[0]
            header_payload = bytes(self.rx[AFC_HEADER:header_length])
            del self.rx[0:entire]
            self.answer(code, header_payload)

    def progress(self):
        uploads = {}
        for operation, _, _ in self.awaiting:
            if operation.kind == "upload":
                uploads[id(operation)] = operation
        for operation in self.operations:
            if operation.kind == "upload":
                uploads[id(operation)] = operation
        return sum(operation.written for operation in uploads.values())

    def settle(self):
        if self.error is None and self.awaiting and time.monotonic() - self.touched > LEND_STALL:
            self.error = "the device stopped answering for %d s" % LEND_STALL
        if self.error is None and self.ending is not None and not self.operations and not self.awaiting \
                and self.pending_bytes == 0 and self.drained():
            self.done = True

    def fail_all(self, reason):
        failed = set()
        for operation, _, _ in list(self.awaiting) + [(operation, None, 0) for operation in self.operations]:
            if id(operation) in failed:
                continue
            failed.add(id(operation))
            if operation.error is None:
                operation.error = reason
            self.complete(operation)
        self.awaiting.clear()
        self.operations = []

class LentSession(AfcWork):
    def __init__(self, message):
        field = message["fields"]
        connection = field["connection"]
        super().__init__(field["session"], field["packet"])
        self.source = bytes.fromhex(connection["source"])
        self.destination = bytes.fromhex(connection["destination"])
        self.local_port = connection["localPort"]
        self.remote_port = connection["remotePort"]
        self.seq = connection["seq"] & 0xffffffff
        self.una = self.seq
        self.rcv = connection["ack"] & 0xffffffff
        self.window = connection["window"]
        self.wscale = connection["wscale"]
        self.mss = connection["mss"]
        self.need_ack = False
        self.out = ctypes.create_string_buffer(LEND_BATCH + self.mss + IPV6_HEADER + TCP_HEADER)
        self.out_view = memoryview(self.out).cast("B")
        self.out_base = ctypes.addressof(self.out)

    def room(self):
        return min(self.window, LEND_FLIGHT) - ((self.seq - self.una) & 0xffffffff)

    def sendable(self):
        if self.error is not None or self.done:
            return False
        try:
            self.emit()
        except Exception as error:
            self.error = "lend: %s %s" % (type(error).__name__, error)
            return False
        return self.need_ack or (self.pending_bytes > 0 and self.room() >= min(LEND_BATCH, self.pending_bytes, max(self.window >> 1, 1)))

    def segment(self, at, payload_length, flags):
        view = self.out_view
        length = TCP_HEADER + payload_length
        view[at:at + 8] = bytes((0x60, 0, 0, 0, length >> 8, length & 0xff, 6, 255))
        view[at + 8:at + 24] = self.source
        view[at + 24:at + 40] = self.destination
        struct.pack_into(">HHIIBBHHH", self.out, at + IPV6_HEADER, self.local_port, self.remote_port, self.seq, self.rcv, 0x50, flags, ADVERTISED_WINDOW, 0, 0)
        start = self.out_base + at
        partial = CHECKSUM(start + 8, 32, ((length & 0xff) << 8) + (length >> 8) + TCP_PROTOCOL_WORD)
        value = ~CHECKSUM(start + IPV6_HEADER, length, partial) & 0xffff
        view[at + 56] = value & 0xff
        view[at + 57] = value >> 8
        return IPV6_HEADER + length

    def send(self, tls):
        at = 0
        room = self.room()
        while self.pending_bytes > 0 and room > 0 and at < LEND_BATCH:
            length = min(self.mss, room, self.pending_bytes)
            self.fill(self.out_view, at + IPV6_HEADER + TCP_HEADER, length)
            at += self.segment(at, length, TCP_DATA_FLAGS)
            self.seq = (self.seq + length) & 0xffffffff
            room -= length
        if at == 0 and self.need_ack:
            at = self.segment(0, 0, TCP_ACK_FLAG)
        if at:
            self.need_ack = False
            tls.send(self.out, self.out_view, at)

    def receive(self, packet):
        seq, ack = struct.unpack_from(">II", packet, IPV6_HEADER + 4)
        flags = packet[IPV6_HEADER + 13]
        if flags & 0x04:
            self.error = "the device reset the connection"
            return
        window = struct.unpack_from(">H", packet, IPV6_HEADER + 14)[0]
        payload = packet[IPV6_HEADER + ((packet[IPV6_HEADER + 12] >> 4) * 4):]
        if flags & TCP_ACK_FLAG:
            advanced = (ack - self.una) & 0xffffffff
            if 0 < advanced <= ((self.seq - self.una) & 0xffffffff):
                self.una = ack
                self.touched = time.monotonic()
        self.window = window << self.wscale
        if payload:
            if seq == self.rcv:
                self.rx += payload
                self.rcv = (self.rcv + len(payload)) & 0xffffffff
                self.touched = time.monotonic()
            self.need_ack = True
        self.parse()

    def drained(self):
        return self.una == self.seq and not self.need_ack

    def state(self):
        return {"seq": self.seq, "ack": self.rcv, "window": self.window, "packet": self.number}

class RelayLending:
    def __init__(self):
        self.incoming = []
        self.lock = threading.Lock()
        self.waker, self.wake_reader = socket.socketpair()
        self.waker.setblocking(False)
        self.wake_reader.setblocking(False)
        self.sessions = {}
        self.by_port = {}
        self.progress = {}

    def submit(self, message):
        with self.lock:
            self.incoming.append(message)
        try:
            self.waker.send(b"\x01")
        except OSError:
            pass

    def admit(self, conn):
        try:
            while self.wake_reader.recv(4096):
                pass
        except OSError:
            pass
        with self.lock:
            messages, self.incoming = self.incoming, []
        for message in messages:
            command = message.get("cmd")
            field = message.get("fields", {})
            session = self.sessions.get(field.get("session"))
            if command == "lendStart":
                if session is not None:
                    reply(conn, {"id": message["id"], "ok": False, "error": "lend: session %s already exists" % field.get("session")})
                    continue
                try:
                    session = LentSession(message)
                except Exception as error:
                    reply(conn, {"id": message["id"], "ok": False, "error": "lend: %s" % error})
                    continue
                self.sessions[session.session] = session
                self.by_port[session.local_port] = session
                self.progress[session.session] = 0
                reply(conn, {"id": message["id"], "ok": True})
            elif session is None:
                reply(conn, {"id": message["id"], "ok": False, "error": "lend: no session %s" % field.get("session")})
            elif session.ending is not None:
                reply(conn, {"id": message["id"], "ok": False, "error": "lend: session %s is ending" % session.session})
            elif command == "lendOp":
                session.operations.append(LentOperation(message))
            elif command == "lendEnd":
                session.ending = message["id"]

    def finish(self, conn, failure=None):
        for name, session in list(self.sessions.items()):
            if failure is not None and session.error is None and not session.done:
                session.error = failure
            session.settle()
            if session.error is not None:
                session.fail_all(session.error)
            for message_id, payload in session.replies:
                reply(conn, dict({"id": message_id}, **payload))
            session.replies = []
            self.progress[name] = session.progress()
            if session.done or session.error is not None:
                del self.sessions[name]
                self.by_port.pop(session.local_port, None)
                self.progress.pop(name, None)
                if session.ending is not None:
                    if session.error is None:
                        reply(conn, dict({"id": session.ending, "ok": True}, **session.state()))
                    else:
                        reply(conn, {"id": session.ending, "ok": False, "error": session.error})

    def close(self, conn, failure):
        with self.lock:
            messages, self.incoming = self.incoming, []
        for message in messages:
            reply(conn, {"id": message["id"], "ok": False, "error": failure})
        self.finish(conn, failure)
        self.waker.close()
        self.wake_reader.close()

def relay_tls(field):
    psk = bytes.fromhex(field["psk"])
    if LIBSSL is not None and field.get("tls", "auto") != "python":
        return NativeTls(LIBSSL, psk)
    return PythonTls(psk)

def serve_relay(conn, message, announce):
    field = message["fields"]
    server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        server.bind(("127.0.0.1", 0))
        server.listen(1)
    except OSError as error:
        server.close()
        reply(conn, {"id": message["id"], "ok": False, "error": "bind failed: %s" % error})
        return
    server.settimeout(30)
    offload = bool(field.get("checksum")) and CHECKSUM is not None
    relay_port = server.getsockname()[1]
    lending = RelayLending() if offload else None
    if lending is not None:
        RELAYS[relay_port] = lending
    announce(relay_port, extra={"checksumOffload": offload, "lending": lending is not None})
    try:
        local, _ = server.accept()
    except OSError as error:
        server.close()
        if lending is not None:
            RELAYS.pop(relay_port, None)
            lending.close(conn, "the relay never started")
        reply(conn, {"id": message["id"], "ok": False, "error": "nobody connected: %s" % error})
        return
    server.close()
    tls = None
    try:
        tls = relay_tls(field)
        local.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        raw = socket.create_connection((field["host"], field["port"]), timeout=15)
        raw.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        raw.settimeout(None)
        remote = tls.connect(raw)
    except Exception as error:
        local.close()
        if tls is not None:
            tls.close()
        if lending is not None:
            RELAYS.pop(relay_port, None)
            lending.close(conn, "the relay never connected")
        reply(conn, {"id": message["id"], "ok": False, "error": "TLS-PSK handshake failed: %s %s" % (type(error).__name__, error)})
        return
    local.sendall(bytes([1]))
    up = ctypes.create_string_buffer(RELAY_CHUNK)
    up_view = memoryview(up).cast("B")
    up_base = ctypes.addressof(up)
    uplink = Uplink(CHECKSUM, up_base) if offload else None
    carry = 0
    down = ctypes.create_string_buffer(RELAY_CHUNK)
    down_view = memoryview(down).cast("B")
    downlink = Downlink() if lending is not None else None
    watched = [local, remote] if lending is None else [local, remote, lending.wake_reader]
    failure = "the relay closed"
    try:
        while not stop.is_set():
            sent = False
            if lending is not None:
                for session in list(lending.sessions.values()):
                    if session.sendable():
                        session.send(tls)
                        sent = True
                lending.finish(conn)
            ready = [remote] if tls.pending() else select.select(watched, [], [], 0 if sent else (0.05 if lending is not None and lending.sessions else 0.5))[0]
            for end in ready:
                if lending is not None and end is lending.wake_reader:
                    lending.admit(conn)
                elif end is local:
                    length = local.recv_into(up_view[carry:])
                    if length == 0:
                        raise EOFError
                    filled = carry + length
                    complete = filled if uplink is None else uplink.complete(up_view, filled)
                    if complete:
                        tls.send(up, up_view, complete)
                    carry = filled - complete
                    if carry and complete:
                        ctypes.memmove(up_base, up_base + complete, carry)
                else:
                    length = tls.receive(down, down_view)
                    if length is None:
                        continue
                    if length == 0:
                        raise EOFError
                    if downlink is None:
                        local.sendall(down_view[:length])
                        continue
                    runs, taken = downlink.split(down_view[:length], lending.by_port)
                    for run in runs:
                        local.sendall(run)
                    for session, packet in taken:
                        try:
                            session.receive(packet)
                        except Exception as error:
                            session.error = "lend: a reply could not be read: %s" % error
    except Exception as error:
        failure = "the relay failed: %s %s" % (type(error).__name__, error)
    finally:
        if lending is not None:
            RELAYS.pop(relay_port, None)
            lending.close(conn, failure)
        local.close()
        tls.close()
    reply(conn, {"id": message["id"], "ok": True, "ended": True})

DIRECT_BOUND_IF = 125
DIRECT_MSS = 16000
DIRECT_RECORD = 8192
DIRECT_AFC_RECORD = 16384
DIRECT_AFC_FLIGHT = 4 * LEND_CHUNK
DIRECT_AFC_REQUESTS = 256
DIRECT_LINKS = {}
direct_afc_numbers = itertools.count(1)

class DirectSockaddrIn(ctypes.Structure):
    _fields_ = [("sin_len", ctypes.c_uint8), ("sin_family", ctypes.c_uint8), ("sin_port", ctypes.c_uint16), ("sin_addr", ctypes.c_uint32), ("sin_zero", ctypes.c_char * 8)]

class DirectIfAddrs(ctypes.Structure):
    pass
DirectIfAddrs._fields_ = [
    ("ifa_next", ctypes.POINTER(DirectIfAddrs)),
    ("ifa_name", ctypes.c_char_p),
    ("ifa_flags", ctypes.c_uint),
    ("ifa_addr", ctypes.POINTER(DirectSockaddrIn)),
    ("ifa_netmask", ctypes.POINTER(DirectSockaddrIn)),
    ("ifa_dstaddr", ctypes.POINTER(DirectSockaddrIn)),
    ("ifa_data", ctypes.c_void_p),
]

def direct_interfaces():
    try:
        libc.getifaddrs.argtypes = [ctypes.POINTER(ctypes.POINTER(DirectIfAddrs))]
        libc.getifaddrs.restype = ctypes.c_int
        libc.freeifaddrs.argtypes = [ctypes.POINTER(DirectIfAddrs)]
        head = ctypes.POINTER(DirectIfAddrs)()
        if libc.getifaddrs(ctypes.byref(head)) != 0:
            return []
    except AttributeError:
        return []
    found = []
    node = head
    try:
        while node:
            entry = node.contents
            if entry.ifa_addr and entry.ifa_addr.contents.sin_family == socket.AF_INET:
                flags = entry.ifa_flags
                if (flags & 0x1) and not (flags & 0x8) and not (flags & 0x10):
                    ip = socket.inet_ntoa(struct.pack("<I", entry.ifa_addr.contents.sin_addr))
                    if ip != "0.0.0.0":
                        name = entry.ifa_name.decode() if entry.ifa_name else ""
                        found.append((name, ip))
            node = entry.ifa_next
    finally:
        libc.freeifaddrs(head)
    return sorted(found, key=lambda item: 0 if item[0] == "en0" else 1 if item[0] == "bridge100" else 2)

def direct_exact(sock, count):
    data = b""
    while len(data) < count:
        part = sock.recv(count - len(data))
        if not part:
            raise EOFError("direct: the connection closed")
        data += part
    return data

def direct_talk(sock, message):
    body = plistlib.dumps(message)
    sock.sendall(struct.pack(">I", len(body)) + body)
    size = struct.unpack(">I", direct_exact(sock, 4))[0]
    return plistlib.loads(direct_exact(sock, size))

def direct_mapped(ip, port, timeout=10):
    sock = socket.socket(socket.AF_INET6, socket.SOCK_STREAM)
    sock.settimeout(timeout)
    sock.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
    sock.setsockopt(socket.IPPROTO_IPV6, DIRECT_BOUND_IF, socket.if_nametoindex("lo0"))
    sock.connect(("::ffff:" + ip, port))
    return sock

def direct_pem_der(pem):
    body = b"".join(line for line in pem.splitlines() if not line.startswith(b"-----"))
    return base64.b64decode(body)

def direct_tls(field, raw):
    folder = tempfile.mkdtemp(prefix="si-direct-")
    cert_path = os.path.join(folder, "host.pem")
    key_path = os.path.join(folder, "host.key")
    try:
        with open(cert_path, "wb") as handle:
            handle.write(base64.b64decode(field["hostCertificate"]))
        with open(key_path, "wb") as handle:
            handle.write(base64.b64decode(field["hostPrivateKey"]))
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        context.minimum_version = ssl.TLSVersion.TLSv1_2
        context.maximum_version = ssl.TLSVersion.TLSv1_3
        context.check_hostname = False
        context.verify_mode = ssl.CERT_NONE
        context.options |= 0x4
        context.load_cert_chain(cert_path, key_path)
    finally:
        for path in (cert_path, key_path):
            try:
                os.unlink(path)
            except OSError:
                pass
        try:
            os.rmdir(folder)
        except OSError:
            pass
    tls = context.wrap_socket(raw, server_hostname=None)
    peer = tls.getpeercert(binary_form=True)
    expected = direct_pem_der(base64.b64decode(field["deviceCertificate"]))
    if peer != expected:
        tls.close()
        raise ValueError("the device certificate does not match the pairing record")
    tls.settimeout(None)
    return tls

def direct_heartbeat(lockdown, field, ip):
    attrs = direct_talk(lockdown, {"Label": "SideInstaller", "Request": "StartService", "Service": "com.apple.mobile.heartbeat"})
    if not isinstance(attrs.get("Port"), int):
        raise RuntimeError("heartbeat: %s" % attrs.get("Error", "the device did not start the heartbeat"))
    raw = direct_mapped(ip, attrs["Port"])
    sock = direct_tls(field, raw) if attrs.get("EnableServiceSSL", False) else raw
    state = {"stop": threading.Event(), "failed": threading.Event(), "sock": sock}
    def answer():
        try:
            while not state["stop"].is_set():
                size = struct.unpack(">I", direct_exact(sock, 4))[0]
                plistlib.loads(direct_exact(sock, size))
                body = plistlib.dumps({"Command": "Polo"})
                sock.sendall(struct.pack(">I", len(body)) + body)
        except Exception:
            if not state["stop"].is_set():
                state["failed"].set()
        finally:
            state["stop"].set()
    thread = threading.Thread(target=answer, daemon=True)
    thread.start()
    return state

def direct_native_tls_lib():
    if LIBSSL is None:
        return None
    lib = LIBSSL
    try:
        lib.SSL_CTX_use_certificate_file.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_int]
        lib.SSL_CTX_use_certificate_file.restype = ctypes.c_int
        lib.SSL_CTX_use_PrivateKey_file.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_int]
        lib.SSL_CTX_use_PrivateKey_file.restype = ctypes.c_int
        lib.SSL_CTX_check_private_key.argtypes = [ctypes.c_void_p]
        lib.SSL_CTX_check_private_key.restype = ctypes.c_int
        lib.SSL_CTX_set_verify.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_void_p]
        lib.SSL_get1_peer_certificate.argtypes = [ctypes.c_void_p]
        lib.SSL_get1_peer_certificate.restype = ctypes.c_void_p
        lib.X509_free.argtypes = [ctypes.c_void_p]
        lib.i2d_X509.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)]
        lib.i2d_X509.restype = ctypes.c_int
        return lib
    except AttributeError:
        return None

class NativeClientTls:
    def __init__(self, lib, field, record=DIRECT_RECORD):
        self.lib = lib
        folder = tempfile.mkdtemp(prefix="si-direct-")
        cert_path = os.path.join(folder, "host.pem")
        key_path = os.path.join(folder, "host.key")
        try:
            with open(cert_path, "wb") as handle:
                handle.write(base64.b64decode(field["hostCertificate"]))
            with open(key_path, "wb") as handle:
                handle.write(base64.b64decode(field["hostPrivateKey"]))
            self.context = lib.SSL_CTX_new(lib.TLS_client_method())
            if not self.context:
                raise OSError("SSL_CTX_new failed")
            lib.SSL_CTX_ctrl(self.context, SSL_CTRL_SET_MIN_PROTO_VERSION, TLS1_2_VERSION, None)
            lib.SSL_CTX_ctrl(self.context, SSL_CTRL_SET_MAX_PROTO_VERSION, TLS1_2_VERSION, None)
            lib.SSL_CTX_set_cipher_list(self.context, b"ALL:!aNULL:!eNULL:@SECLEVEL=0")
            if lib.SSL_CTX_ctrl(self.context, SSL_CTRL_SET_MAX_SEND_FRAGMENT, record, None) != 1:
                raise OSError("SSL_CTX_set_max_send_fragment failed")
            lib.SSL_CTX_set_verify(self.context, 0, None)
            if lib.SSL_CTX_use_certificate_file(self.context, cert_path.encode(), 1) != 1:
                raise OSError("SSL_CTX_use_certificate_file failed")
            if lib.SSL_CTX_use_PrivateKey_file(self.context, key_path.encode(), 1) != 1:
                raise OSError("SSL_CTX_use_PrivateKey_file failed")
            if lib.SSL_CTX_check_private_key(self.context) != 1:
                raise OSError("SSL_CTX_check_private_key failed")
        finally:
            for path in (cert_path, key_path):
                try:
                    os.unlink(path)
                except OSError:
                    pass
            try:
                os.rmdir(folder)
            except OSError:
                pass
        self.session = None
        self.raw = None
        self.expected = direct_pem_der(base64.b64decode(field["deviceCertificate"]))

    def connect(self, raw):
        self.raw = raw
        self.session = self.lib.SSL_new(self.context)
        if not self.session or self.lib.SSL_set_fd(self.session, raw.fileno()) != 1:
            raise OSError("SSL_new failed")
        result = self.lib.SSL_connect(self.session)
        deadline = time.time() + 10.0
        while result != 1:
            code = self.lib.SSL_get_error(self.session, result)
            if code not in (SSL_ERROR_WANT_READ, SSL_ERROR_WANT_WRITE) or time.time() > deadline:
                raise OSError("SSL_connect failed (error %d)" % code)
            if code == SSL_ERROR_WANT_READ:
                select.select([raw], [], [], 0.5)
            else:
                select.select([], [raw], [], 0.5)
            result = self.lib.SSL_connect(self.session)
        cert = self.lib.SSL_get1_peer_certificate(self.session)
        if not cert:
            raise ValueError("the device sent no certificate")
        try:
            length = self.lib.i2d_X509(cert, None)
            if length <= 0:
                raise ValueError("the device certificate could not be encoded")
            buffer = ctypes.create_string_buffer(length)
            pointer = ctypes.c_void_p(ctypes.addressof(buffer))
            self.lib.i2d_X509(cert, ctypes.byref(pointer))
            if buffer.raw[:length] != self.expected:
                raise ValueError("the device certificate does not match the pairing record")
        finally:
            self.lib.X509_free(cert)
        return raw

    def poll(self, buffer, view):
        return self.receive(buffer, view)

    def limit(self, seconds):
        self.raw.settimeout(None)
        value = struct.pack("@qi4x", int(seconds), 0)
        self.raw.setsockopt(socket.SOL_SOCKET, socket.SO_RCVTIMEO, value)
        self.raw.setsockopt(socket.SOL_SOCKET, socket.SO_SNDTIMEO, value)

    def pending(self):
        return self.lib.SSL_pending(self.session) > 0

    def receive(self, buffer, view):
        result = self.lib.SSL_read(self.session, buffer, len(view))
        if result > 0:
            return result
        if self.lib.SSL_get_error(self.session, result) in (SSL_ERROR_WANT_READ, SSL_ERROR_WANT_WRITE):
            return None
        return 0

    def send(self, buffer, view, length):
        if self.lib.SSL_write(self.session, buffer, length) != length:
            raise EOFError

    def send_bytes(self, data):
        if self.lib.SSL_write(self.session, ctypes.cast(ctypes.c_char_p(data), ctypes.c_void_p), len(data)) != len(data):
            raise EOFError

    def close(self):
        if self.session is not None:
            self.lib.SSL_free(self.session)
            self.session = None
        if self.context:
            self.lib.SSL_CTX_free(self.context)
            self.context = None
        if self.raw is not None:
            self.raw.close()
            self.raw = None

class PythonClientTls:
    def __init__(self, field, record=DIRECT_RECORD):
        self.record = record
        folder = tempfile.mkdtemp(prefix="si-direct-")
        cert_path = os.path.join(folder, "host.pem")
        key_path = os.path.join(folder, "host.key")
        try:
            with open(cert_path, "wb") as handle:
                handle.write(base64.b64decode(field["hostCertificate"]))
            with open(key_path, "wb") as handle:
                handle.write(base64.b64decode(field["hostPrivateKey"]))
            self.context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
            self.context.minimum_version = ssl.TLSVersion.TLSv1_2
            self.context.maximum_version = ssl.TLSVersion.TLSv1_3
            self.context.check_hostname = False
            self.context.verify_mode = ssl.CERT_NONE
            self.context.options |= 0x4
            self.context.load_cert_chain(cert_path, key_path)
        finally:
            for path in (cert_path, key_path):
                try:
                    os.unlink(path)
                except OSError:
                    pass
            try:
                os.rmdir(folder)
            except OSError:
                pass
        self.raw = None
        self.tls = None
        self.expected = direct_pem_der(base64.b64decode(field["deviceCertificate"]))

    def connect(self, raw):
        self.raw = raw
        self.tls = self.context.wrap_socket(raw, server_hostname=None)
        peer = self.tls.getpeercert(binary_form=True)
        if peer != self.expected:
            self.tls.close()
            raise ValueError("the device certificate does not match the pairing record")
        return self.tls

    def poll(self, buffer, view):
        patience = self.tls.gettimeout()
        self.tls.settimeout(0)
        try:
            return self.tls.recv_into(view)
        except (ssl.SSLWantReadError, ssl.SSLWantWriteError):
            return None
        finally:
            self.tls.settimeout(patience)

    def limit(self, seconds):
        self.tls.settimeout(seconds)

    def pending(self):
        return self.tls.pending() > 0

    def receive(self, buffer, view):
        return self.tls.recv_into(view)

    def send(self, buffer, view, length):
        for at in range(0, length, self.record):
            self.tls.sendall(view[at:min(at + self.record, length)])

    def send_bytes(self, data):
        self.tls.sendall(data)

    def close(self):
        if self.tls is not None:
            self.tls.close()
            self.tls = None
            self.raw = None
        elif self.raw is not None:
            self.raw.close()
            self.raw = None

def direct_open_service_tls(field, raw, record=DIRECT_RECORD):
    lib = direct_native_tls_lib()
    tls = NativeClientTls(lib, field, record) if lib is not None else PythonClientTls(field, record)
    try:
        remote = tls.connect(raw)
    except Exception:
        tls.close()
        raise
    return tls, remote

def direct_tls_read_exact(tls, remote, scratch, view, count, seconds=10):
    deadline = time.monotonic() + seconds
    out = bytearray()
    while len(out) < count:
        need = count - len(out)
        got = tls.receive(scratch, view[:need])
        if got is None:
            left = deadline - time.monotonic()
            if left <= 0 or not select.select([remote], [], [], left)[0]:
                raise TimeoutError("direct: the device did not answer the tunnel handshake")
            continue
        if got == 0:
            raise EOFError("direct: the tunnel closed during the handshake")
        out.extend(view[:got])
    return bytes(out)

def direct_tunnel_socket(lockdown, field, ip):
    attrs = direct_talk(lockdown, {"Label": "SideInstaller", "Request": "StartService", "Service": "com.apple.internal.devicecompute.CoreDeviceProxy"})
    if not isinstance(attrs.get("Port"), int):
        raise RuntimeError("CoreDeviceProxy: %s" % attrs.get("Error", "the device did not start the service"))
    raw = direct_mapped(ip, attrs["Port"])
    raw.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    raw.settimeout(10)
    tls = None
    try:
        if not attrs.get("EnableServiceSSL", False):
            raise RuntimeError("CoreDeviceProxy: the device did not request TLS")
        tls, remote = direct_open_service_tls(field, raw)
        scratch = ctypes.create_string_buffer(65536)
        view = memoryview(scratch).cast("B")
        payload = json.dumps({"type": "clientHandshakeRequest", "mtu": DIRECT_MSS}).encode()
        tls.send_bytes(b"CDTunnel" + struct.pack(">H", len(payload)) + payload)
        head = direct_tls_read_exact(tls, remote, scratch, view, 10)
        if head[:8] != b"CDTunnel":
            raise RuntimeError("CoreDeviceProxy: the reply is not a CDTunnel packet")
        info = json.loads(direct_tls_read_exact(tls, remote, scratch, view, struct.unpack(">H", head[8:10])[0]))
        address = info.get("clientParameters", {}).get("address")
        server = info.get("serverAddress")
        port = info.get("serverRSDPort")
        if not isinstance(address, str) or not isinstance(server, str) or not isinstance(port, int):
            raise RuntimeError("CoreDeviceProxy: incomplete CDTunnel reply")
    except Exception:
        if tls is not None:
            tls.close()
        else:
            raw.close()
        raise
    remote.settimeout(None)
    return tls, remote, info

def direct_session(field, ip):
    lockdown = direct_mapped(ip, 62078)
    try:
        session = direct_talk(lockdown, {"Label": "SideInstaller", "Request": "StartSession", "HostID": field["hostId"], "SystemBUID": field["systemBuid"]})
        if not session.get("SessionID"):
            raise RuntimeError("lockdownd: %s" % session.get("Error", "the device did not open a session"))
        return direct_tls(field, lockdown) if session.get("EnableSessionSSL", False) else lockdown
    except Exception:
        lockdown.close()
        raise

def direct_afc_socket(field, ip):
    lockdown = direct_session(field, ip)
    try:
        attrs = direct_talk(lockdown, {"Label": "SideInstaller", "Request": "StartService", "Service": "com.apple.afc"})
        if not isinstance(attrs.get("Port"), int):
            raise RuntimeError("afc: %s" % attrs.get("Error", "the device did not start the service"))
        if not attrs.get("EnableServiceSSL", False):
            raise RuntimeError("afc: the device did not request TLS")
        raw = direct_mapped(ip, attrs["Port"])
        try:
            raw.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
            return direct_open_service_tls(field, raw, DIRECT_AFC_RECORD)
        except Exception:
            raw.close()
            raise
    finally:
        lockdown.close()

class DirectAfcSession(AfcWork):
    request_limit = DIRECT_AFC_REQUESTS

    def __init__(self, session, tls):
        super().__init__(session, 0)
        self.tls = tls
        self.out = ctypes.create_string_buffer(LEND_CHUNK + 65536)
        self.out_view = memoryview(self.out).cast("B")
        self.inbox = ctypes.create_string_buffer(65536)
        self.inbox_view = memoryview(self.inbox).cast("B")

    def drained(self):
        return True

    def state(self):
        return {"packet": self.number}

    def push(self):
        if sum(length for _, _, length in self.awaiting) >= DIRECT_AFC_FLIGHT:
            return False
        self.emit()
        sent = self.pending_bytes > 0
        while self.pending_bytes > 0:
            length = min(self.pending_bytes, len(self.out_view))
            self.fill(self.out_view, 0, length)
            self.tls.send(self.out, self.out_view, length)
        return sent

    def pull(self):
        length = self.tls.poll(self.inbox, self.inbox_view)
        if length is None:
            return
        if length == 0:
            raise EOFError
        self.rx += self.inbox_view[:length]
        self.touched = time.monotonic()
        self.parse()

def serve_direct_afc(conn, message, announce):
    link = DIRECT_LINKS.get(message["fields"]["link"])
    if link is None:
        announce(0, "", {"error": "afc: the direct link is closed"})
        return
    try:
        tls, remote = direct_afc_socket(link["field"], link["ip"])
    except Exception as error:
        announce(0, "", {"error": "afc: %s %s" % (type(error).__name__, error)})
        return
    relay = -next(direct_afc_numbers)
    name = "direct-afc"
    lending = RelayLending()
    failure = "the direct link closed"
    opened = False
    try:
        tls.limit(LEND_STALL)
        session = DirectAfcSession(name, tls)
        lending.sessions[name] = session
        lending.progress[name] = 0
        RELAYS[relay] = lending
        opened = True
        announce(relay, "", {"session": name})
        while not stop.is_set() and not link["stop"].is_set():
            sent = session.push()
            lending.finish(conn)
            if name not in lending.sessions:
                break
            ready = [remote] if tls.pending() else select.select([remote, lending.wake_reader], [], [], 0 if sent else 0.5)[0]
            if lending.wake_reader in ready:
                lending.admit(conn)
            if remote in ready:
                session.pull()
    except EOFError:
        failure = "the device closed the AFC connection"
    except Exception as error:
        failure = "the AFC connection failed: %s %s" % (type(error).__name__, error)
    finally:
        RELAY_FAILURES[relay] = failure
        RELAYS.pop(relay, None)
        lending.close(conn, failure)
        tls.close()
        if not opened:
            announce(0, "", {"error": failure})

def direct_probe(field):
    interfaces = direct_interfaces()
    if not interfaces:
        return {"ok": True, "state": "off", "interface": None, "hasInterface": False, "error": "no Wi-Fi or Personal Hotspot interface"}
    errors = []
    for name, ip in interfaces:
        kind = "wifi" if name == "en0" else "hotspot" if name == "bridge100" else "other"
        sock = None
        try:
            sock = direct_mapped(ip, 62078, timeout=3)
            answer = direct_talk(sock, {"Label": "SideInstaller", "Request": "StartSession", "HostID": field.get("hostId", ""), "SystemBUID": field.get("systemBuid", "")})
            if answer.get("SessionID"):
                return {"ok": True, "state": "active", "interface": kind, "hasInterface": True}
            if answer.get("Error") == "InvalidHostID":
                return {"ok": True, "state": "noService", "interface": kind, "hasInterface": True}
            errors.append("%s: %s" % (name, answer.get("Error", "the device refused the session")))
        except Exception as error:
            errors.append("%s: %s" % (name, error))
        finally:
            if sock is not None:
                try:
                    sock.close()
                except Exception:
                    pass
    return {"ok": True, "state": "off", "interface": None, "hasInterface": True, "error": "; ".join(errors)}

def serve_direct_probe(conn, message):
    try:
        payload = direct_probe(message.get("fields", {}))
    except Exception as error:
        payload = {"ok": False, "error": "direct probe: %s %s" % (type(error).__name__, error)}
    reply(conn, dict({"id": message.get("id")}, **payload))

def serve_direct(conn, message, announce):
    field = message["fields"]
    interfaces = direct_interfaces()
    if not interfaces:
        announce(0, "", {"error": "no Wi-Fi or Personal Hotspot interface"})
        return
    state = None
    errors = []
    for name, ip in interfaces:
        opened = []
        try:
            lockdown = direct_session(field, ip)
            opened.append(lockdown)
            heartbeat = direct_heartbeat(lockdown, field, ip)
            opened.append(heartbeat["sock"])
            tls, raw, info = direct_tunnel_socket(lockdown, field, ip)
            opened.append(tls)
            state = {"ip": ip, "lockdown": lockdown, "heartbeat": heartbeat, "tls": tls, "raw": raw, "info": info}
            break
        except Exception as error:
            for sock in opened:
                try:
                    sock.close()
                except Exception:
                    pass
            errors.append("%s (%s): %s" % (name, ip, error))
    if state is None:
        announce(0, "", {"error": "; ".join(errors)})
        return
    info = state["info"]
    server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        server.bind(("127.0.0.1", 0))
        server.listen(1)
        server.settimeout(30)
    except OSError as error:
        state["heartbeat"]["stop"].set()
        for sock in (state["heartbeat"]["sock"], state["tls"], state["lockdown"]):
            try:
                sock.close()
            except Exception:
                pass
        server.close()
        announce(0, "", {"error": "direct: bind failed: %s" % error})
        return
    local_port = server.getsockname()[1]
    DIRECT_LINKS[local_port] = {"field": field, "ip": state["ip"], "stop": state["heartbeat"]["stop"]}
    announce(local_port, "", {
        "clientAddress": info["clientParameters"]["address"],
        "serverAddress": info["serverAddress"],
        "mtu": int(info["clientParameters"].get("mtu", 1500)),
        "rsdPort": int(info["serverRSDPort"]),
    })
    local = None
    try:
        local, _ = server.accept()
    except Exception:
        local = None
    server.close()
    if local is not None:
        try:
            local.settimeout(None)
            local.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
            tls = state["tls"]
            raw = state["raw"]
            heartbeat = state["heartbeat"]
            up = ctypes.create_string_buffer(RELAY_CHUNK)
            up_view = memoryview(up).cast("B")
            up_base = ctypes.addressof(up)
            carry = 0
            down = ctypes.create_string_buffer(RELAY_CHUNK)
            down_view = memoryview(down).cast("B")
            while not stop.is_set() and not heartbeat["failed"].is_set():
                ready = [raw] if tls.pending() else select.select([local, raw], [], [], 0.5)[0]
                closed = False
                for end in ready:
                    if end is local:
                        length = local.recv_into(up_view[carry:])
                        if length == 0:
                            closed = True
                            break
                        filled = carry + length
                        position = 0
                        while filled - position >= IPV6_HEADER:
                            if up_view[position] >> 4 != 6:
                                raise ValueError("direct: not an IPv6 packet")
                            total = IPV6_HEADER + ((up_view[position + 4] << 8) | up_view[position + 5])
                            if filled - position < total:
                                break
                            position += total
                        if position:
                            tls.send(up, up_view, position)
                        carry = filled - position
                        if carry and position:
                            ctypes.memmove(up_base, up_base + position, carry)
                    else:
                        length = tls.receive(down, down_view)
                        if length is None:
                            continue
                        if length == 0:
                            closed = True
                            break
                        local.sendall(down_view[:length])
                if closed:
                    break
        except Exception:
            pass
    DIRECT_LINKS.pop(local_port, None)
    state["heartbeat"]["stop"].set()
    for closeable in (local, state["heartbeat"]["sock"], state["lockdown"]):
        try:
            if closeable is not None:
                closeable.close()
        except Exception:
            pass
    try:
        state["tls"].close()
    except Exception:
        pass

def launch(conn, message, target, args):
    thread = threading.Thread(target=target, args=args, daemon=True)
    try:
        thread.start()
    except RuntimeError as error:
        reply(conn, {"id": message.get("id"), "ok": False, "error": "the host could not start a thread: %s" % error})
        return False
    threads.append(thread)
    return True

def answer_start(conn, message, mixed, opened, seconds):
    if not opened.wait(seconds):
        reply(conn, {"id": message["id"], "ok": False, "error": "the %s did not start in time" % message["cmd"]})
        return
    if mixed["extra"].get("error"):
        reply(conn, {"id": message["id"], "ok": False, "error": mixed["extra"]["error"]})
        return
    payload = {"id": message["id"], "ok": True, "port": mixed["port"]}
    if mixed["publicKey"]:
        payload["publicKey"] = mixed["publicKey"]
    payload.update(mixed["extra"])
    reply(conn, payload)

def main():
    halt = stop
    reflector_ports = []
    server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        server.bind(("127.0.0.1", CONTROL_PORT))
        server.listen(1)
    except OSError as error:
        print("host: bind failed:", error)
        sys.exit(2)
    connection, _ = server.accept()
    server.close()
    reader = connection.makefile("r")
    for line in reader:
        try:
            message = json.loads(line)
        except ValueError:
            continue
        command = message.get("cmd")
        if command == "ping":
            reply(connection, {"id": message.get("id"), "ok": True, "pong": True})
        elif command == "stats":
            peer = reflector_state["peer"]
            reply(connection, {"id": message.get("id"), "ok": True, "peer": None if peer is None else {
                "handshakes": peer.handshakes, "received": peer.received, "sent": peer.sent,
                "problem": peer.problem, "last": peer.last_timestamp.hex(),
            }})
        elif command in ("lendStart", "lendOp", "lendEnd"):
            lending = RELAYS.get(message.get("fields", {}).get("relay"))
            if lending is None:
                reply(connection, {"id": message.get("id"), "ok": False, "error": RELAY_FAILURES.get(message.get("fields", {}).get("relay"), "lend: no relay that can take a connection")})
            else:
                lending.submit(message)
        elif command == "lendProgress":
            lending = RELAYS.get(message.get("relay"))
            progress = 0 if lending is None else lending.progress.get(message.get("session"), 0)
            reply(connection, {"id": message.get("id"), "ok": True, "bytes": progress})
        elif command == "stopReflector":
            entry = REFLECTORS.pop(message.get("port"), None)
            if entry is not None:
                retire(entry)
            reply(connection, {"id": message.get("id"), "ok": True, "stopped": entry is not None})
        elif command == "keypair":
            private = os.urandom(32)
            reply(connection, {"id": message.get("id"), "ok": True, "privateKey": private.hex(), "publicKey": x25519_public(private).hex()})
        elif command == "directProbe":
            launch(connection, message, serve_direct_probe, (connection, message))
        elif command == "exec":
            launch(connection, message, run_script, (connection, message))
        elif command in ("relay", "reflector", "direct", "directAfc"):
            mixed = {}
            opened = threading.Event()
            def announce(port, public="", extra=None, mixed=mixed, opened=opened):
                mixed["port"] = port
                mixed["publicKey"] = public
                mixed["extra"] = extra or {}
                opened.set()
            if command == "relay":
                started = launch(connection, message, serve_relay, (connection, message, announce))
            elif command == "direct":
                started = launch(connection, message, serve_direct, (connection, message, announce))
            elif command == "directAfc":
                started = launch(connection, message, serve_direct_afc, (connection, message, announce))
            else:
                started = launch(connection, message, serve_reflector, (connection, message, announce, halt, reflector_ports))
            if not started:
                continue
            if command in ("direct", "directAfc"):
                launch(connection, message, answer_start, (connection, message, mixed, opened, 20))
            else:
                answer_start(connection, message, mixed, opened, 5)
        else:
            reply(connection, {"id": message.get("id"), "ok": False, "error": "unknown command %r" % command})
    halt.set()
    connection.close()
    waker = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    for port in reflector_ports:
        try:
            waker.sendto(b"", ("127.0.0.1", port))
        except OSError:
            pass
    waker.close()

main()
`

export function hostSource(controlPort: number): string {
  return TEMPLATE.replace("__CONTROL_PORT__", String(controlPort))
}
