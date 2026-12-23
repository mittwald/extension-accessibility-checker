const HOSTNAME_PATTERN =
  /^(?=.{1,253}$)([a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])$/;

/**
 * Whether the value is nothing but a fully qualified hostname, so neither an IP
 * address nor a single label like "localhost". Umlaut domains are accepted.
 */
export function isHostname(value: string): boolean {
  if (/[\s/\\?#@:%]/.test(value)) {
    return false;
  }
  try {
    return HOSTNAME_PATTERN.test(new URL(`https://${value}`).hostname);
  } catch {
    return false;
  }
}
