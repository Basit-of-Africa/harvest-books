import { NextResponse, type NextRequest } from "next/server";

const PUBLIC = ["/login", "/signup", "/forgot", "/reset", "/verify", "/invite", "/privacy", "/terms", "/api/health", "/api/cron", "/pay", "/api/payments"];
const SESSION_COOKIES = ["__Host-ft_session", "ft_session"];

/**
 * Runs on every page request:
 * 1. Builds a per-request Content Security Policy with a nonce, so only scripts Next.js renders can run (blocks injected scripts / XSS).
 * 2. Fast gate on the session cookie. The real session check runs in each page, route and action.
 */
export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const dev = process.env.NODE_ENV !== "production";
  const nonce = btoa(crypto.randomUUID());
  const payPage = pathname.startsWith("/pay/");
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self'${dev ? " ws: wss:" : ""}`,
    "frame-src 'self'",
    "frame-ancestors 'none'",
    // The pay page's form redirects to the provider's checkout, so only that page may submit to them.
    `form-action 'self'${payPage ? " https://checkout.paystack.com https://checkout.flutterwave.com" : ""}`,
    "base-uri 'self'",
    "object-src 'none'",
    "manifest-src 'self'",
    "worker-src 'self' blob:",
    ...(dev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");

  const isPublic = pathname === "/" || pathname.startsWith("/marketing/") || PUBLIC.some((p) => pathname === p || pathname.startsWith(p + "/"));
  if (!isPublic && !SESSION_COOKIES.some((c) => req.cookies.get(c))) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }

  const reqHeaders = new Headers(req.headers);
  reqHeaders.set("x-nonce", nonce);
  reqHeaders.set("x-pathname", pathname); // lets the app layout block pages of switched-off modules
  reqHeaders.set("content-security-policy", csp);
  const res = NextResponse.next({ request: { headers: reqHeaders } });
  res.headers.set("content-security-policy", csp);
  // Signed-in pages hold financial and personal data: keep them out of shared caches and the back-forward cache.
  if (!isPublic) res.headers.set("cache-control", "private, no-store");
  // Pay, reset and confirm links carry their secret in the URL: never cache them or send them on to another site.
  if (payPage || pathname.startsWith("/reset/") || pathname.startsWith("/verify/")) {
    res.headers.set("cache-control", "private, no-store");
    res.headers.set("x-robots-tag", "noindex, nofollow");
    res.headers.set("referrer-policy", "no-referrer"); // the link itself is the secret: never send it to another site
  }
  return res;
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon|marketing/).*)"] };
