// @vitest-environment node
import { randomUUID } from "node:crypto"

import { exportJWK, generateKeyPair, SignJWT } from "jose"
import { afterEach, expect, it, vi } from "vitest"

import { neonIdentity } from "../../server/auth"

const origin = "https://accounts.example"
afterEach(() => vi.unstubAllGlobals())

it("accepts only signed, unexpired, verified identities from the configured Neon branch", async () => {
  const { publicKey, privateKey } = await generateKeyPair("EdDSA")
  const jwk = { ...(await exportJWK(publicKey)), kid: "test", alg: "EdDSA" }
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(JSON.stringify({ keys: [jwk] }), {
          headers: { "content-type": "application/json" },
        }),
    ),
  )
  const verify = neonIdentity(`${origin}/neondb/auth`)
  const id = randomUUID()
  const token = (
    claims = {},
    issuer = origin,
    audience = origin,
    expires = "15m",
  ) =>
    new SignJWT({ role: "authenticated", emailVerified: true, ...claims })
      .setProtectedHeader({ alg: "EdDSA", kid: "test" })
      .setSubject(id)
      .setIssuer(issuer)
      .setAudience(audience)
      .setIssuedAt()
      .setExpirationTime(expires)
      .sign(privateKey)
  expect(await verify(await token())).toMatchObject({ id })
  for (const bad of [
    token({ emailVerified: false }),
    token({ banned: true }),
    token({ role: "anonymous" }),
    token({}, "https://another.example"),
    token({}, origin, "https://another.example"),
    token({}, origin, origin, "-1s"),
  ])
    await expect(verify(await bad)).rejects.toThrow()
  const valid = await token()
  const parts = valid.split(".")
  parts[1] = Buffer.from(
    JSON.stringify({ sub: randomUUID(), exp: 9999999999 }),
  ).toString("base64url")
  await expect(verify(parts.join("."))).rejects.toThrow()
})

it("requires an HTTPS provider URL", () => {
  expect(() => neonIdentity("http://accounts.example/auth")).toThrow()
})
