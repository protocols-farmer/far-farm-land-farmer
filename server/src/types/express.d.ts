// src/types/express.d.ts
// Adds our own fields to Express's Request type.
import type { AccessTokenClaims } from "../features/auth/auth.types.ts";

declare global {
  namespace Express {
    interface Request {
      // Set by the request-id middleware in app.ts for every request.
      requestId: string;
      // The client address as rate limits and lockouts count it: IPv4 as is, IPv6
      // grouped by its /56 network. Set by the middleware in app.ts for every request.
      rateLimitIp: string;
      // Set by requireAuth after the access token cookie was verified.
      authUser?: AccessTokenClaims;
    }
  }
}

export {};
