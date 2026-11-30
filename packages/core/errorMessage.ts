/**
 * The words to show someone for a failed call. The backend throws `ConvexError("…")`, whose text
 * arrives as the error's `data` — the only part that survives on production, where Convex replaces
 * every other error's message with "Server Error". Older wrapped messages ("… Uncaught Error: …",
 * as dev sends them) are unwrapped too; Convex's bare wrapper becomes `fallback`.
 */
export function errorMessage(e: unknown, fallback = "Something went wrong. Try again."): string {
  const data = e && typeof e === "object" && "data" in e ? (e as { data: unknown }).data : undefined;
  if (typeof data === "string" && data.trim()) return data.trim();
  const msg = e instanceof Error ? e.message : typeof e === "string" ? e : "";
  const wrapped = /Uncaught (?:Convex)?Error:\s*(.+?)(?:\n|$)/.exec(msg);
  if (wrapped) return wrapped[1].trim();
  if (!msg.trim() || /\[CONVEX |\[Request ID|Server Error/.test(msg)) return fallback;
  return msg.split("\n")[0].trim();
}
