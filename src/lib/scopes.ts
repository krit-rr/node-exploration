/**
 * What each provider is asked for. The mailbox scopes are requested at
 * sign-in; the calendar scope is asked for later, only when the user
 * chooses to connect their calendar, so the first consent screen stays as
 * small as it has always been.
 */

export type OAuthProvider = 'google' | 'microsoft-entra-id';

const GOOGLE_MAIL = 'openid email profile https://www.googleapis.com/auth/gmail.readonly';
/** Events only, read-only: the calendar list itself is never asked for. */
const GOOGLE_CALENDAR = 'https://www.googleapis.com/auth/calendar.events.readonly';

const MICROSOFT_MAIL =
  'openid profile email offline_access https://graph.microsoft.com/User.Read https://graph.microsoft.com/Mail.Read';
const MICROSOFT_CALENDAR = 'https://graph.microsoft.com/Calendars.Read';

/** The scopes asked for at sign-in. */
export function mailScope(provider: OAuthProvider): string {
  return provider === 'google' ? GOOGLE_MAIL : MICROSOFT_MAIL;
}

/** The scopes asked for when the user connects the calendar: the mailbox ones again plus the calendar. */
export function calendarScope(provider: OAuthProvider): string {
  return `${mailScope(provider)} ${provider === 'google' ? GOOGLE_CALENDAR : MICROSOFT_CALENDAR}`;
}

/**
 * Whether a granted scope string covers the calendar. Google reports
 * granted scopes space-separated with full URLs; Microsoft reports them
 * space-separated, sometimes without the resource prefix, so the bare
 * permission name is checked as well.
 */
export function hasCalendarScope(provider: string | undefined, granted: string | undefined): boolean {
  if (!granted) return false;
  const scopes = new Set(granted.split(/\s+/).filter(Boolean));
  if (provider === 'google') {
    return (
      scopes.has(GOOGLE_CALENDAR) ||
      scopes.has('https://www.googleapis.com/auth/calendar.readonly') ||
      scopes.has('https://www.googleapis.com/auth/calendar')
    );
  }
  if (provider === 'microsoft-entra-id') {
    return [...scopes].some(scope => /(^|\/)Calendars\.Read(Write)?(\.Shared)?$/i.test(scope));
  }
  return false;
}

/** The scope a Microsoft refresh asks for: whatever the user granted, so a connected calendar stays connected across refreshes. */
export function refreshScope(provider: OAuthProvider, calendar: boolean): string {
  return calendar ? calendarScope(provider) : mailScope(provider);
}
