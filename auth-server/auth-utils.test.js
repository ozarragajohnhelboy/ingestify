import { describe, expect, it, vi } from "vitest";
import {
  clientIpFromRequest,
  deriveAdDomain,
  isInternalClient,
  ldapEscape,
  normalizeIpv4,
  ntlmDomainControllerUrl,
  parseBearerToken,
  parseCidrList,
  parseCorsOrigins,
  refreshGraceExceeded,
  resolveLoginUserDn,
  userFromJwtPayload,
} from "./auth-utils.js";

describe("deriveAdDomain", () => {
  it("derives NetBIOS domain from base DN", () => {
    expect(deriveAdDomain("DC=ad,DC=one-nds,DC=net")).toBe("ONE-NDS");
  });

  it("falls back when DN is too short", () => {
    expect(deriveAdDomain("DC=only")).toBe("ONE-NDS");
  });

  it("falls back when DN has no DC components", () => {
    expect(deriveAdDomain("OU=Users,O=Example")).toBe("ONE-NDS");
    expect(deriveAdDomain("")).toBe("ONE-NDS");
  });
});

describe("ntlmDomainControllerUrl", () => {
  it("appends base DN when ldap url has no path", () => {
    expect(ntlmDomainControllerUrl("ldap://dc.test:389", "DC=test,DC=local")).toBe(
      "ldap://dc.test:389/DC=test,DC=local"
    );
  });

  it("keeps existing ldap path", () => {
    expect(ntlmDomainControllerUrl("ldap://dc.test:389/DC=test,DC=local", "DC=test,DC=local")).toBe(
      "ldap://dc.test:389/DC=test,DC=local"
    );
  });

  it("appends base DN when ldap url ends with slash only", () => {
    expect(ntlmDomainControllerUrl("ldap://dc.test:389/", "DC=test,DC=local")).toBe(
      "ldap://dc.test:389/DC=test,DC=local"
    );
  });

  it("handles nullish ldap url", () => {
    expect(ntlmDomainControllerUrl(null, "DC=test,DC=local")).toBe("/DC=test,DC=local");
    expect(ntlmDomainControllerUrl(undefined, "DC=test,DC=local")).toBe("/DC=test,DC=local");
  });
});

describe("ldapEscape", () => {
  it("escapes RFC 4515 special characters", () => {
    expect(ldapEscape('user*(test)\\')).toBe("user\\2a\\28test\\29\\5c");
  });

  it("escapes null bytes", () => {
    expect(ldapEscape("a\0b")).toBe("a\\00b");
  });
});

describe("parseCorsOrigins", () => {
  it("splits and trims origins", () => {
    expect(parseCorsOrigins("http://a, http://b ")).toEqual(["http://a", "http://b"]);
  });

  it("returns empty list for blank input", () => {
    expect(parseCorsOrigins("")).toEqual([]);
    expect(parseCorsOrigins(null)).toEqual([]);
    expect(parseCorsOrigins(" , , ")).toEqual([]);
  });
});

describe("parseBearerToken", () => {
  it("extracts bearer token", () => {
    expect(parseBearerToken("Bearer abc.def")).toBe("abc.def");
  });

  it("returns null for missing header", () => {
    expect(parseBearerToken("")).toBeNull();
    expect(parseBearerToken("Token abc")).toBeNull();
    expect(parseBearerToken(null)).toBeNull();
  });
});

describe("resolveLoginUserDn", () => {
  it("keeps UPN usernames", () => {
    expect(resolveLoginUserDn("user@test.local", "dc.test.local")).toBe("user@test.local");
  });

  it("builds UPN from AD_BASE_DN when DC is an IP", () => {
    expect(resolveLoginUserDn("jdoe", "192.168.0.5", "DC=ad,DC=one-nds,DC=net")).toBe(
      "jdoe@ad.one-nds.net",
    );
  });

  it("builds UPN from hostname when base DN is missing", () => {
    expect(resolveLoginUserDn("jdoe", "dc.test.local")).toBe("jdoe@test.local");
  });

  it("returns the bare name when neither base DN nor hostname yields a suffix", () => {
    expect(resolveLoginUserDn("jdoe", "192.168.0.5")).toBe("jdoe");
    expect(resolveLoginUserDn("jdoe", null)).toBe("jdoe");
  });
});

describe("userFromJwtPayload", () => {
  it("fills defaults for optional fields", () => {
    expect(userFromJwtPayload({ username: "jdoe" })).toEqual({
      username: "jdoe",
      name: "jdoe",
      email: "",
    });
  });

  it("keeps provided name and email", () => {
    expect(
      userFromJwtPayload({ username: "jdoe", name: "Jane Doe", email: "jane@example.com" })
    ).toEqual({
      username: "jdoe",
      name: "Jane Doe",
      email: "jane@example.com",
    });
  });
});

describe("refreshGraceExceeded", () => {
  it("detects tokens outside grace window", () => {
    const decoded = { exp: Math.floor(Date.now() / 1000) - 1000 };
    expect(refreshGraceExceeded(decoded, 900)).toBe(true);
  });

  it("allows refresh inside grace window", () => {
    const decoded = { exp: Math.floor(Date.now() / 1000) - 60 };
    expect(refreshGraceExceeded(decoded, 900)).toBe(false);
  });
});

describe("normalizeIpv4", () => {
  it("unwraps IPv4-mapped IPv6 and loopback", () => {
    expect(normalizeIpv4("::ffff:10.1.2.3")).toBe("10.1.2.3");
    expect(normalizeIpv4("::1")).toBe("127.0.0.1");
    expect(normalizeIpv4(" 192.168.1.1 ")).toBe("192.168.1.1");
  });

  it("returns empty string for blank input", () => {
    expect(normalizeIpv4("")).toBe("");
    expect(normalizeIpv4(null)).toBe("");
  });
});

describe("clientIpFromRequest", () => {
  it("prefers X-Real-IP over X-Forwarded-For and socket", () => {
    expect(
      clientIpFromRequest({
        headers: { "x-real-ip": "10.9.8.7", "x-forwarded-for": "1.2.3.4" },
        socket: { remoteAddress: "127.0.0.1" },
      })
    ).toBe("10.9.8.7");
  });

  it("falls back to first X-Forwarded-For hop then socket", () => {
    expect(
      clientIpFromRequest({
        headers: { "x-forwarded-for": "8.8.8.8, 1.1.1.1" },
        socket: { remoteAddress: "127.0.0.1" },
      })
    ).toBe("8.8.8.8");
    expect(
      clientIpFromRequest({
        headers: {},
        socket: { remoteAddress: "::ffff:172.16.0.1" },
      })
    ).toBe("172.16.0.1");
  });
});

describe("parseCidrList", () => {
  it("parses valid CIDR entries", () => {
    const networks = parseCidrList("10.0.0.0/8, 192.168.0.0/16");
    expect(networks).toHaveLength(2);
    expect(networks[0]).toEqual(expect.objectContaining({ mask: expect.any(Number) }));
  });

  it("treats bare IPs as /32 and drops invalid entries", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const networks = parseCidrList(
      "127.0.0.1, not-an-ip, 10.0.0.0/99, 10.0.0.0/-1, 10.0.0.256/8, 1.2.3/8, 0.0.0.0/0"
    );
    expect(networks.some((n) => n.mask === 0)).toBe(true);
    expect(networks.some((n) => n.mask === 0xffffffff)).toBe(true);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("returns empty list for blank input", () => {
    expect(parseCidrList("")).toEqual([]);
    expect(parseCidrList(null)).toEqual([]);
  });
});

describe("isInternalClient", () => {
  const networks = parseCidrList("10.0.0.0/8, 192.168.0.0/16");

  it("matches addresses inside configured networks", () => {
    expect(isInternalClient("10.1.2.3", networks)).toBe(true);
    expect(isInternalClient("192.168.5.5", networks)).toBe(true);
  });

  it("rejects public addresses and empty network lists", () => {
    expect(isInternalClient("8.8.8.8", networks)).toBe(false);
    expect(isInternalClient("10.1.2.3", [])).toBe(false);
    expect(isInternalClient("not-an-ip", networks)).toBe(false);
  });
});
