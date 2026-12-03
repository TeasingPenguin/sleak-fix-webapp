/**
 * Works out which address a request came from, for the rate limits.
 *
 * Every proxy on the way in adds the address it saw to the end of
 * `X-Forwarded-For`, after anything the visitor put there themselves. So the
 * last entry is the one a proxy vouches for, and the earlier ones are whatever
 * the visitor chose to send: reading the first would let anyone dodge a limit
 * by inventing a new address for each request. (Seen through a Cloudflare
 * tunnel: sending `1.2.3.4` arrives as `1.2.3.4,<their real address>`.)
 *
 * With no proxy in front, Next.js fills the header in from the connection
 * itself, but only when the visitor didn't send one. That's one more reason the
 * app should only face the internet from behind a proxy or tunnel.
 */
export function forwardedAddress(header: string | null | undefined): string | null {
  if (!header) return null;
  const entries = header
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  return entries.at(-1) ?? null;
}

/**
 * What a limit should count an address as.
 *
 * An IPv4 address is one visitor, near enough. An IPv6 address isn't: every
 * home line and every rented server is handed at least a /64, which is
 * eighteen million million million addresses, and can use a new one for each
 * request. Counting those separately would make every per-address limit
 * something to walk straight round. So an IPv6 address is counted as its /64,
 * the part that says whose line it is, and an IPv4 address written the IPv6
 * way (`::ffff:1.2.3.4`) as the IPv4 address it is.
 */
export function addressBucket(address: string): string {
  let text = address.trim().toLowerCase();
  // `[2001:db8::1]:443` and `1.2.3.4:443`: drop the brackets and the port.
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(text);
  if (bracketed) text = bracketed[1];
  else if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(text)) text = text.slice(0, text.lastIndexOf(":"));
  // A zone (`fe80::1%eth0`) only means something on the machine that wrote it.
  text = text.split("%")[0];
  if (!text.includes(":")) return text;

  const mapped = /^(?:0*:)*:?(?:ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/.exec(text);
  if (mapped) return mapped[1];

  // Write the address out in full, so the same line always comes out the same.
  const halves = text.split("::");
  if (halves.length > 2) return text;
  const [head, tail] = halves as [string, string | undefined];
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  if (groups.length !== 8 || !groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return text;
  return `${groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ""))
    .join(":")}::/64`;
}
