import { describe, expect, it } from "vitest";
import {
  deriveAdDomain,
  ldapEscape,
  ntlmDomainControllerUrl,
  parseBearerToken,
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
