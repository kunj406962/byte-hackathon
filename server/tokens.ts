import { createHmac, randomUUID, timingSafeEqual } from "node:crypto"

/** Guest identity: `<id>.<signature>`. Knowing a player's id is not enough to be them. */
export class Tokens {
  constructor(private readonly secret: string) {
    if (secret.length < 32)
      throw new Error("SESSION_SECRET must be at least 32 characters")
  }

  private sign(id: string) {
    return createHmac("sha256", this.secret).update(id).digest("base64url")
  }

  issue(id: string = randomUUID()) {
    return { id, token: `${id}.${this.sign(id)}` }
  }

  /** The player id, or null for anything not issued here. */
  verify(token: string): string | null {
    const dot = token.lastIndexOf(".")
    if (dot < 1) return null
    const id = token.slice(0, dot)
    const given = Buffer.from(token.slice(dot + 1))
    const expected = Buffer.from(this.sign(id))
    return given.length === expected.length && timingSafeEqual(given, expected)
      ? id
      : null
  }
}
