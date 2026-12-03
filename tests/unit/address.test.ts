import { describe, expect, it } from "vitest";
import { addressBucket, forwardedAddress } from "@/server/address";

describe("which address a request came from", () => {
  it("reads a single address as it is", () => {
    expect(forwardedAddress("203.0.113.7")).toBe("203.0.113.7");
    expect(forwardedAddress("  203.0.113.7  ")).toBe("203.0.113.7");
    expect(forwardedAddress("2001:db8::1")).toBe("2001:db8::1");
  });

  it("trusts the last entry, which the proxy added, not ones the visitor sent", () => {
    // What arrives through a Cloudflare tunnel when the visitor sends `X-Forwarded-For: 1.2.3.4`.
    expect(forwardedAddress("1.2.3.4,203.0.113.7")).toBe("203.0.113.7");
    expect(forwardedAddress("1.2.3.4, 5.6.7.8, 203.0.113.7")).toBe("203.0.113.7");
  });

  it("gives the same answer however many made-up addresses come first", () => {
    const real = "203.0.113.7";
    const seen = new Set(["", "1.1.1.1,", "9.9.9.9, 8.8.8.8,", "not an address,"].map((prefix) => forwardedAddress(`${prefix}${real}`)));
    expect([...seen]).toEqual([real]);
  });

  it("ignores empty entries", () => {
    expect(forwardedAddress("203.0.113.7, ")).toBe("203.0.113.7");
    expect(forwardedAddress("203.0.113.7,,")).toBe("203.0.113.7");
  });

  it("has no answer when the header is missing or blank", () => {
    expect(forwardedAddress(null)).toBeNull();
    expect(forwardedAddress(undefined)).toBeNull();
    expect(forwardedAddress("")).toBeNull();
    expect(forwardedAddress(" , ")).toBeNull();
  });
});

describe("what a limit counts an address as", () => {
  it("counts an IPv4 address as itself", () => {
    expect(addressBucket("203.0.113.7")).toBe("203.0.113.7");
    expect(addressBucket("  203.0.113.7 ")).toBe("203.0.113.7");
    expect(addressBucket("203.0.113.7:51324")).toBe("203.0.113.7");
  });

  it("counts every IPv6 address on one line as the same visitor", () => {
    // One home connection can use any of these, a new one for each request if it likes.
    const sameLine = ["2001:db8:abcd:12::1", "2001:db8:abcd:12:ffff:ffff:ffff:ffff", "2001:0db8:abcd:0012:1234:5678:9abc:def0", "2001:DB8:ABCD:12::dead:beef", "[2001:db8:abcd:12::1]:443", "2001:db8:abcd:12::1%eth0"];
    for (const address of sameLine) expect(addressBucket(address), address).toBe("2001:db8:abcd:12::/64");
    // A different line is a different visitor.
    expect(addressBucket("2001:db8:abcd:13::1")).toBe("2001:db8:abcd:13::/64");
    expect(addressBucket("::1")).toBe("0:0:0:0::/64");
    expect(addressBucket("fe80::1ff:fe23:4567:890a")).toBe("fe80:0:0:0::/64");
  });

  it("reads an IPv4 address written the IPv6 way as the IPv4 address it is", () => {
    expect(addressBucket("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(addressBucket("0:0:0:0:0:ffff:203.0.113.7")).toBe("203.0.113.7");
  });

  it("leaves anything it can't read as it came, so it is still counted as one thing", () => {
    for (const odd of ["unknown", "not:an:address", "2001:db8::1::2", "12345::1"]) expect(addressBucket(odd)).toBe(odd);
  });
});
