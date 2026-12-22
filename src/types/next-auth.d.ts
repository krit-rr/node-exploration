import "next-auth";

declare module "next-auth" {
  interface Session {
    provider?: string;
    /** True once the user has connected their calendar (the calendar scope was granted). */
    calendar?: boolean;
    error?: "RefreshTokenError";
    user: {
      id?: string;
      name?: string | null;
      email?: string | null;
      image?: string | null;
    };
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    accessToken?: string;
    refreshToken?: string;
    /** Unix seconds when accessToken expires. */
    expiresAt?: number;
    provider?: string;
    /** The scopes the provider granted at the last consent, space-separated. */
    scope?: string;
    /** True when `scope` covers the calendar. */
    calendar?: boolean;
    error?: "RefreshTokenError";
  }
}
