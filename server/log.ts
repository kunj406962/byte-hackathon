/** One JSON object per line. Never log tokens, names or addresses. */
export function log(
  level: "info" | "warn" | "error",
  event: string,
  fields: Record<string, unknown> = {},
) {
  if (process.env.LOG_LEVEL === "silent") return
  process.stdout.write(
    `${JSON.stringify({ at: new Date().toISOString(), level, event, ...fields })}\n`,
  )
}
