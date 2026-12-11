/** The core says how long to wait and how many tries are left in its message ("Wait 30 seconds before the next try. Tries left: 2."). */
export function readWait(message: string): { seconds: number; left: number | null } | null {
  const s = /Wait (\d+) seconds?/.exec(message);
  if (!s) return null;
  const l = /Tries left: (\d+)/.exec(message);
  return { seconds: Number(s[1]), left: l ? Number(l[1]) : null };
}
