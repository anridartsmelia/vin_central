import { createPrivateKey, KeyObject, sign } from 'crypto';
import { ROLE_SCOPES } from './access';
import type { PolicyRole } from './access';

/**
 * The signer of the identity assertion Nest sends to the Python app in X-Platform-Identity
 * (docs/contracts/identity-assertion.md section 2): ES256 (ECDSA P-256 with SHA-256, the raw 64-byte R||S signature of JWS, not DER),
 * a 60 second life, one assertion per request, never cached.
 *
 * Node's crypto is used directly (no library): the contract fixes the exact header {alg, typ, kid} and the exact claim set, and the
 * verifier refuses anything else, so nothing is added on the way.
 */
export const ASSERTION_ISSUER = 'vin-nest';
export const ASSERTION_AUDIENCE = 'vin-models';
export const ASSERTION_LIFETIME_S = 60;

/** A key id as the contract writes it (identity-assertion.md section 2.3). */
export const KID_PATTERN = /^[a-z0-9][a-z0-9._-]{2,31}$/;

export interface AssertionUser {
  id: number | string;
  email: string;
  role: string;
}

const b64u = (b: Buffer | string): string => Buffer.from(b).toString('base64url');

export class AssertionSigner {
  private readonly key: KeyObject;
  readonly kid: string;

  /**
   * @param privateKeyB64 base64, one line, of a PKCS8 PEM EC P-256 private key (ASSERTION_PRIVATE_KEY)
   * @param kid           the key id Nest signs with (ASSERTION_KID); it must match the one Python trusts
   * Throws with a message that names the key and the rule, never a value.
   */
  constructor(privateKeyB64: string, kid: string) {
    if (!KID_PATTERN.test(kid)) {
      throw new Error('ASSERTION_KID is not a valid key id (lowercase letters, digits, dot, dash, underscore; 3 to 32 characters, starting with a letter or digit).');
    }
    let pem: string;
    try {
      pem = Buffer.from(privateKeyB64.trim(), 'base64').toString('utf8');
    } catch {
      throw new Error('ASSERTION_PRIVATE_KEY is not base64.');
    }
    if (!/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(pem)) {
      throw new Error('ASSERTION_PRIVATE_KEY is not the base64 of a PEM private key (one line, base64 of the whole PEM file).');
    }
    let key: KeyObject;
    try {
      key = createPrivateKey({ key: pem, format: 'pem' });
    } catch {
      throw new Error('ASSERTION_PRIVATE_KEY could not be read as a PEM private key.');
    }
    if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
      throw new Error('ASSERTION_PRIVATE_KEY must be an EC key on the P-256 curve (prime256v1), the curve ES256 needs.');
    }
    this.key = key;
    this.kid = kid;
  }

  /**
   * One compact JWS for one request. `rid` is the request id of this request (the verifier compares it with X-Request-Id).
   * `now` is for tests (seconds since the epoch).
   */
  sign(user: AssertionUser, rid: string, now: number = Math.floor(Date.now() / 1000)): string {
    const role = user.role as PolicyRole;
    const scopes = ROLE_SCOPES[role];
    if (!scopes) throw new Error(`no assertion for role "${String(user.role)}"`);
    const header = { alg: 'ES256', typ: 'JWT', kid: this.kid };
    const claims = {
      iss: ASSERTION_ISSUER,
      aud: ASSERTION_AUDIENCE,
      sub: String(user.id),
      email: user.email,
      role,
      scopes: [...scopes],
      rid,
      iat: now,
      exp: now + ASSERTION_LIFETIME_S,
      kid: this.kid,
    };
    const input = `${b64u(JSON.stringify(header))}.${b64u(JSON.stringify(claims))}`;
    const sig = sign('sha256', Buffer.from(input), { key: this.key, dsaEncoding: 'ieee-p1363' });
    return `${input}.${b64u(sig)}`;
  }
}

/** The signer for the environment, or null when no key is configured. A key that is set but malformed throws. */
export function signerFromEnv(get: (key: string) => string | undefined): AssertionSigner | null {
  const key = (get('ASSERTION_PRIVATE_KEY') ?? '').trim();
  const kid = (get('ASSERTION_KID') ?? '').trim();
  if (!key && !kid) return null;
  if (!key) throw new Error('ASSERTION_KID is set but ASSERTION_PRIVATE_KEY is empty.');
  if (!kid) throw new Error('ASSERTION_PRIVATE_KEY is set but ASSERTION_KID is empty.');
  return new AssertionSigner(key, kid);
}
