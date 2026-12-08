/**
 * The destinations Yam does not send to, and the person's switch over them
 * (Yam 0.2.13, the deny list's first entry). Moved here from the HTTP adapter
 * so the broker's decision point reads the same list the adapter enforces.
 */
import { BlockList, isIP } from "node:net";

/**
 * Link-local addresses, and the cloud metadata services that live on them.
 *
 * A request file, a flow, and an agent driving `yam surface request` can all
 * name any URL, and `http://169.254.169.254/` is where AWS, Azure and GCP hand
 * an instance its credentials to whoever asks from inside it; `fd00:ec2::254`
 * is AWS's IPv6 address for the same service, and `metadata.google.internal`
 * is GCP's name for it. Yam running on a CI runner or a cloud workstation
 * would fetch those for anybody who could write a request. Nothing Yam tests
 * lives there.
 *
 * The list stopped at the link-local ranges and one AWS address, and cloud
 * platforms put the same kind of service elsewhere too:
 *
 * - `fd00:ec2::/64`, the whole AWS range rather than its one address: EKS Pod
 *   Identity answers credentials on `fd00:ec2::23`, next to IMDS on `::254`.
 * - `100.100.100.200`, Alibaba Cloud's metadata service, inside the carrier-
 *   grade NAT range, which is not refused as a whole: it is ordinary address
 *   space on some private networks.
 * - `168.63.129.16`, Azure's WireServer, which hands a VM its extension
 *   configuration and, with it, secrets.
 * - `64:ff9b::/96`, the NAT64 prefix, which is not refused but unwrapped: on
 *   an IPv6-only network `64:ff9b::a9fe:a9fe` is `169.254.169.254` through the
 *   translator, and it is judged as the address it carries.
 *
 * Loopback and the private ranges are deliberately *not* here: the application
 * on `localhost:3000` and the staging service on `10.0.4.12` are the main
 * thing Yam tests, and refusing them would refuse Yam's own job.
 */
const LINK_LOCAL = new BlockList();
LINK_LOCAL.addSubnet("169.254.0.0", 16, "ipv4");
LINK_LOCAL.addSubnet("fe80::", 10, "ipv6");
const METADATA_ADDRESSES = new BlockList();
METADATA_ADDRESSES.addSubnet("fd00:ec2::", 64, "ipv6");
METADATA_ADDRESSES.addAddress("100.100.100.200", "ipv4");
METADATA_ADDRESSES.addAddress("168.63.129.16", "ipv4");
const METADATA_HOSTNAMES = new Set(["metadata.google.internal"]);
const NAT64 = new BlockList();
NAT64.addSubnet("64:ff9b::", 96, "ipv6");


/**
 * Why a hostname or address is refused, or `undefined` when it is not.
 *
 * `BlockList` matches an IPv4-mapped IPv6 address against the IPv4 subnet, so
 * `[::ffff:169.254.169.254]` is refused with the address it spells; and the
 * URL parser has already turned `0xA9FEA9FE` and its friends into dotted form
 * before this sees them. A NAT64 address is judged by the IPv4 address in its
 * last 32 bits.
 */
export function refusedDestination(hostname: string): string | undefined {
  const bare = hostname
    .replace(/^\[|\]$/g, "")
    .replace(/%.*$/, "")
    .replace(/\.$/, "")
    .toLowerCase();
  if (METADATA_HOSTNAMES.has(bare)) return `${bare} is a cloud metadata service`;
  const family = isIP(bare);
  if (family === 0) return undefined;
  const type = family === 4 ? "ipv4" : "ipv6";
  if (type === "ipv6" && NAT64.check(bare, "ipv6")) {
    const embedded = embeddedIpv4(bare);
    const refused = embedded === undefined ? undefined : refusedDestination(embedded);
    return refused === undefined ? undefined : `${bare} is NAT64 for ${embedded}, and ${refused}`;
  }
  if (LINK_LOCAL.check(bare, type)) return `${bare} is a link-local address, where cloud metadata services live`;
  if (METADATA_ADDRESSES.check(bare, type)) return `${bare} is a cloud metadata or platform service address`;
  return undefined;
}

/**
 * The IPv4 address in the last 32 bits of an IPv6 address, dotted.
 *
 * `address` has already passed `isIP` as IPv6, so it is well formed: at most
 * one `::`, and a dotted tail only in the last position.
 */
function embeddedIpv4(address: string): string | undefined {
  // A dotted tail (`64:ff9b::169.254.169.254`) is already the answer's spelling.
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(address);
  if (dotted !== null) return dotted[1];
  const [before = "", after] = address.split("::");
  const head = before === "" ? [] : before.split(":");
  const tail = after === undefined || after === "" ? [] : after.split(":");
  const groups = [...head, ...Array<string>(Math.max(0, 8 - head.length - tail.length)).fill("0"), ...tail];
  const high = parseInt(groups[6] ?? "", 16);
  const low = parseInt(groups[7] ?? "", 16);
  if (groups.length !== 8 || Number.isNaN(high) || Number.isNaN(low)) return undefined;
  return `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`;
}


/**
 * Whether the person turned the deny list's "cloud metadata and link-local
 * addresses" entry off on Access (Yam 0.2.13). The broker installs the reader;
 * anywhere else nothing allows them.
 */
let personAllowsLinkLocal: () => boolean = () => false;

/** Install the reader of the person's switch (the broker, from its policy). */
export function allowLinkLocalWhen(reader: () => boolean): void {
  personAllowsLinkLocal = reader;
}

/** What the person's switch says now. */
export function linkLocalAllowedByPerson(): boolean {
  try {
    return personAllowsLinkLocal();
  } catch {
    return false;
  }
}
