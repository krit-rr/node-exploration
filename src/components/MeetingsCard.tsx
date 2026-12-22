'use client';

import { useEffect, useRef, useState } from 'react';
import { signIn, useSession } from 'next-auth/react';
import { useQueryClient } from '@tanstack/react-query';
import { calendarScope, type OAuthProvider } from '@/lib/scopes';
import { CALENDAR_PAGES_PER_VISIT, syncCalendarPages, useCalendarStatus } from '@/hooks/useCalendar';
import { safeFormatDate } from '@/utils/dates';

/**
 * Meetings log themselves. Before the calendar is connected, the card
 * asks for it, in one consent that covers the mailbox again plus read-only
 * events. Once connected it runs a few sync steps on each visit and says
 * how far back the meetings reach.
 */
export default function MeetingsCard() {
  const { data: session } = useSession();
  const queryClient = useQueryClient();
  const provider = session?.provider;
  const isProvider = provider === 'google' || provider === 'microsoft-entra-id';
  const connected = Boolean(session?.calendar);
  const status = useCalendarStatus(isProvider && connected);
  const [problem, setProblem] = useState<'api_disabled' | null>(null);
  const [connecting, setConnecting] = useState(false);

  // One run of steps per visit; the status line refreshes afterwards, and
  // the contacts on the page once meetings were merged.
  const ran = useRef<string | null>(null);
  const userEmail = session?.user?.email ?? null;
  useEffect(() => {
    if (!isProvider || !connected || !userEmail || ran.current === userEmail) return;
    ran.current = userEmail;
    let cancelled = false;
    syncCalendarPages(CALENDAR_PAGES_PER_VISIT, () => cancelled).then(result => {
      if (cancelled) return;
      if (result.problem) setProblem(result.problem);
      queryClient.invalidateQueries({ queryKey: ['calendar-status', userEmail] });
      if (result.meetings > 0) queryClient.invalidateQueries({ queryKey: ['sentRecipients', userEmail], refetchType: 'active' });
    });
    return () => {
      cancelled = true;
    };
  }, [isProvider, connected, userEmail, queryClient]);

  if (!isProvider) return null;
  const oauthProvider = provider as OAuthProvider;
  const providerName = oauthProvider === 'google' ? 'Google Calendar' : 'Outlook calendar';

  if (!connected) {
    const connect = () => {
      setConnecting(true);
      signIn(
        oauthProvider,
        { callbackUrl: '/insights' },
        { scope: calendarScope(oauthProvider), ...(oauthProvider === 'google' ? { include_granted_scopes: 'true' } : {}) }
      );
    };
    return (
      <div className="bg-white rounded-xl border border-gray-200 px-5 py-4 mb-8 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium text-[#1E1E3F]">Meetings log themselves</p>
          <p className="text-sm text-gray-500">
            Connect your calendar and every meeting you have had becomes a touch: the rhythm, the orbit map and the going-cold
            queue see it, and someone you only ever meet gets a row. Node reads event titles, times, places and who was there,
            never descriptions, from the last two years. You will be asked to approve read-only access to your events.
          </p>
        </div>
        <button
          onClick={connect}
          disabled={connecting}
          className="text-xs font-medium px-2.5 py-1 rounded-md bg-[#1E1E3F] text-white hover:bg-[#2D2D5F] transition-colors disabled:opacity-60 flex-none"
        >
          {connecting ? 'Opening consent' : `Connect ${providerName}`}
        </button>
      </div>
    );
  }

  const cursor = status.data?.cursor ?? null;
  const back = cursor?.beforeTime ? safeFormatDate(cursor.beforeTime, 'MMMM yyyy', '') : '';
  const count = cursor ? `${cursor.messages.toLocaleString()} meeting${cursor.messages === 1 ? '' : 's'}` : '';
  const reach = problem === 'api_disabled'
    ? `${providerName} is connected, but the Calendar API is not enabled on this install's Google Cloud project yet, so nothing can be read until it is.`
    : status.data && !status.data.persisted
      ? `${providerName} is connected. Meetings will be read once the sync table is set up.`
      : !cursor || !back
        ? `${providerName} is connected. Meetings load a month at a time on each visit.`
        : cursor.done
          ? `Meetings reach back to ${back} (${count}), as far as Node reads.`
          : `Meetings reach back to ${back} so far (${count}). Older months load a few at a time on each visit.`;

  return (
    <p className="text-xs text-gray-400 -mt-4 mb-6">
      {reach}{' '}
      <span title={`Remove Node's access in your ${oauthProvider === 'google' ? 'Google Account' : 'Microsoft account'} permissions to disconnect.`}>
        Every meeting with one to twelve other people counts as a touch.
      </span>
    </p>
  );
}
