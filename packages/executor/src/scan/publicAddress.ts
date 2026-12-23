import { BlockList, isIP } from "node:net";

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
