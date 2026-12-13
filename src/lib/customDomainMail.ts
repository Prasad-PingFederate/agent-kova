import { sanitizeEmailAddress } from './salesEngine';

export type CustomMailProviderId =
  | 'brevo'
  | 'resend'
  | 'zoho_com'
  | 'zoho_in'
  | 'zoho_eu'
  | 'google_workspace'
  | 'microsoft_365'
  | 'hostinger'
  | 'custom_smtp';

export interface CustomMailProviderPreset {
  id: CustomMailProviderId;
  name: string;
  badge: string;
  summary: string;
  mode: 'api' | 'smtp';
  dailyFreeLimit: string;
  smtpHost?: string;
  smtpPort?: number;
  imapHost?: string;
  imapPort?: number;
  spfInclude: string;
  dkimHint: string;
  consoleUrl: string;
  consoleLabel: string;
  setupSteps: string[];
}

export interface CustomSenderProfile {
  providerId: CustomMailProviderId;
  senderName: string;
  fromEmail: string;
  replyToEmail: string;
  customSmtpHost?: string;
  customSmtpPort?: number;
  customImapHost?: string;
  customImapPort?: number;
}

export interface DomainDnsCheckResult {
  domain: string;
  checkedAt: string;
  mxRecords: Array<{ exchange: string; priority: number }>;
  detectedInboxProvider: string;
  hasMx: boolean;
  spfRecord: string | null;
  spfIncludesProvider: boolean;
  recommendedMergedSpf: string;
  dmarcRecord: string | null;
  recommendedDmarc: string;
  readinessScore: number;
  statusLabel: 'ready' | 'partial' | 'needs_dns';
  issues: string[];
}

export const CUSTOM_MAIL_PROVIDERS: CustomMailProviderPreset[] = [
  {
    id: 'brevo',
    name: 'Brevo API + Free Inbox',
    badge: '300/day Free',
    summary:
      'Best $0 setup for any custom domain: Brevo sends up to 300 emails/day via API while your existing inbox (Zoho Free, Gmail, Cloudflare, GoDaddy) receives all replies.',
    mode: 'api',
    dailyFreeLimit: '300 emails/day free forever',
    spfInclude: 'include:spf.brevo.com',
    dkimHint: 'Add Brevo’s 2 DKIM CNAME/TXT records under Brevo → Senders, Domains & IPs → Domains.',
    consoleUrl: 'https://app.brevo.com/settings/keys/api',
    consoleLabel: 'Open Brevo API Keys',
    setupSteps: [
      'Authenticate your domain under Brevo → Senders, Domains & IPs → Domains (supports 1-click GoDaddy/Cloudflare DNS).',
      'Verify your sender email (e.g. sales@yourdomain.com) under Senders using the code sent to your inbox.',
      'Create a Restricted API Key with Transactional Email = All, then add BREVO_API_KEY and SMTP_FROM to Vercel / Settings → Secrets.',
    ],
  },
  {
    id: 'resend',
    name: 'Resend API + Free Inbox',
    badge: '100/day Free',
    summary:
      'Fast transactional API (3,000 emails/month free) with automatic DKIM & SPF verification for any custom domain.',
    mode: 'api',
    dailyFreeLimit: '100 emails/day (3,000/mo free)',
    spfInclude: 'include:amazonses.com',
    dkimHint: 'Add the 3 DKIM/SPF DNS records shown under Resend → Domains → Add Domain.',
    consoleUrl: 'https://resend.com/domains',
    consoleLabel: 'Open Resend Domains',
    setupSteps: [
      'Add your custom domain in Resend → Domains and paste the DKIM & SPF records in your DNS manager.',
      'Wait for green Verified status in Resend.',
      'Create a Sending Access API key and add RESEND_API_KEY + SMTP_FROM to Vercel / Settings → Secrets.',
    ],
  },
  {
    id: 'zoho_com',
    name: 'Zoho Mail (Global .com)',
    badge: 'SMTP + IMAP',
    summary:
      'Direct SMTP sending + automatic IMAP reply sync on Zoho Mail Lite/Workplace (.com US data center).',
    mode: 'smtp',
    dailyFreeLimit: 'Paid Lite (~$1/mo) required for SMTP/IMAP',
    smtpHost: 'smtppro.zoho.com',
    smtpPort: 465,
    imapHost: 'imappro.zoho.com',
    imapPort: 993,
    spfInclude: 'include:zoho.com',
    dkimHint: 'Enable DKIM under Zoho Mail Admin → Domains → Email Configuration → DKIM.',
    consoleUrl: 'https://accounts.zoho.com/home#security/security_pwd',
    consoleLabel: 'Open Zoho App Passwords',
    setupSteps: [
      'Enable IMAP Access in mail.zoho.com → Settings → Mail Accounts → your custom email.',
      'Generate an App Password in accounts.zoho.com → Security → App Passwords.',
      'Add SMTP_* and IMAP_* variables below to Vercel / Settings → Secrets and redeploy.',
    ],
  },
  {
    id: 'zoho_in',
    name: 'Zoho Mail (India .in)',
    badge: 'SMTP + IMAP',
    summary:
      'Direct SMTP sending + IMAP reply sync for Zoho Mail India (.in) mailboxes.',
    mode: 'smtp',
    dailyFreeLimit: 'Paid Lite (₹59/mo) required for SMTP/IMAP',
    smtpHost: 'smtppro.zoho.in',
    smtpPort: 465,
    imapHost: 'imappro.zoho.in',
    imapPort: 993,
    spfInclude: 'include:zoho.in',
    dkimHint: 'Enable DKIM under Zoho Mail Admin (.in) → Domains → Email Configuration → DKIM.',
    consoleUrl: 'https://accounts.zoho.in/home#security/security_pwd',
    consoleLabel: 'Open Zoho India App Passwords',
    setupSteps: [
      'Enable IMAP Access in mail.zoho.in → Settings → Mail Accounts.',
      'Generate an App Password in accounts.zoho.in → Security → App Passwords.',
      'Add SMTP_* and IMAP_* variables below to Vercel / Settings → Secrets and redeploy.',
    ],
  },
  {
    id: 'zoho_eu',
    name: 'Zoho Mail (Europe .eu)',
    badge: 'SMTP + IMAP',
    summary:
      'Direct SMTP sending + IMAP reply sync for Zoho Mail Europe (.eu) mailboxes.',
    mode: 'smtp',
    dailyFreeLimit: 'Paid Lite required for SMTP/IMAP',
    smtpHost: 'smtppro.zoho.eu',
    smtpPort: 465,
    imapHost: 'imappro.zoho.eu',
    imapPort: 993,
    spfInclude: 'include:zoho.eu',
    dkimHint: 'Enable DKIM under Zoho Mail Admin (.eu) → Domains → Email Configuration → DKIM.',
    consoleUrl: 'https://accounts.zoho.eu/home#security/security_pwd',
    consoleLabel: 'Open Zoho EU App Passwords',
    setupSteps: [
      'Enable IMAP Access in mail.zoho.eu → Settings → Mail Accounts.',
      'Generate an App Password in accounts.zoho.eu → Security → App Passwords.',
      'Add SMTP_* and IMAP_* variables below to Vercel / Settings → Secrets and redeploy.',
    ],
  },
  {
    id: 'google_workspace',
    name: 'Google Workspace Custom Domain',
    badge: 'SMTP + IMAP',
    summary:
      'Send & sync replies from your Google Workspace domain mailbox (e.g. you@yourcompany.com) via App Password or OAuth.',
    mode: 'smtp',
    dailyFreeLimit: 'Up to 2,000 emails/day (Workspace)',
    smtpHost: 'smtp.gmail.com',
    smtpPort: 465,
    imapHost: 'imap.gmail.com',
    imapPort: 993,
    spfInclude: 'include:_spf.google.com',
    dkimHint: 'Generate DKIM key in Google Admin Console → Apps → Gmail → Authenticate email.',
    consoleUrl: 'https://myaccount.google.com/apppasswords',
    consoleLabel: 'Open Google App Passwords',
    setupSteps: [
      'Turn on 2-Step Verification on your Google Workspace mailbox and enable IMAP in Gmail settings.',
      'Create a 16-character App Password at myaccount.google.com/apppasswords.',
      'Add SMTP_* and IMAP_* variables below to Vercel / Settings → Secrets and redeploy.',
    ],
  },
  {
    id: 'microsoft_365',
    name: 'Microsoft 365 / Outlook Business',
    badge: 'SMTP + IMAP',
    summary:
      'Connect any Microsoft 365 / Exchange Online custom domain mailbox via authenticated SMTP & IMAP.',
    mode: 'smtp',
    dailyFreeLimit: 'Up to 10,000 recipients/day (M365)',
    smtpHost: 'smtp.office365.com',
    smtpPort: 587,
    imapHost: 'outlook.office365.com',
    imapPort: 993,
    spfInclude: 'include:spf.protection.outlook.com',
    dkimHint: 'Enable DKIM in Microsoft 365 Defender → Policies & rules → Email authentication.',
    consoleUrl: 'https://admin.microsoft.com/',
    consoleLabel: 'Open Microsoft 365 Admin',
    setupSteps: [
      'Enable Authenticated SMTP for your mailbox in Microsoft 365 Admin Center → Active Users → Mail → Manage email apps.',
      'Generate an App Password (if MFA is enabled) in Microsoft Account Security.',
      'Add SMTP_* and IMAP_* variables below to Vercel / Settings → Secrets and redeploy.',
    ],
  },
  {
    id: 'hostinger',
    name: 'Hostinger / Titan / cPanel Mail',
    badge: 'SMTP + IMAP',
    summary:
      'Direct SMTP + IMAP integration for Hostinger Business Email, Titan, Namecheap PrivateEmail, or GoDaddy cPanel.',
    mode: 'smtp',
    dailyFreeLimit: 'Depends on host plan (typically 200–1,000/day)',
    smtpHost: 'smtp.hostinger.com',
    smtpPort: 465,
    imapHost: 'imap.hostinger.com',
    imapPort: 993,
    spfInclude: 'include:_spf.mail.hostinger.com',
    dkimHint: 'Enable DKIM & SPF inside your Hostinger / Titan / cPanel Email Deliverability panel.',
    consoleUrl: 'https://hpanel.hostinger.com/',
    consoleLabel: 'Open Hostinger hPanel',
    setupSteps: [
      'Confirm your mailbox SMTP/IMAP hostnames in your hosting Email Accounts settings.',
      'Ensure SPF, DKIM, and DMARC records are active in your DNS zone.',
      'Add SMTP_* and IMAP_* variables below to Vercel / Settings → Secrets and redeploy.',
    ],
  },
  {
    id: 'custom_smtp',
    name: 'Any Custom SMTP / AWS SES / Mailgun',
    badge: 'Universal',
    summary:
      'Works with AWS SES, Postmark, Mailgun, Fastmail, Proton Bridge, or any self-hosted custom domain mail server.',
    mode: 'smtp',
    dailyFreeLimit: 'Provider-defined sending quota',
    smtpHost: 'smtp.yourdomain.com',
    smtpPort: 587,
    imapHost: 'imap.yourdomain.com',
    imapPort: 993,
    spfInclude: 'mx',
    dkimHint: 'Add your mail server’s DKIM TXT/CNAME record to your domain DNS.',
    consoleUrl: '',
    consoleLabel: '',
    setupSteps: [
      'Copy your mail provider’s SMTP host, port (465 or 587), and username/password.',
      'Verify your domain’s MX, SPF, DKIM, and DMARC records in DNS.',
      'Add SMTP_* (and optional IMAP_*) variables below to Vercel / Settings → Secrets and redeploy.',
    ],
  },
];

const BLOCKED_INTERNAL_TLDS = new Set([
  'localhost',
  'local',
  'internal',
  'lan',
  'home',
  'corp',
  'localdomain',
  'arpa',
  'invalid',
  'test',
  'example',
]);

const DOMAIN_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export function extractValidPublicDomain(rawInput: string): string | null {
  const trimmed = (rawInput ?? '').trim().toLowerCase();
  if (!trimmed || trimmed.length > 253) return null;

  let candidate = trimmed;
  if (candidate.includes('@')) {
    const cleanEmail = sanitizeEmailAddress(candidate);
    if (!cleanEmail) return null;
    candidate = cleanEmail.split('@')[1] ?? '';
  } else {
    candidate = candidate
      .replace(/^https?:\/\//i, '')
      .split(/[/?#:\s]/)[0]
      .replace(/^www\./i, '')
      .replace(/\.+$/, '');
  }

  if (!candidate || candidate.length > 253) return null;
  if (!DOMAIN_REGEX.test(candidate)) return null;
  // Reject bare IPv4-like strings
  if (/^\d+(?:\.\d+)+$/.test(candidate)) return null;

  const labels = candidate.split('.');
  const tld = labels[labels.length - 1] ?? '';
  if (tld.length < 2 || BLOCKED_INTERNAL_TLDS.has(tld)) return null;

  return candidate;
}

export function getCustomMailProvider(providerId: string | undefined): CustomMailProviderPreset {
  return (
    CUSTOM_MAIL_PROVIDERS.find((p) => p.id === providerId) ?? CUSTOM_MAIL_PROVIDERS[0]
  );
}

export function detectInboxProviderFromMx(
  mxRecords: Array<{ exchange: string; priority: number }>,
): string {
  if (!mxRecords || mxRecords.length === 0) return 'None detected';
  const joined = mxRecords.map((m) => m.exchange.toLowerCase()).join(' ');
  if (joined.includes('zoho.in')) return 'Zoho Mail (India .in)';
  if (joined.includes('zoho.eu')) return 'Zoho Mail (Europe .eu)';
  if (joined.includes('zoho.com') || joined.includes('zohomail')) return 'Zoho Mail (Global .com)';
  if (joined.includes('google.com') || joined.includes('googlemail.com')) return 'Google Workspace';
  if (joined.includes('outlook.com') || joined.includes('protection.outlook')) return 'Microsoft 365';
  if (joined.includes('hostinger.com')) return 'Hostinger Mail';
  if (joined.includes('titan.email')) return 'Titan Email';
  if (joined.includes('privateemail.com')) return 'Namecheap PrivateEmail';
  if (joined.includes('secureserver.net')) return 'GoDaddy Email';
  if (joined.includes('cloudflare.net')) return 'Cloudflare Email Routing';
  if (joined.includes('fastmail.com')) return 'Fastmail';
  if (joined.includes('protonmail.ch')) return 'Proton Mail';
  return `Custom MX (${mxRecords[0].exchange})`;
}

export function inferSpfIncludeForMx(
  mxRecords: Array<{ exchange: string; priority: number }>,
): string | null {
  const joined = mxRecords.map((m) => m.exchange.toLowerCase()).join(' ');
  if (joined.includes('zoho.in')) return 'include:zoho.in';
  if (joined.includes('zoho.eu')) return 'include:zoho.eu';
  if (joined.includes('zoho.com') || joined.includes('zohomail')) return 'include:zoho.com';
  if (joined.includes('google.com') || joined.includes('googlemail.com')) return 'include:_spf.google.com';
  if (joined.includes('outlook.com') || joined.includes('protection.outlook')) return 'include:spf.protection.outlook.com';
  if (joined.includes('hostinger.com')) return 'include:_spf.mail.hostinger.com';
  if (joined.includes('titan.email')) return 'include:spf.titan.email';
  return null;
}

export function buildMergedSpfRecord(params: {
  existingSpf: string | null;
  providerInclude: string;
  mxInclude?: string | null;
}): string {
  const tokens: string[] = [];
  const seen = new Set<string>();
  let qualifier = '~all';

  const addToken = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    if (/^[-~?+]all$/i.test(clean)) {
      qualifier = clean.toLowerCase();
      return;
    }
    if (/^v=spf1$/i.test(clean)) return;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      tokens.push(clean);
    }
  };

  if (params.existingSpf) {
    for (const part of params.existingSpf.split(/\s+/)) {
      addToken(part);
    }
  }

  if (params.mxInclude) {
    addToken(params.mxInclude);
  }
  if (params.providerInclude) {
    addToken(params.providerInclude);
  }

  return ['v=spf1', ...tokens, qualifier].join(' ');
}

export function buildRecommendedDmarcRecord(domain: string, reportEmail?: string): string {
  const cleanEmail = sanitizeEmailAddress(reportEmail) || `dmarc@${domain}`;
  return `v=DMARC1; p=none; rua=mailto:${cleanEmail}`;
}

export function buildProviderEnvSnippet(profile: CustomSenderProfile): string {
  const preset = getCustomMailProvider(profile.providerId);
  const cleanEmail = sanitizeEmailAddress(profile.fromEmail) || 'partnerships@yourdomain.com';
  const domain = extractValidPublicDomain(cleanEmail) || 'yourdomain.com';

  if (preset.id === 'brevo') {
    return [
      '# Brevo API (300/day Free) — paste in Vercel Environment Variables (Production)',
      'BREVO_API_KEY=xkeysib-your-brevo-api-key',
      `SMTP_FROM=${cleanEmail}`,
      `ALLOWED_SENDER_DOMAINS=${domain}`,
    ].join('\n');
  }

  if (preset.id === 'resend') {
    return [
      '# Resend API (100/day Free) — paste in Vercel Environment Variables (Production)',
      'RESEND_API_KEY=re_your_resend_api_key',
      `SMTP_FROM=${cleanEmail}`,
      `ALLOWED_SENDER_DOMAINS=${domain}`,
    ].join('\n');
  }

  const smtpHost =
    preset.id === 'custom_smtp'
      ? (profile.customSmtpHost?.trim() || preset.smtpHost || 'smtp.yourdomain.com')
      : (preset.smtpHost || 'smtp.yourdomain.com');
  const smtpPort =
    preset.id === 'custom_smtp'
      ? (profile.customSmtpPort || preset.smtpPort || 587)
      : (preset.smtpPort || 465);
  const imapHost =
    preset.id === 'custom_smtp'
      ? (profile.customImapHost?.trim() || preset.imapHost || '')
      : (preset.imapHost || '');
  const imapPort =
    preset.id === 'custom_smtp'
      ? (profile.customImapPort || preset.imapPort || 993)
      : (preset.imapPort || 993);

  const lines = [
    `# ${preset.name} — paste in Vercel Environment Variables (Production)`,
    `SMTP_HOST=${smtpHost}`,
    `SMTP_PORT=${smtpPort}`,
    `SMTP_USER=${cleanEmail}`,
    'SMTP_PASS=your-app-password',
    `SMTP_FROM=${cleanEmail}`,
    `ALLOWED_SENDER_DOMAINS=${domain}`,
  ];

  if (imapHost) {
    lines.push(
      `IMAP_HOST=${imapHost}`,
      `IMAP_PORT=${imapPort}`,
      `IMAP_USER=${cleanEmail}`,
      'IMAP_PASS=your-app-password',
    );
  }

  return lines.join('\n');
}

export function isDomainAllowedForSenderOverride(params: {
  requestedFromEmail: string;
  defaultFromEmail: string;
  allowedDomainsEnv?: string;
}): boolean {
  const cleanRequested = sanitizeEmailAddress(params.requestedFromEmail);
  if (!cleanRequested) return false;
  const reqDomain = extractValidPublicDomain(cleanRequested);
  if (!reqDomain) return false;

  const allowedSet = new Set<string>();
  const defaultDomain = extractValidPublicDomain(params.defaultFromEmail);
  if (defaultDomain) allowedSet.add(defaultDomain);

  for (const part of (params.allowedDomainsEnv ?? '').split(/[,;\s]+/)) {
    const d = extractValidPublicDomain(part);
    if (d) allowedSet.add(d);
  }

  return allowedSet.has(reqDomain);
}
