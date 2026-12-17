import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  Calendar,
  Check,
  Copy,
  CreditCard,
  ExternalLink,
  MessageCircle,
  Plus,
  Send,
  Trash2,
  Webhook,
} from 'lucide-react';
import {
  buildOmnichannelMessage,
  buildPersonalizedBookingUrl,
  buildWhatsAppDeepLink,
  computeLagoInvoice,
  runSafeDealSheetSandbox,
  type BookedSalesMeeting,
  type MeterMetricCode,
  type OmnichannelType,
  type SalesOsStore,
  type SalesWebhookEvent,
  type SalesWebhookRule,
} from '../../lib/salesOsEngine.ts';
import type { SalesLead, SalesOfferProfile, SalesStage } from '../../lib/types.ts';
import { DetailHint } from './DetailHint';

interface SalesChannelsOpsPanelProps {
  leads: SalesLead[];
  selectedLead: SalesLead | null;
  offer: SalesOfferProfile;
  osStore: SalesOsStore;
  onUpdateOsStore: (updater: (prev: SalesOsStore) => SalesOsStore) => void;
  onUpdateLeadStage: (leadId: string, stage: SalesStage) => void;
  onRecordMeterEvent: (code: MeterMetricCode, label: string, quantity?: number) => void;
}

type OpsSubTab = 'openclaw' | 'cal' | 'activepieces' | 'e2b' | 'lago';

export const SalesChannelsOpsPanel: React.FC<SalesChannelsOpsPanelProps> = ({
  leads,
  selectedLead,
  offer,
  osStore,
  onUpdateOsStore,
  onUpdateLeadStage,
  onRecordMeterEvent,
}) => {
  const [subTab, setSubTab] = useState<OpsSubTab>('openclaw');

  // OpenClaw Omnichannel state
  const [channel, setChannel] = useState<OmnichannelType>('whatsapp');
  const [waPhone, setWaPhone] = useState<string>('');
  const [customMsg, setCustomMsg] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Cal.com Meeting Scheduler state
  const [meetingDate, setMeetingDate] = useState<string>(() => {
    const d = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    return `${d.toISOString().slice(0, 10)} 11:00`;
  });
  const [meetingNotes, setMeetingNotes] = useState<string>('');

  // Activepieces Webhook state
  const [newWhName, setNewWhName] = useState<string>('');
  const [newWhEvent, setNewWhEvent] = useState<SalesWebhookEvent>('reply.hot_deal');
  const [newWhUrl, setNewWhUrl] = useState<string>('');
  const [firingWhId, setFiringWhId] = useState<string | null>(null);

  // E2B Safe Deal Sheet Sandbox state
  const [csvOverride, setCsvOverride] = useState<string>('');
  const [customFormula, setCustomFormula] = useState<string>('weighted * 0.08');

  const activeLead = selectedLead ?? leads[0] ?? null;

  const personalizedBookingUrl = useMemo(() => {
    if (!activeLead) return osStore.calConfig.baseBookingUrl;
    return buildPersonalizedBookingUrl({ config: osStore.calConfig, lead: activeLead });
  }, [osStore.calConfig, activeLead]);

  const generatedChannelDraft = useMemo(() => {
    if (!activeLead) {
      const brand =
        offer.productName?.trim() && !/^your product/i.test(offer.productName.trim())
          ? offer.productName.trim()
          : 'our team';
      const pitch = offer.valueProposition?.trim() || 'We help growing businesses scale faster.';
      const url = offer.productUrl?.trim() ? ` ${offer.productUrl.trim()}` : '';
      return `Hi! Reaching out from ${brand} — ${pitch}${url}`;
    }
    return buildOmnichannelMessage({
      channel,
      lead: activeLead,
      offer,
      bookingLink: personalizedBookingUrl,
    });
  }, [channel, activeLead, offer, personalizedBookingUrl]);

  const effectiveMessage = customMsg || generatedChannelDraft;
  const waDeepLink = useMemo(
    () => buildWhatsAppDeepLink(waPhone, effectiveMessage),
    [waPhone, effectiveMessage],
  );

  const sandboxReport = useMemo(
    () =>
      runSafeDealSheetSandbox({
        leads,
        csvOverride,
        customFormula,
      }),
    [leads, csvOverride, customFormula],
  );

  const lagoInvoice = useMemo(
    () => computeLagoInvoice(osStore.lagoConfig, osStore.lagoEvents),
    [osStore.lagoConfig, osStore.lagoEvents],
  );

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleBookMeeting = (e: React.FormEvent) => {
    e.preventDefault();
    const companyName = activeLead?.companyName ?? 'Inbound Brand Partner';
    const nextMeeting: BookedSalesMeeting = {
      id: `mtg_${Date.now().toString(36)}`,
      leadId: activeLead?.id ?? 'standalone',
      companyName,
      attendeeEmail: activeLead?.contactEmail ?? '',
      scheduledFor: meetingDate,
      durationMinutes: osStore.calConfig.durationMinutes,
      bookingUrl: personalizedBookingUrl,
      notes: meetingNotes.trim() || osStore.calConfig.meetingTitle,
      createdAt: new Date().toISOString(),
    };
    onUpdateOsStore((prev) => ({
      ...prev,
      meetings: [nextMeeting, ...prev.meetings],
    }));
    if (activeLead) {
      onUpdateLeadStage(activeLead.id, 'meeting');
    }
    onRecordMeterEvent('meetings_booked', `Demo booked: ${companyName}`);
    setMeetingNotes('');
  };

  const handleAddWebhook = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWhName.trim() || !newWhUrl.trim()) return;
    const rule: SalesWebhookRule = {
      id: `wh_${Date.now().toString(36)}`,
      name: newWhName.trim(),
      event: newWhEvent,
      targetUrl: newWhUrl.trim(),
      enabled: true,
    };
    onUpdateOsStore((prev) => ({ ...prev, webhooks: [rule, ...prev.webhooks] }));
    setNewWhName('');
    setNewWhUrl('');
  };

  const handleFireTestWebhook = async (rule: SalesWebhookRule) => {
    if (!rule.targetUrl.trim()) return;
    setFiringWhId(rule.id);
    try {
      const res = await fetch('/api/sales/webhook-fire', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetUrl: rule.targetUrl,
          event: rule.event,
          payload: {
            companyName: activeLead?.companyName ?? 'Sample Lead',
            contactEmail: activeLead?.contactEmail ?? 'partners@example.com',
            stage: activeLead?.stage ?? 'replied',
            bookingUrl: personalizedBookingUrl,
          },
        }),
      });
      const data = (await res.json()) as { ok?: boolean; status?: number; error?: string };
      const statusText = res.ok
        ? `HTTP ${data.status ?? 200} Delivered`
        : data.error || `HTTP ${res.status} Failed`;
      onUpdateOsStore((prev) => ({
        ...prev,
        webhooks: prev.webhooks.map((w) =>
          w.id === rule.id
            ? { ...w, lastStatus: statusText, lastFiredAt: new Date().toISOString() }
            : w,
        ),
      }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Delivery error';
      onUpdateOsStore((prev) => ({
        ...prev,
        webhooks: prev.webhooks.map((w) =>
          w.id === rule.id ? { ...w, lastStatus: msg, lastFiredAt: new Date().toISOString() } : w,
        ),
      }));
    } finally {
      setFiringWhId(null);
    }
  };

  const subTabs: Array<{ id: OpsSubTab; label: string; icon: React.ReactNode }> = [
    { id: 'openclaw', label: 'OpenClaw', icon: <MessageCircle className="w-3.5 h-3.5" /> },
    { id: 'cal', label: `Cal.com (${osStore.meetings.length})`, icon: <Calendar className="w-3.5 h-3.5" /> },
    { id: 'activepieces', label: 'Activepieces', icon: <Webhook className="w-3.5 h-3.5" /> },
    { id: 'e2b', label: 'E2B Sandbox', icon: <BarChart3 className="w-3.5 h-3.5" /> },
    { id: 'lago', label: 'Lago Billing', icon: <CreditCard className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="p-4 sm:p-5 space-y-4">
      <div
        role="tablist"
        aria-label="Sales Channels and Operations"
        className="flex flex-wrap items-center gap-1 pb-3 border-b border-slate-200 dark:border-slate-800"
      >
        {subTabs.map((t) => {
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                active
                  ? 'bg-slate-900 dark:bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          );
        })}
      </div>

      {/* 1. OpenClaw Omnichannel (WhatsApp / LinkedIn / SMS / Slack) */}
      {subTab === 'openclaw' && (
        <div className="rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#16161B] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 inline-flex items-center gap-1">
              <span>Omnichannel Outreach {activeLead ? `· ${activeLead.companyName}` : ''}</span>
              <DetailHint
                title="Multi-Channel Deep Links"
                detail="Generates pre-filled WhatsApp, LinkedIn DM, SMS, and Slack outreach messages with your Cal.com booking link."
              />
            </h3>
            <div className="flex items-center gap-1">
              {(['whatsapp', 'linkedin', 'sms', 'slack'] as OmnichannelType[]).map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => {
                    setChannel(ch);
                    setCustomMsg('');
                  }}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium uppercase ${
                    channel === ch
                      ? 'bg-blue-600 text-white'
                      : 'border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {ch}
                </button>
              ))}
            </div>
          </div>

          {channel === 'whatsapp' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="wa-phone-input"
                  className="inline-flex items-center gap-0.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1"
                >
                  <span>Recipient WhatsApp Number</span>
                  <DetailHint
                    title="International Format"
                    detail="Include country code without spaces, e.g. +919876543210 or +14155551234."
                  />
                </label>
                <input
                  id="wa-phone-input"
                  type="text"
                  value={waPhone}
                  onChange={(e) => setWaPhone(e.target.value)}
                  placeholder="+91..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="flex items-end">
                <a
                  href={waDeepLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Launch in WhatsApp
                </a>
              </div>
            </div>
          )}

          <div>
            <div className="flex items-center justify-between mb-1">
              <label
                htmlFor="openclaw-msg-box"
                className="text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Message Body
              </label>
              <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {effectiveMessage.length} chars
              </span>
            </div>
            <textarea
              id="openclaw-msg-box"
              rows={5}
              value={effectiveMessage}
              onChange={(e) => setCustomMsg(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => void handleCopy('openclaw', effectiveMessage)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 dark:bg-blue-600 text-white text-xs font-semibold"
            >
              {copiedKey === 'openclaw' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedKey === 'openclaw' ? 'Copied Message' : 'Copy Message'}
            </button>
          </div>
        </div>
      )}

      {/* 2. Cal.com Demo Scheduler */}
      {subTab === 'cal' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Cal.com Booking Link Configuration
            </h3>
            <div>
              <label htmlFor="cal-base-url" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Your Cal.com / Calendly Event URL
              </label>
              <input
                id="cal-base-url"
                type="url"
                value={osStore.calConfig.baseBookingUrl}
                onChange={(e) =>
                  onUpdateOsStore((prev) => ({
                    ...prev,
                    calConfig: { ...prev.calConfig, baseBookingUrl: e.target.value },
                  }))
                }
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="cal-title" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Meeting Title
                </label>
                <input
                  id="cal-title"
                  type="text"
                  value={osStore.calConfig.meetingTitle}
                  onChange={(e) =>
                    onUpdateOsStore((prev) => ({
                      ...prev,
                      calConfig: { ...prev.calConfig, meetingTitle: e.target.value },
                    }))
                  }
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="cal-duration" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Duration
                </label>
                <select
                  id="cal-duration"
                  value={osStore.calConfig.durationMinutes}
                  onChange={(e) =>
                    onUpdateOsStore((prev) => ({
                      ...prev,
                      calConfig: { ...prev.calConfig, durationMinutes: Number(e.target.value) as 15 | 30 | 45 },
                    }))
                  }
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                >
                  <option value={15}>15 minutes</option>
                  <option value={30}>30 minutes</option>
                  <option value={45}>45 minutes</option>
                </select>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3 space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Personalized Prospect Link {activeLead ? `(${activeLead.companyName})` : ''}
              </div>
              <div className="text-xs font-mono break-all text-blue-700 dark:text-blue-400">
                {personalizedBookingUrl}
              </div>
              <button
                type="button"
                onClick={() => void handleCopy('cal_link', personalizedBookingUrl)}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:text-blue-600"
              >
                {copiedKey === 'cal_link' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedKey === 'cal_link' ? 'Copied Booking Link' : 'Copy Personalized Link'}
              </button>
            </div>
          </div>

          <form
            onSubmit={handleBookMeeting}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3"
          >
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Log Booked Demo (Advances CRM to Meeting)
            </h3>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="cal-date" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Date & Time (IST)
                </label>
                <input
                  id="cal-date"
                  type="text"
                  value={meetingDate}
                  onChange={(e) => setMeetingDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="cal-notes" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Agenda / Deal Note
                </label>
                <input
                  id="cal-notes"
                  type="text"
                  value={meetingNotes}
                  onChange={(e) => setMeetingNotes(e.target.value)}
                  placeholder="Discuss featured guide + promo code"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
            >
              <Calendar className="w-3.5 h-3.5" />
              Confirm & Log Meeting
            </button>

            {osStore.meetings.length > 0 && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5 max-h-40 overflow-y-auto">
                {osStore.meetings.map((m) => (
                  <div key={m.id} className="text-xs flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                      {m.companyName} · {m.notes}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                      {m.scheduledFor}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </form>
        </div>
      )}

      {/* 3. Activepieces Event Webhooks */}
      {subTab === 'activepieces' && (
        <div className="space-y-4">
          <form
            onSubmit={handleAddWebhook}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3"
          >
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Activepieces / Slack / CRM Outbound Webhooks
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
              <input
                type="text"
                aria-label="Webhook rule name"
                value={newWhName}
                onChange={(e) => setNewWhName(e.target.value)}
                placeholder="Rule name (e.g. Slack Deal Alert)"
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
              />
              <select
                aria-label="Webhook event trigger"
                value={newWhEvent}
                onChange={(e) => setNewWhEvent(e.target.value as SalesWebhookEvent)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="reply.hot_deal">On Hot Reply Detected</option>
                <option value="meeting.booked">On Meeting Booked</option>
                <option value="lead.stage_won">On Deal Won</option>
                <option value="lead.created">On New Lead Added</option>
                <option value="crew.completed">On CrewAI Squad Completed</option>
              </select>
              <input
                type="url"
                aria-label="Webhook HTTPS URL"
                value={newWhUrl}
                onChange={(e) => setNewWhUrl(e.target.value)}
                placeholder="https://cloud.activepieces.com/api/v1/webhooks/..."
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
              />
            </div>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Webhook Connector
            </button>
          </form>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] divide-y divide-slate-200 dark:divide-slate-800">
            {osStore.webhooks.map((wh) => (
              <div key={wh.id} className="p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {wh.name} · <span className="font-mono text-blue-600 dark:text-blue-400">{wh.event}</span>
                  </div>
                  <input
                    type="url"
                    aria-label={`Endpoint URL for ${wh.name}`}
                    value={wh.targetUrl}
                    onChange={(e) =>
                      onUpdateOsStore((prev) => ({
                        ...prev,
                        webhooks: prev.webhooks.map((item) =>
                          item.id === wh.id ? { ...item, targetUrl: e.target.value } : item,
                        ),
                      }))
                    }
                    placeholder="Paste Activepieces, Slack, Discord, or Make https:// webhook URL…"
                    className="w-full max-w-lg rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2.5 py-1 text-[11px] font-mono text-slate-800 dark:text-slate-200"
                  />
                  {wh.lastStatus && (
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      Last dispatch: {wh.lastStatus}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={!wh.targetUrl.trim() || firingWhId === wh.id}
                    onClick={() => void handleFireTestWebhook(wh)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {firingWhId === wh.id ? 'Sending…' : 'Test Fire'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateOsStore((prev) => ({
                        ...prev,
                        webhooks: prev.webhooks.filter((item) => item.id !== wh.id),
                      }))
                    }
                    aria-label={`Remove webhook ${wh.name}`}
                    className="p-1 text-slate-400 hover:text-red-500"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 4. E2B-Style Safe Deal Sheet & CSV Analytics Sandbox */}
      {subTab === 'e2b' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3">
              <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">Accounts</div>
              <div className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                {sandboxReport.rowCount}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3">
              <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">Total Pipeline</div>
              <div className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                ₹{sandboxReport.totalPipelineValue.toLocaleString('en-IN')}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3">
              <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">Weighted Forecast</div>
              <div className="text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400 mt-0.5">
                ₹{sandboxReport.weightedPipelineValue.toLocaleString('en-IN')}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3">
              <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">Reply / Win</div>
              <div className="text-lg font-bold font-mono tabular-nums text-blue-700 dark:text-blue-400 mt-0.5">
                {sandboxReport.replyRatePct}% / {sandboxReport.winRatePct}%
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-3">
              <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">Safe Math Formula</div>
              <div className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5 truncate">
                {sandboxReport.customFormulaResult ?? '—'}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-3">
              <div>
                <label htmlFor="e2b-formula" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Zero-Eval Commission / ROI Formula (vars: total, weighted, avg, count, reply_rate)
                </label>
                <input
                  id="e2b-formula"
                  type="text"
                  value={customFormula}
                  onChange={(e) => setCustomFormula(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label htmlFor="e2b-csv" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Optional CSV Override (Company, Segment, Stage, DealValueINR) — leave blank to analyze live CRM
                </label>
                <textarea
                  id="e2b-csv"
                  rows={4}
                  value={csvOverride}
                  onChange={(e) => setCsvOverride(e.target.value)}
                  placeholder={'Company,Segment,Stage,Value\nPortronics,Audio,replied,25000\nAmbrane,Chargers,meeting,35000'}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Executive Sandbox Report
                </h4>
                <button
                  type="button"
                  onClick={() => void handleCopy('e2b_md', sandboxReport.markdownSummary)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400"
                >
                  {copiedKey === 'e2b_md' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedKey === 'e2b_md' ? 'Copied' : 'Copy Report'}
                </button>
              </div>
              <pre className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 text-xs font-mono text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                {sandboxReport.markdownSummary}
              </pre>
            </div>
          </div>
        </div>
      )}

      {/* 5. Lago Usage-Based Billing & Revenue Ledger */}
      {subTab === 'lago' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <div>
                <label htmlFor="lago-client" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Client / Retainer Account
                </label>
                <input
                  id="lago-client"
                  type="text"
                  value={osStore.lagoConfig.clientName}
                  onChange={(e) =>
                    onUpdateOsStore((prev) => ({
                      ...prev,
                      lagoConfig: { ...prev.lagoConfig, clientName: e.target.value },
                    }))
                  }
                  className="w-60 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-semibold text-slate-900 dark:text-slate-100 mt-0.5"
                />
              </div>
              <div>
                <label htmlFor="lago-currency" className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Currency
                </label>
                <select
                  id="lago-currency"
                  value={osStore.lagoConfig.currency}
                  onChange={(e) =>
                    onUpdateOsStore((prev) => ({
                      ...prev,
                      lagoConfig: { ...prev.lagoConfig, currency: e.target.value as 'INR' | 'USD' },
                    }))
                  }
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-mono text-slate-900 dark:text-slate-100 mt-0.5"
                >
                  <option value="INR">INR (₹)</option>
                  <option value="USD">USD ($)</option>
                </select>
              </div>
            </div>
            <div className="text-right">
              <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Billable Period Total
              </div>
              <div
                data-testid="lago-grand-total"
                className="text-xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400"
              >
                {lagoInvoice.currencySymbol}
                {lagoInvoice.grandTotal.toLocaleString('en-IN')}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="px-4 py-2.5">Billable Metric</th>
                  <th className="px-4 py-2.5 font-mono">Total Units</th>
                  <th className="px-4 py-2.5 font-mono">Billable</th>
                  <th className="px-4 py-2.5 font-mono">Unit Rate</th>
                  <th className="px-4 py-2.5 font-mono text-right">Line Amount</th>
                  <th className="px-4 py-2.5 text-right">Meter</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                <tr>
                  <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                    Monthly Base Retainer
                  </td>
                  <td className="px-4 py-2.5 font-mono tabular-nums">1</td>
                  <td className="px-4 py-2.5 font-mono tabular-nums">1</td>
                  <td className="px-4 py-2.5 font-mono tabular-nums">
                    {lagoInvoice.currencySymbol}
                    {lagoInvoice.baseRetainer}
                  </td>
                  <td className="px-4 py-2.5 font-mono tabular-nums text-right font-semibold">
                    {lagoInvoice.currencySymbol}
                    {lagoInvoice.baseRetainer.toLocaleString('en-IN')}
                  </td>
                  <td className="px-4 py-2.5 text-right text-slate-400">Fixed</td>
                </tr>
                {lagoInvoice.lineItems.map((item) => (
                  <tr key={item.code}>
                    <td className="px-4 py-2.5 font-medium text-slate-800 dark:text-slate-200">
                      {item.label}
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums">{item.totalUnits}</td>
                    <td className="px-4 py-2.5 font-mono tabular-nums">{item.billableUnits}</td>
                    <td className="px-4 py-2.5 font-mono tabular-nums">
                      {lagoInvoice.currencySymbol}
                      {item.unitPrice}
                    </td>
                    <td className="px-4 py-2.5 font-mono tabular-nums text-right font-semibold text-slate-900 dark:text-slate-100">
                      {lagoInvoice.currencySymbol}
                      {item.amount.toLocaleString('en-IN')}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => onRecordMeterEvent(item.code, `Manual +1 ${item.label}`, 1)}
                        className="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-[11px] font-mono text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/30"
                      >
                        +1
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
