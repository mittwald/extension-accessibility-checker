import axios from "axios";
import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { isHostname } from "./hostname.js";

const TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 5;
const MAX_CONTENT_LENGTH = 5 * 1024 * 1024;

const nonPublicIPv4 = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  nonPublicIPv4.addSubnet(network, prefix, "ipv4");
}

const globalIPv6 = new BlockList();
globalIPv6.addSubnet("2000::", 3, "ipv6");

// Special purpose and IPv4 embedding ranges inside of 2000::/3
const nonPublicIPv6 = new BlockList();
nonPublicIPv6.addSubnet("2001::", 23, "ipv6");
nonPublicIPv6.addSubnet("2001:db8::", 32, "ipv6");
nonPublicIPv6.addSubnet("2002::", 16, "ipv6");
nonPublicIPv6.addSubnet("3fff::", 20, "ipv6");

export function isPublicAddress(address: string): boolean {
  switch (isIP(address)) {
    case 4:
      return !nonPublicIPv4.check(address, "ipv4");
    case 6:
      return (
        globalIPv6.check(address, "ipv6") &&
        !nonPublicIPv6.check(address, "ipv6")
      );
    default:
      return false;
  }
}

function assertAllowedRedirect(href: string) {
  const { protocol, hostname, port, username, password } = new URL(href);
  if (
    protocol !== "https:" ||
    port !== "" ||
    username !== "" ||
    password !== "" ||
    // IP addresses are connected to without a DNS lookup
    isIP(hostname.replace(/^\[|\]$/g, "")) !== 0
  ) {
    throw new Error("Redirect is not allowed");
  }
}

// Runs for every connection, so the checked address is the one connected to.
async function lookupPublicAddresses(hostname: string) {
  const addresses = await lookup(hostname, { all: true });
  if (!addresses.every(({ address }) => isPublicAddress(address))) {
    throw new Error("Host does not resolve to a public address");
  }
  return addresses.map(({ address, family }) => ({
    address,
    family: family === 6 ? (6 as const) : (4 as const),
  }));
}

/** Fetches a page over HTTPS, but only from hosts on the public internet. */
export async function fetchPublicPage(hostname: string): Promise<string> {
  if (!isHostname(hostname)) {
    throw new Error("Invalid hostname");
  }

  const response = await axios.get<string>(`https://${hostname}`, {
    adapter: "http",
    responseType: "text",
    proxy: false,
    timeout: TIMEOUT_MS,
    signal: AbortSignal.timeout(TIMEOUT_MS),
    maxContentLength: MAX_CONTENT_LENGTH,
    maxRedirects: MAX_REDIRECTS,
    beforeRedirect: ({ href }) => assertAllowedRedirect(href),
    lookup: async (
      host: string,
    ): Promise<[Awaited<ReturnType<typeof lookupPublicAddresses>>]> => [
      await lookupPublicAddresses(host),
    ],
  });
  return response.data;
}
