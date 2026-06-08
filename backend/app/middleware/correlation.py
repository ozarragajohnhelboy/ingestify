"""Deprecated: use app.middleware.proxy_auth.ProxyAuthMiddleware."""

from app.middleware.proxy_auth import ProxyAuthMiddleware

CorrelationIdMiddleware = ProxyAuthMiddleware
