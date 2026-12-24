import { createRemoteJWKSet, jwtVerify } from "jose"

export interface AccountIdentity {
  id: string
  expiresAt: number
}

/** Neon branch keys and origin are configuration, never supplied by the client. */
export function neonIdentity(baseUrl: string) {
  const base = new URL(baseUrl)
  if (
    base.protocol !== "https:" ||
    base.username ||
    base.password ||
    base.search ||
    base.hash
  )
    throw new Error("NEON_AUTH_BASE_URL must be an HTTPS auth URL")
  const keys = createRemoteJWKSet(
    new URL(`${base.href.replace(/\/$/, "")}/.well-known/jwks.json`),
    { timeoutDuration: 5000 },
  )
  return async (token: string): Promise<AccountIdentity> => {
    const { payload } = await jwtVerify(token, keys, {
      algorithms: ["EdDSA"],
      issuer: base.origin,
      audience: base.origin,
      requiredClaims: ["sub", "exp", "iat"],
    })
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        payload.sub!,
      ) ||
      payload.role !== "authenticated" ||
      payload.emailVerified !== true ||
      payload.banned === true
    )
      throw new Error("A verified, active Neon account is required")
    return { id: payload.sub!, expiresAt: payload.exp! * 1000 }
  }
}
