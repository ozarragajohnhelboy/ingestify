import { createRequire } from "node:module";
import { beforeAll, describe, expect, it, vi } from "vitest";
import jwt from "jsonwebtoken";
import request from "supertest";

const require = createRequire(import.meta.url);

vi.mock("express-ntlm", () => ({
  default: () => (_req, _res, next) => next(),
}));

let app;

beforeAll(() => {
  vi.resetModules();
  ({ app } = require("./auth-server.js"));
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

  it("POST /api/auth/login rejects missing credentials", async () => {
    const res = await request(app).post("/api/auth/login").send({ username: "jdoe" });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/required/i);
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
