// PKCS#12 decoding via Scripting's in-process OpenSSL 3.5 (with both `default` and `legacy`
// providers loaded, so modern PBES2/AES-256 and legacy macOS Keychain 3DES/RC2 `.p12` files
// all decode cleanly without hand-rolling legacy ciphers).
import { fromBase64, runPython, toBase64, toBase64Url, type Bytes } from "../util"
import { certificatePublicKey, derChildren, derContent, derOidString, derRead, parseCertificateSummary } from "./asn1"
import { OID_RSA_ENCRYPTION, type RsaJwk } from "./rsa"

export class Pkcs12Error extends Error {
  constructor(message: string) {
    super(message)
    this.name = "Pkcs12Error"
  }
}

export class Pkcs12PasswordError extends Pkcs12Error {
  constructor(message = "incorrect PKCS#12 password") {
    super(message)
    this.name = "Pkcs12PasswordError"
  }
}

export interface ParsedPkcs12 {
  certificateDer: Bytes
  chain: Bytes[]
  jwk: RsaJwk
  commonName: string
  serialHex: string
  notAfter: Date | null
}

const PY_PARSE_P12 = `
import base64, ctypes, json

p12_bytes = base64.b64decode(P12_B64)
password = P12_PASS.encode("utf-8")

ssl = ctypes.CDLL(None)
P = ctypes.c_void_p

if hasattr(ssl, "OSSL_PROVIDER_load"):
    ssl.OSSL_PROVIDER_load.argtypes = [P, ctypes.c_char_p]
    ssl.OSSL_PROVIDER_load.restype = P
    ssl.OSSL_PROVIDER_load(None, b"default")
    ssl.OSSL_PROVIDER_load(None, b"legacy")

ssl.d2i_PKCS12.argtypes = [P, ctypes.POINTER(P), ctypes.c_long]
ssl.d2i_PKCS12.restype = P
ssl.PKCS12_parse.argtypes = [P, ctypes.c_char_p, ctypes.POINTER(P), ctypes.POINTER(P), ctypes.POINTER(P)]
ssl.PKCS12_parse.restype = ctypes.c_int
ssl.PKCS12_free.argtypes = [P]
ssl.EVP_PKEY_free.argtypes = [P]
ssl.X509_free.argtypes = [P]
ssl.i2d_X509.argtypes = [P, ctypes.POINTER(P)]
ssl.i2d_X509.restype = ctypes.c_int
ssl.i2d_PrivateKey.argtypes = [P, ctypes.POINTER(P)]
ssl.i2d_PrivateKey.restype = ctypes.c_int
ssl.ERR_get_error.restype = ctypes.c_ulong
ssl.ERR_error_string_n.argtypes = [ctypes.c_ulong, ctypes.c_char_p, ctypes.c_size_t]

sk_num = getattr(ssl, "OPENSSL_sk_num", None) or getattr(ssl, "sk_num", None)
sk_value = getattr(ssl, "OPENSSL_sk_value", None) or getattr(ssl, "sk_value", None)
sk_free = getattr(ssl, "OPENSSL_sk_free", None) or getattr(ssl, "sk_free", None)
if sk_num:
    sk_num.argtypes = [P]
    sk_num.restype = ctypes.c_int
if sk_value:
    sk_value.argtypes = [P, ctypes.c_int]
    sk_value.restype = P
if sk_free:
    sk_free.argtypes = [P]

def last_err():
    code = ssl.ERR_get_error()
    if not code:
        return "unknown OpenSSL error"
    buf = ctypes.create_string_buffer(256)
    ssl.ERR_error_string_n(code, buf, 256)
    return buf.value.decode("utf-8", "replace")

def x509_der(x):
    n = ssl.i2d_X509(x, None)
    if n <= 0:
        return b""
    out = ctypes.create_string_buffer(n)
    p = P(ctypes.addressof(out))
    ssl.i2d_X509(x, ctypes.byref(p))
    return out.raw

def pkey_der(k):
    n = ssl.i2d_PrivateKey(k, None)
    if n <= 0:
        return b""
    out = ctypes.create_string_buffer(n)
    p = P(ctypes.addressof(out))
    ssl.i2d_PrivateKey(k, ctypes.byref(p))
    return out.raw

# Clear any stale OpenSSL errors on this thread.
while ssl.ERR_get_error():
    pass

buf = ctypes.create_string_buffer(p12_bytes, len(p12_bytes))
ptr = P(ctypes.addressof(buf))
p12 = ssl.d2i_PKCS12(None, ctypes.byref(ptr), len(p12_bytes))
if not p12:
    print("P12OUT " + json.dumps({"ok": False, "kind": "format", "error": last_err()}))
else:
    pkey = P()
    cert = P()
    ca = P()
    rc = ssl.PKCS12_parse(p12, password, ctypes.byref(pkey), ctypes.byref(cert), ctypes.byref(ca))
    if rc != 1:
        err = last_err()
        kind = "password" if ("mac verify" in err.lower() or "bad decrypt" in err.lower() or "pkcs12_parse" in err.lower()) else "parse"
        print("P12OUT " + json.dumps({"ok": False, "kind": kind, "error": err}))
    elif not pkey.value or not cert.value:
        print("P12OUT " + json.dumps({"ok": False, "kind": "missing", "error": "PKCS#12 missing certificate or private key"}))
    else:
        cert_b = x509_der(cert)
        key_b = pkey_der(pkey)
        chain_b = []
        if ca.value and sk_num and sk_value:
            for i in range(sk_num(ca)):
                item = sk_value(ca, i)
                if item:
                    b = x509_der(item)
                    if b:
                        chain_b.append(base64.b64encode(b).decode("ascii"))
                    ssl.X509_free(item)
            if sk_free:
                sk_free(ca)
        print("P12OUT " + json.dumps({
            "ok": True,
            "cert": base64.b64encode(cert_b).decode("ascii"),
            "key": base64.b64encode(key_b).decode("ascii"),
            "chain": chain_b,
        }))
    if pkey.value:
        ssl.EVP_PKEY_free(pkey)
    if cert.value:
        ssl.X509_free(cert)
    ssl.PKCS12_free(p12)
`

function trimLeadingZero(bytes: Bytes): Bytes {
  return bytes.length > 1 && bytes[0] === 0 ? bytes.subarray(1) : bytes
}

/**
 * Decodes either PKCS#1 `RSAPrivateKey` or PKCS#8 `PrivateKeyInfo` (wrapping PKCS#1) into `RsaJwk`.
 */
export function rsaPrivateKeyDerToJwk(der: Bytes): RsaJwk {
  const root = derRead(der)
  if (root.tag !== 0x30) throw new Pkcs12Error("private key is not a DER SEQUENCE")
  let fields = derChildren(der, root)
  // PKCS#8 PrivateKeyInfo: SEQUENCE { INTEGER(0), SEQUENCE(algId), OCTET STRING(privateKey) }
  if (fields.length >= 3 && fields[0].tag === 0x02 && fields[1].tag === 0x30 && fields[2].tag === 0x04) {
    const algOid = derChildren(der, fields[1])[0]
    if (algOid === undefined || algOid.tag !== 0x06 || derOidString(der, algOid) !== OID_RSA_ENCRYPTION) {
      throw new Pkcs12Error("only RSA private keys are supported")
    }
    const inner = derContent(der, fields[2])
    const innerRoot = derRead(inner)
    if (innerRoot.tag !== 0x30) throw new Pkcs12Error("inner RSA private key is not a SEQUENCE")
    const innerFields = derChildren(inner, innerRoot)
    return pkcs1FieldsToJwk(inner, innerFields)
  }
  return pkcs1FieldsToJwk(der, fields)
}

function pkcs1FieldsToJwk(der: Bytes, fields: ReturnType<typeof derChildren>): RsaJwk {
  // RSAPrivateKey ::= SEQUENCE { version, n, e, d, p, q, dp, dq, qi }
  if (fields.length < 9 || !fields.slice(0, 9).every(f => f.tag === 0x02)) {
    throw new Pkcs12Error("unsupported private key format (expected RSA)")
  }
  const b64u = (index: number) => toBase64Url(trimLeadingZero(derContent(der, fields[index])))
  return {
    kty: "RSA",
    n: b64u(1),
    e: b64u(2),
    d: b64u(3),
    p: b64u(4),
    q: b64u(5),
    dp: b64u(6),
    dq: b64u(7),
    qi: b64u(8),
  }
}

/** Parses a PKCS#12 (`.p12`) archive into leaf certificate, chain, RSA JWK, and metadata. */
export async function parsePkcs12(p12Bytes: Bytes, password: string): Promise<ParsedPkcs12> {
  const script = `P12_B64 = ${JSON.stringify(toBase64(p12Bytes))}\nP12_PASS = ${JSON.stringify(password)}\n${PY_PARSE_P12}`
  const res = await runPython(script)
  const line = res.output.split("\n").find(l => l.startsWith("P12OUT "))
  if (line === undefined) {
    throw new Pkcs12Error(res.output.trim() || `Python exited with ${res.exitCode}`)
  }
  const payload = JSON.parse(line.slice(7)) as
    | { ok: true, cert: string, key: string, chain: string[] }
    | { ok: false, kind: string, error: string }
  if (!payload.ok) {
    if (payload.kind === "password") throw new Pkcs12PasswordError(payload.error)
    throw new Pkcs12Error(payload.error)
  }

  const certificateDer = fromBase64(payload.cert)
  const keyDer = fromBase64(payload.key)
  const chain = payload.chain.map(fromBase64)
  const jwk = rsaPrivateKeyDerToJwk(keyDer)

  // Verify the certificate is RSA and matches the private key's modulus.
  const pub = certificatePublicKey(certificateDer)
  const jwkModulus = BigInt("0x" + Array.from(fromBase64(jwk.n.replace(/-/g, "+").replace(/_/g, "/"))).map(b => b.toString(16).padStart(2, "0")).join(""))
  if (pub.modulus !== jwkModulus) {
    throw new Pkcs12Error("certificate public key does not match private key")
  }

  const summary = parseCertificateSummary(certificateDer)
  return {
    certificateDer,
    chain,
    jwk,
    commonName: summary.commonName,
    serialHex: summary.serialHex,
    notAfter: summary.notAfter,
  }
}
