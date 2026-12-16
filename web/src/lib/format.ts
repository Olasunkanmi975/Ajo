export const STROOPS_PER_XLM = 10_000_000n;
export const MAX_MEMBERS = 30;
export const MIN_MEMBERS = 2;

/**
 * Format stroops (7 decimals) as human-readable XLM with up to 2 decimal places.
 * Never returns raw stroops.
 */
export function formatXlm(stroops: bigint): string {
  const negative = stroops < 0n;
  const abs = negative ? -stroops : stroops;
  // Round to nearest 0.01 XLM (100_000 stroops = 0.01 XLM).
  const scaled = (abs + 50_000n) / 100_000n;
  const whole = scaled / 100n;
  const cents = scaled % 100n;

  const wholeStr = whole.toLocaleString('en-US');
  const sign = negative ? '-' : '';

  if (cents === 0n) {
    return `${sign}${wholeStr} XLM`;
  }
  const fracStr = cents.toString().padStart(2, '0').replace(/0$/, '');
  return `${sign}${wholeStr}.${fracStr} XLM`;
}

/**
 * Parse a decimal XLM string (e.g. "10", "2.5", "0.25") into stroops (7 decimals)
 * without floating-point precision loss.
 */
export function parseXlmToStroops(raw: string): bigint | null {
  const trimmed = raw.trim();
  if (!/^\d+(\.\d{1,7})?$/.test(trimmed)) {
    return null;
  }
  const [wholePart, fracPart = ''] = trimmed.split('.');
  const paddedFrac = fracPart.padEnd(7, '0');
  try {
    return BigInt(wholePart) * STROOPS_PER_XLM + BigInt(paddedFrac);
  } catch {
    return null;
  }
}

export function shortenAddress(address: string, head = 5, tail = 5): string {
  if (address.length <= head + tail + 3) {
    return address;
  }
  return `${address.slice(0, head)}…${address.slice(-tail)}`;
}

export function formatDuration(totalSeconds: number | bigint): string {
  const secs = typeof totalSeconds === 'bigint' ? Number(totalSeconds) : Math.floor(totalSeconds);
  if (secs <= 0) return '0s';

  const days = Math.floor(secs / 86_400);
  const hours = Math.floor((secs % 86_400) / 3_600);
  const minutes = Math.floor((secs % 3_600) / 60);
  const seconds = secs % 60;

  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0) parts.push(`${minutes}m`);
  if (seconds > 0 && days === 0) parts.push(`${seconds}s`);
  return parts.join(' ');
}

export function formatCountdown(targetUnixSecs: bigint, nowUnixSecs: number): string {
  const diff = Number(targetUnixSecs) - nowUnixSecs;
  if (diff <= 0) return 'Reached';
  return formatDuration(diff);
}
