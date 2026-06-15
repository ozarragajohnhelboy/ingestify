process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret";
process.env.AD_BIND_USER = process.env.AD_BIND_USER || "bind@test.local";
process.env.AD_BIND_PASSWORD = process.env.AD_BIND_PASSWORD || "bind-password";
process.env.AD_DC = process.env.AD_DC || "dc.test.local";
process.env.AD_BASE_DN = process.env.AD_BASE_DN || "DC=test,DC=local";
process.env.AD_LDAP_URL = process.env.AD_LDAP_URL || "ldap://dc.test.local:389";
process.env.CORS_ORIGINS = process.env.CORS_ORIGINS || "http://localhost:5173";
