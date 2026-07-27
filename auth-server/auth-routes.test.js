import { createRequire } from "node:module";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const jwt = require("jsonwebtoken");
const request = require("supertest");

vi.mock("express-ntlm", () => ({
  default: () => (_req, _res, next) => next(),
}));

// Patch ./users before auth-server destructures it at load time.
const users = require("./users.js");
const verifyExternalUser = vi.fn();
const recordSignIn = vi.fn().mockResolvedValue(undefined);
const isEnabled = vi.fn(() => true);
users.verifyExternalUser = verifyExternalUser;
users.recordSignIn = recordSignIn;
users.isEnabled = isEnabled;

let app;

beforeAll(() => {
  ({ app } = require("./auth-server.js"));
});

beforeEach(() => {
  verifyExternalUser.mockReset();
  recordSignIn.mockClear();
  isEnabled.mockReturnValue(true);
});

function signTestToken(payload) {
  return jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: "1h" });
}

describe("auth routes", () => {
  it("GET /health returns ok", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body.service).toBe("ingestify-auth-server");
  });

  it("GET /api/auth/mode classifies private IPs as internal", async () => {
    const res = await request(app).get("/api/auth/mode").set("X-Real-IP", "10.1.2.3");
    expect(res.status).toBe(200);
    expect(res.body.network).toBe("internal");
    expect(res.body.ntlm).toBe(true);
  });

  it("GET /api/auth/mode classifies public IPs as external", async () => {
    const res = await request(app).get("/api/auth/mode").set("X-Real-IP", "8.8.8.8");
    expect(res.status).toBe(200);
    expect(res.body.network).toBe("external");
    expect(res.body.ntlm).toBe(false);
  });

  it("POST /api/auth/login rejects missing credentials", async () => {
    const res = await request(app).post("/api/auth/login").send({ username: "jdoe" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/required/i);
  });

  it("POST /api/auth/login verifies against tbl_users only", async () => {
    verifyExternalUser.mockResolvedValue({
      status: "ok",
      user: { username: "partner", name: "Partner", email: "", source: "external" },
    });
    const res = await request(app)
      .post("/api/auth/login")
      .send({ username: "partner", password: "pw" });
    expect(res.status).toBe(200);
    expect(res.body.user.username).toBe("partner");
    expect(jwt.verify(res.body.token, process.env.JWT_SECRET).username).toBe("partner");
    expect(recordSignIn).toHaveBeenCalled();
  });

  it("POST /api/auth/login returns 401 for invalid external credentials", async () => {
    verifyExternalUser.mockResolvedValue({ status: "invalid" });
    const res = await request(app).post("/api/auth/login").send({ username: "x", password: "bad" });
    expect(res.status).toBe(401);
  });

  it("POST /api/auth/login/ad rejects clients outside the NDS network", async () => {
    const res = await request(app)
      .post("/api/auth/login/ad")
      .set("X-Real-IP", "8.8.8.8")
      .send({ username: "nds-26013", password: "pw" });
    expect(res.status).toBe(403);
  });

  it("GET /api/auth/me rejects missing token", async () => {
    const res = await request(app).get("/api/auth/me");
    expect(res.status).toBe(401);
  });

  it("GET /api/auth/me returns profile for valid token", async () => {
    const token = signTestToken({ username: "jdoe", name: "Jane Doe", email: "j@test.local" });
    const res = await request(app).get("/api/auth/me").set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.user.username).toBe("jdoe");
    expect(res.body.user.name).toBe("Jane Doe");
  });

  it("POST /api/auth/refresh rejects missing token", async () => {
    const res = await request(app).post("/api/auth/refresh");
    expect(res.status).toBe(401);
  });

  it("POST /api/auth/refresh issues a new token", async () => {
    const token = signTestToken({ username: "jdoe", name: "Jane Doe", email: "" });
    const res = await request(app).post("/api/auth/refresh").set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.token).toBeTruthy();
    expect(res.body.user.username).toBe("jdoe");
  });

  it("POST /api/auth/refresh rejects expired token outside grace window", async () => {
    const token = jwt.sign(
      { username: "jdoe", name: "jdoe", email: "" },
      process.env.JWT_SECRET,
      { expiresIn: -2000 }
    );
    const res = await request(app).post("/api/auth/refresh").set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(401);
    expect(res.body.error).toMatch(/expired/i);
  });

  it("GET /api/auth/me rejects invalid token", async () => {
    const res = await request(app).get("/api/auth/me").set("Authorization", "Bearer not-a-jwt");
    expect(res.status).toBe(401);
  });
});
