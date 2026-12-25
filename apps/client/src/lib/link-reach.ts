/** Who a link to an address can reach, when that is not everyone. */
export type LinkReach = "computer" | "network";

const LOOPBACK = /^(localhost|.+\.localhost|127(\.\d+){3}|\[::1\])$/;

/**
 * Addresses no router carries off its own network: the private and link-local
 * IPv4 ranges, Tailscale's own (100.64.0.0/10), and their IPv6 counterparts.
 */
const PRIVATE_IP =
  /^(10(\.\d+){3}|192\.168(\.\d+){2}|172\.(1[6-9]|2\d|3[01])(\.\d+){2}|169\.254(\.\d+){2}|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])(\.\d+){2}|\[(f[cd]|fe[89ab])[\da-f]*:.*\])$/;

/** Names only a home or office network resolves; one with no dot is one too. */
const LOCAL_NAME = /^[^.[\]]+$|\.(local|lan|home|internal|home\.arpa)$/;

/**
 * How far a link that starts with `origin` gets; null when nothing about the
 * address says it stops short of the internet.
 */
export function linkReach(origin: string): LinkReach | null {
  if (!URL.canParse(origin)) return null;
  const { hostname } = new URL(origin);
  if (LOOPBACK.test(hostname)) return "computer";
  if (PRIVATE_IP.test(hostname) || LOCAL_NAME.test(hostname)) return "network";
  return null;
}
