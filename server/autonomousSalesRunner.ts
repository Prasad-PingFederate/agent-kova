import {
  buildAutonomousFollowUpReply,
  buildScheduledFollowUpEmail,
  buildSimulatedInboundReplies,
  classifyInboundSalesReply,
  DEFAULT_AUTONOMOUS_CYCLE_CONFIG,
  normalizeBrevoInboundWebhookPayload,
  selectLeadsDueForFollowUp,
  type AutonomousCycleConfig,
  type AutonomousCycleResult,
  type AutonomousFollowUpAction,
  type AutonomousProcessedReply,
} from '../src/lib/autonomousSalesLoopEngine.ts';
import type { GmailMessageSummary } from '../src/lib/googleWorkspace.ts';
import { extractSenderEmail, sanitizeEmailAddress } from '../src/lib/salesEngine.ts';
import type { SalesLead } from '../src/lib/types.ts';
import {
  assertSafeMailHostResolved,
  getSalesMailStatus,
  sendSalesServerEmail,
  syncSalesImapReplies,
  type CustomMailTransportOverride,
} from './salesMailer.ts';

const MAX_BREVO_INBOUND_QUEUE = 100;
const brevoInboundQueue: GmailMessageSummary[] = [];
const seenBrevoMessageIds = new Set<string>();

export function recordBrevoInboundMessages(payload: unknown): {
  accepted: number;
  messages: GmailMessageSummary[];
  queueSize: number;
} {
  const parsed = normalizeBrevoInboundWebhookPayload(payload);
  const added: GmailMessageSummary[] = [];
  for (const msg of parsed) {
    if (seenBrevoMessageIds.has(msg.id)) continue;
    seenBrevoMessageIds.add(msg.id);
    brevoInboundQueue.unshift(msg);
    added.push(msg);
  }
  while (brevoInboundQueue.length > MAX_BREVO_INBOUND_QUEUE) {
    const removed = brevoInboundQueue.pop();
    if (removed) seenBrevoMessageIds.delete(removed.id);
  }
  return {
    accepted: added.length,
    messages: added,
    queueSize: brevoInboundQueue.length,
  };
}

export function getBrevoInboundQueueSnapshot(): GmailMessageSummary[] {
  return [...brevoInboundQueue];
}

export function drainBrevoInboundQueue(): GmailMessageSummary[] {
  const drained = brevoInboundQueue.splice(0, brevoInboundQueue.length);
  return drained;
}

export function clearBrevoInboundQueueForTests(): void {
  brevoInboundQueue.length = 0;
  seenBrevoMessageIds.clear();
}

export function getAutonomousLoopStatus() {
  const mail = getSalesMailStatus();
  const brevoWebhookSecretConfigured = Boolean((process.env.BREVO_INBOUND_SECRET ?? '').trim());
  const autoReplyEnvEnabled = (process.env.AUTONOMOUS_AUTO_REPLY ?? '').trim().toLowerCase() === 'true';
  return {
    mailConfigured: mail.configured,
    mailProvider: mail.provider,
    mailProviderLabel: mail.providerLabel,
    fromAddress: mail.fromAddress,
    imapConfigured: mail.imapConfigured,
    imapHostLabel: mail.imapHostLabel,
    brevoWebhookSecretConfigured,
    brevoInboundQueuedCount: brevoInboundQueue.length,
    autoReplyEnvEnabled,
    recommendedStack: 'Brevo API (300/day free send) + Zoho Mail IMAP (custom-domain receive)',
  };
}

function deriveCompanyNameFromEmail(email: string, fromDisplay: string): string {
  const namePart = fromDisplay.split('<')[0]?.replace(/["']/g, '').trim();
  const domain = email.split('@')[1]?.toLowerCase() ?? '';
  const root = domain.split('.')[0] ?? '';
  if (root && !['gmail', 'yahoo', 'outlook', 'hotmail', 'icloud', 'protonmail', 'zoho'].includes(root)) {
    return root.charAt(0).toUpperCase() + root.slice(1);
  }
  return namePart || email || 'Inbound Prospect';
}

function matchReplyToLead(leads: SalesLead[], senderEmail: string): SalesLead | undefined {
  const cleanEmail = senderEmail.toLowerCase();
  const exact = leads.find((l) => l.contactEmail?.toLowerCase() === cleanEmail);
  if (exact) return exact;

  const domain = cleanEmail.split('@')[1] ?? '';
  if (
    !domain ||
    ['gmail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'icloud.com'].includes(domain)
  ) {
    return undefined;
  }
  return leads.find((l) => {
    try {
      const host = new URL(l.websiteUrl).hostname.toLowerCase().replace(/^www\./, '');
      return host === domain || host.endsWith(`.${domain}`);
    } catch {
      return false;
    }
  });
}

async function fireHotDealWebhook(params: {
  webhookUrl: string;
  cycleId: string;
  hotReplies: AutonomousProcessedReply[];
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const parsed = new URL(params.webhookUrl);
    if (parsed.protocol !== 'https:') {
      return { ok: false, error: 'Alert webhook URL must use HTTPS.' };
    }
    await assertSafeMailHostResolved(parsed.hostname);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(parsed.toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          event: 'agentkova.sales.hot_reply',
          cycleId: params.cycleId,
          timestamp: new Date().toISOString(),
          count: params.hotReplies.length,
          deals: params.hotReplies.map((r) => ({
            company: r.companyName,
            from: r.fromEmail,
            intent: r.classification.intent,
            summary: r.classification.summary,
            assets: r.classification.assets,
            actionTaken: r.actionTaken,
          })),
        }),
      });
      return res.ok ? { ok: true } : { ok: false, error: `Webhook returned HTTP ${res.status}.` };
    } finally {
      clearTimeout(timeout);
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Alert webhook failed.' };
  }
}

export interface RunAutonomousCycleInput {
  config?: Partial<AutonomousCycleConfig>;
  leads?: SalesLead[];
  suppressedEmails?: string[];
  processedMessageIds?: string[];
  gmailMessages?: GmailMessageSummary[];
  simulationMode?: boolean;
  allowServerLiveSend?: boolean;
  customTransport?: CustomMailTransportOverride;
}

export async function runAutonomousSalesCycle(
  input: RunAutonomousCycleInput,
): Promise<AutonomousCycleResult> {
  const startedAt = new Date().toISOString();
  const cycleId = `auto_cycle_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const simulationMode = Boolean(input.simulationMode);
  const warnings: string[] = [];

  const config: AutonomousCycleConfig = {
    ...DEFAULT_AUTONOMOUS_CYCLE_CONFIG,
    ...(input.config ?? {}),
    mode: input.config?.mode === 'full_autopilot' ? 'full_autopilot' : 'auto_draft',
    firstFollowUpDelayDays: Math.min(
      Math.max(1, Number(input.config?.firstFollowUpDelayDays ?? 3)),
      30,
    ),
    secondFollowUpDelayDays: Math.min(
      Math.max(2, Number(input.config?.secondFollowUpDelayDays ?? 7)),
      45,
    ),
    maxFollowUpsPerLead: Math.min(Math.max(0, Number(input.config?.maxFollowUpsPerLead ?? 2)), 3),
    maxRepliesPerCycle: Math.min(Math.max(1, Number(input.config?.maxRepliesPerCycle ?? 15)), 25),
    maxFollowUpsPerCycle: Math.min(
      Math.max(0, Number(input.config?.maxFollowUpsPerCycle ?? 10)),
      20,
    ),
  };

  const leads = Array.isArray(input.leads) ? input.leads : [];
  const suppressedSet = new Set<string>(
    (input.suppressedEmails ?? [])
      .map((e) => sanitizeEmailAddress(e)?.toLowerCase() ?? '')
      .filter(Boolean),
  );
  const alreadyProcessed = new Set<string>(
    (input.processedMessageIds ?? []).filter((id) => typeof id === 'string'),
  );

  const hasCustomOutbound = Boolean(
    input.customTransport &&
      (input.customTransport.brevoApiKey?.trim() ||
        input.customTransport.resendApiKey?.trim() ||
        (input.customTransport.smtpHost?.trim() &&
          input.customTransport.smtpUser?.trim() &&
          input.customTransport.smtpPass?.trim())),
  );
  const hasCustomImap = Boolean(
    input.customTransport?.imapHost?.trim() &&
      input.customTransport?.imapUser?.trim() &&
      input.customTransport?.imapPass?.trim(),
  );

  const serverMailStatus = getSalesMailStatus();
  const canSendLive =
    !simulationMode &&
    config.mode === 'full_autopilot' &&
    (hasCustomOutbound || (Boolean(input.allowServerLiveSend) && serverMailStatus.configured));

  if (!simulationMode && config.mode === 'full_autopilot' && !canSendLive) {
    warnings.push(
      'Full Autopilot live sending requires either your own BYOM Brevo/Zoho credentials or an authorized server mail provider. Prepared ready-to-send drafts instead.',
    );
  }

  // Stage 1: Collect inbound replies from Simulation, Zoho/Custom IMAP, Brevo Inbound Webhook queue, and/or Gmail
  let inboxMessages: GmailMessageSummary[] = [];
  let inboxSource: AutonomousCycleResult['inboxSource'] = 'simulation';

  if (simulationMode) {
    inboxMessages = buildSimulatedInboundReplies({
      productName: config.platformName || 'Your Brand',
    });
    inboxSource = 'simulation';
  } else {
    const sourcesUsed: string[] = [];

    if (hasCustomImap || (input.allowServerLiveSend && serverMailStatus.imapConfigured)) {
      try {
        const imapRes = await syncSalesImapReplies(
          config.maxRepliesPerCycle,
          hasCustomImap ? input.customTransport : undefined,
        );
        inboxMessages.push(...imapRes.messages);
        sourcesUsed.push('imap');
      } catch (err) {
        warnings.push(
          `IMAP sync skipped: ${err instanceof Error ? err.message : 'Unable to connect to IMAP server.'}`,
        );
      }
    }

    const brevoMsgs =
      config.mode === 'full_autopilot'
        ? drainBrevoInboundQueue()
        : getBrevoInboundQueueSnapshot();
    if (brevoMsgs.length > 0) {
      inboxMessages.push(...brevoMsgs);
      sourcesUsed.push('brevo_webhook');
    }

    if (Array.isArray(input.gmailMessages) && input.gmailMessages.length > 0) {
      inboxMessages.push(...input.gmailMessages.slice(0, config.maxRepliesPerCycle));
      sourcesUsed.push('gmail');
    }

    if (sourcesUsed.length > 1) {
      inboxSource = 'hybrid';
    } else if (sourcesUsed[0] === 'imap') {
      inboxSource = 'zoho_imap';
    } else if (sourcesUsed[0] === 'brevo_webhook') {
      inboxSource = 'brevo_webhook';
    } else if (sourcesUsed[0] === 'gmail') {
      inboxSource = 'gmail';
    } else {
      inboxSource = 'zoho_imap';
      warnings.push(
        'No live inbox messages found. Connect Zoho IMAP, Brevo Inbound Webhook, or Gmail — or click "Simulate Full D2C Loop" to test end-to-end.',
      );
    }
  }

  const ownEmailLower = (
    input.customTransport?.fromAddress ||
    serverMailStatus.fromAddress ||
    ''
  )
    .trim()
    .toLowerCase();

  // Deduplicate inbound messages & ignore our own outbound copies
  const dedupedInbox: GmailMessageSummary[] = [];
  const localSeen = new Set<string>();
  for (const msg of inboxMessages) {
    if (!msg || !msg.id) continue;
    if (alreadyProcessed.has(msg.id) || localSeen.has(msg.id)) continue;
    const sender = extractSenderEmail(msg.from)?.toLowerCase() ?? '';
    if (!sender) continue;
    if (ownEmailLower && sender === ownEmailLower) continue;
    localSeen.add(msg.id);
    dedupedInbox.push(msg);
    if (dedupedInbox.length >= config.maxRepliesPerCycle) break;
  }

  // Stage 2: Classify every inbound reply, extract D2C deal assets, suppress opt-outs, and draft/send replies
  const processedReplies: AutonomousProcessedReply[] = [];
  const newlySuppressed: string[] = [];
  const importedReferrals: AutonomousCycleResult['importedReferrals'] = [];
  const repliedEmailsThisCycle = new Set<string>();

  for (const msg of dedupedInbox) {
    const senderEmail = extractSenderEmail(msg.from)?.toLowerCase() ?? '';
    if (!senderEmail) continue;
    repliedEmailsThisCycle.add(senderEmail);

    const matchedLead = matchReplyToLead(leads, senderEmail);
    const companyName =
      matchedLead?.companyName || deriveCompanyNameFromEmail(senderEmail, msg.from);

    const classification = classifyInboundSalesReply({
      from: msg.from,
      subject: msg.subject,
      bodyText: msg.bodyText || msg.snippet || '',
      ownEmail: ownEmailLower,
    });

    if (classification.shouldSuppress && config.autoSuppressOptOuts) {
      suppressedSet.add(senderEmail);
      newlySuppressed.push(senderEmail);
    }

    if (
      classification.intent === 'referral_forwarded' &&
      config.autoImportReferrals &&
      classification.assets.referralEmails.length > 0
    ) {
      for (const refEmail of classification.assets.referralEmails) {
        importedReferrals.push({
          email: refEmail,
          referredByCompany: companyName,
          sourceMessageId: msg.id,
        });
      }
    }

    const replyPlan = buildAutonomousFollowUpReply({
      companyName,
      contactName: matchedLead?.contactName,
      originalSubject: msg.subject,
      classification,
      config,
    });

    let actionTaken: AutonomousProcessedReply['actionTaken'] = 'draft_reply_ready';
    let sentMessageId: string | undefined;
    let sentProvider: string | undefined;
    let deliveryError: string | undefined;

    if (classification.shouldSuppress) {
      actionTaken = 'suppress_no_reply';
    } else if (classification.intent === 'out_of_office') {
      actionTaken = 'pause_followups';
    } else if (replyPlan.shouldReply) {
      if (canSendLive) {
        try {
          const sent = await sendSalesServerEmail({
            to: senderEmail,
            subject: replyPlan.subject,
            body: replyPlan.body,
            inReplyTo: msg.rfcMessageId,
            senderName: config.senderName || config.platformName || undefined,
            customTransport: hasCustomOutbound ? input.customTransport : undefined,
          });
          sentMessageId = sent.id;
          sentProvider = sent.provider;
          actionTaken =
            classification.intent === 'referral_forwarded'
              ? 'import_referral_and_reply'
              : 'auto_reply_sent';
        } catch (err) {
          deliveryError = err instanceof Error ? err.message : 'Auto-reply send failed.';
          actionTaken = 'draft_reply_ready';
        }
      } else {
        actionTaken =
          classification.intent === 'referral_forwarded'
            ? 'import_referral_and_reply'
            : 'draft_reply_ready';
      }
    }

    processedReplies.push({
      id: `proc_${msg.id}`,
      messageId: msg.id,
      fromEmail: senderEmail,
      fromDisplay: msg.from,
      subject: msg.subject,
      receivedAt: msg.date,
      snippet: msg.snippet || (msg.bodyText || '').slice(0, 160),
      matchedLeadId: matchedLead?.id,
      companyName,
      classification,
      actionTaken,
      replySubject: replyPlan.shouldReply ? replyPlan.subject : undefined,
      replyBody: replyPlan.shouldReply ? replyPlan.body : undefined,
      sentMessageId,
      sentProvider,
      deliveryError,
    });
  }

  // Stage 3: Smart Follow-Up Sweeper (Day 3 / Day 7 silent leads)
  const followUps: AutonomousFollowUpAction[] = [];
  if (config.enableAutoFollowUps) {
    // In simulation mode, if user has no overdue leads in CRM yet, synthesize 1 realistic Day-4 silent lead so the full loop is demonstrable
    const effectiveLeadsForSweep: SalesLead[] =
      simulationMode &&
      selectLeadsDueForFollowUp({
        leads,
        suppressedEmails: suppressedSet,
        config,
      }).length === 0
        ? [
            {
              id: 'sim_followup_lead_1',
              companyName: 'Kora Home Essentials',
              websiteUrl: 'https://korahome.in',
              industry: 'Home & Kitchen D2C',
              location: 'Bengaluru, India',
              stage: 'contacted',
              fitScore: 88,
              contactName: 'Nikhil Verma',
              contactEmail: 'founders@korahome.in',
              buyingSignalSummary: 'Active Amazon & D2C catalog with 40+ SKUs',
              notes: 'Simulated silent lead contacted 4 days ago.',
              outreachSequence: [],
              emailHistory: [
                {
                  id: 'sim_out_1',
                  direction: 'outbound',
                  from: ownEmailLower || 'partnerships@yourdomain.com',
                  to: 'founders@korahome.in',
                  subject: `Featuring Kora Home Essentials on ${config.platformName || 'our platform'}`,
                  body: 'Initial outreach pitch sent 4 days ago.',
                  snippet: 'Initial outreach pitch sent 4 days ago.',
                  timestamp: new Date(Date.now() - 4 * 86_400_000).toISOString(),
                },
              ],
              sources: [],
              createdAt: new Date(Date.now() - 5 * 86_400_000).toISOString(),
              updatedAt: new Date(Date.now() - 4 * 86_400_000).toISOString(),
            },
          ]
        : leads;

    const suppressedAndReplied = new Set<string>([
      ...suppressedSet,
      ...repliedEmailsThisCycle,
    ]);
    const dueLeads = selectLeadsDueForFollowUp({
      leads: effectiveLeadsForSweep,
      suppressedEmails: suppressedAndReplied,
      config,
    });

    for (const due of dueLeads) {
      const draft = buildScheduledFollowUpEmail({ due, config });
      let status: AutonomousFollowUpAction['status'] = 'draft_ready';
      let messageId: string | undefined;
      let provider: string | undefined;
      let error: string | undefined;

      if (canSendLive) {
        try {
          const sent = await sendSalesServerEmail({
            to: due.contactEmail,
            subject: draft.subject,
            body: draft.body,
            senderName: config.senderName || config.platformName || undefined,
            customTransport: hasCustomOutbound ? input.customTransport : undefined,
          });
          status = 'sent';
          messageId = sent.id;
          provider = sent.provider;
        } catch (err) {
          status = 'failed';
          error = err instanceof Error ? err.message : 'Follow-up send failed.';
        }
      }

      followUps.push({
        id: `fu_${due.lead.id}_t${due.touchNumber}_${Date.now()}`,
        leadId: due.lead.id,
        companyName: due.lead.companyName,
        contactEmail: due.contactEmail,
        touchNumber: due.touchNumber,
        daysSinceLastOutbound: due.daysSinceLastOutbound,
        subject: draft.subject,
        body: draft.body,
        status,
        messageId,
        provider,
        error,
      });
    }
  }

  // Stage 4: Alert Webhook (Slack / Activepieces / n8n) on Hot Deals
  const hotReplies = processedReplies.filter((r) => r.classification.dealTemperature === 'hot');
  if (!simulationMode && config.alertWebhookUrl?.trim() && hotReplies.length > 0) {
    const hookRes = await fireHotDealWebhook({
      webhookUrl: config.alertWebhookUrl.trim(),
      cycleId,
      hotReplies,
    });
    if (!hookRes.ok && hookRes.error) {
      warnings.push(`Hot-deal alert webhook failed: ${hookRes.error}`);
    }
  }

  const d2cAssetsExtractedCount = processedReplies.reduce(
    (sum, r) =>
      sum +
      r.classification.assets.productUrls.length +
      r.classification.assets.couponCodes.length +
      r.classification.assets.commissionRates.length,
    0,
  );

  return {
    id: cycleId,
    startedAt,
    completedAt: new Date().toISOString(),
    mode: config.mode,
    simulationMode,
    inboxSource,
    scannedInboxCount: dedupedInbox.length,
    processedReplies,
    followUps,
    suppressedEmails: Array.from(new Set(newlySuppressed)),
    importedReferrals,
    summary: {
      hotDealsCount: hotReplies.length,
      d2cAssetsExtractedCount,
      repliesSentCount: processedReplies.filter(
        (r) => r.actionTaken === 'auto_reply_sent' || (r.actionTaken === 'import_referral_and_reply' && Boolean(r.sentMessageId)),
      ).length,
      repliesDraftedCount: processedReplies.filter(
        (r) =>
          (r.actionTaken === 'draft_reply_ready' ||
            (r.actionTaken === 'import_referral_and_reply' && !r.sentMessageId)) &&
          Boolean(r.replyBody),
      ).length,
      followUpsSentCount: followUps.filter((f) => f.status === 'sent').length,
      followUpsDraftedCount: followUps.filter((f) => f.status === 'draft_ready').length,
      optOutsSuppressedCount: newlySuppressed.length,
      referralsImportedCount: importedReferrals.length,
    },
    warnings,
  };
}
