/** One database per (tenant, user): another user on the same device cannot open it by accident. */
export async function accountDbName(tenantId: string, userId: string): Promise<string> {
  const bytes = new TextEncoder().encode(`${tenantId}:${userId}`)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
  return `medicore-${hex.slice(0, 24)}`
}
