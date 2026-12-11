export type PublicSeoPageSlug = 'overview' | 'docs' | 'pricing' | 'privacy' | 'terms';

interface PageContent {
  slug: PublicSeoPageSlug;
  title: string;
  description: string;
  heading: string;
  subtitle: string;
  bodyHtml: string;
}

const PAGES: Record<PublicSeoPageSlug, PageContent> = {
  overview: {
    slug: 'overview',
    title: 'Kova — Autonomous AI Agent & Engineering Workspace',
    description:
      'Kova combines live multi-step tool execution, Memory Vault, modular SKILL.md workflows, Local LLM privacy (Ollama, LM Studio, Ergo), and Artifact Studio.',
    heading: 'Autonomous AI engineering and research workspace.',
    subtitle:
      'Run grounded multi-step agent missions, verify TypeScript/Node tests in sandboxed execution, connect Local LLMs or cloud models, and deliver structured artifacts in one place.',
    bodyHtml: `
      <section class="grid">
        <article class="card">
          <h2>01. Workspace &amp; Artifact Studio</h2>
          <p>Launch multi-step missions backed by SOUL.md identity, lexical Memory Vault recall, and split-pane Artifact Studio for specs, tables, and TypeScript modules.</p>
        </article>
        <article class="card">
          <h2>02. Code Studio &amp; Verification Sandbox</h2>
          <p>Inspect project files, run deterministic esbuild bundling and <code>node --test</code> suites directly on the server, and inspect every failure exit code and diagnostic.</p>
        </article>
        <article class="card">
          <h2>03. Hybrid Cloud &amp; Local LLMs</h2>
          <p>Run zero-cost local inference on Ollama, LM Studio, vLLM, llama.cpp, or Amazon-FMR/Ergo-bf16, or switch seamlessly to server-proxied cloud APIs.</p>
        </article>
        <article class="card">
          <h2>04. Server Secrets &amp; Guardrails</h2>
          <p>Configure third-party API keys strictly server-side with SSRF private-IP filtering, response secret masking, Supervised mode approvals, and hard INR spend caps.</p>
        </article>
      </section>
      <section class="panel">
        <h2>Launch directly into Kova</h2>
        <p>No waiting list required. Start in local Demo Mode immediately or sign in with Google to sync sessions, Memory Vault entries, Skills, and Scheduled Tasks.</p>
        <p><a class="btn-primary" href="/">Open Kova Workspace</a> <a class="btn-secondary" href="/docs">Read Documentation</a></p>
      </section>
    `,
  },
  docs: {
    slug: 'docs',
    title: 'Documentation — Kova Autonomous AI Workspace',
    description:
      'Setup guide for Kova Workspace, Local LLMs (Ollama, LM Studio, Ergo), Code Studio testing sandbox, Server Secrets hub, and Scheduled Tasks.',
    heading: 'Kova Documentation & Quickstart',
    subtitle:
      'Everything needed to run missions, connect local models, verify code, and integrate external REST APIs safely.',
    bodyHtml: `
      <section class="panel">
        <h2>1. Workspace Pillars</h2>
        <ul>
          <li><strong>Workspace &amp; Artifacts:</strong> Multi-step ReAct loop with <code>Standard</code>, <code>Decision Auto</code>, and <code>Harness²</code> execution modes, plus Supervised approval checkpoints before mutating actions.</li>
          <li><strong>Code Studio &amp; Terminal:</strong> Edit files with unified diffs and verify builds via server-side <code>esbuild</code> + <code>node --test</code>, or bridge local commands via <code>kova-local-bridge.mjs</code>.</li>
          <li><strong>Memory Vault, Skills &amp; Soul:</strong> Persistent preferences, reusable <code>SKILL.md</code> playbooks, and editable <code>SOUL.md</code> autonomy &amp; budget controls.</li>
          <li><strong>Google Workspace &amp; Scheduled Tasks:</strong> Connect Gmail, Drive, Docs, Calendar, and Tasks using user-consented Google OAuth and trigger due tasks via <code>/api/cron/due</code>.</li>
        </ul>
      </section>
      <section class="panel">
        <h2>2. Running Free Local LLMs (Ollama / LM Studio / Ergo)</h2>
        <ol>
          <li>Install Ollama or LM Studio on your workstation and pull a model (for example <code>qwen2.5-coder:3b</code>).</li>
          <li>Allow browser origin access when prompted or open <strong>Model Engine</strong> in Kova to auto-detect <code>http://127.0.0.1:11434</code> or <code>http://127.0.0.1:1234</code>.</li>
          <li>For Hugging Face <code>Amazon-FMR/Ergo-bf16</code> weights, run <code>snapshot_download</code> via Python and serve an OpenAI-compatible local server.</li>
        </ol>
      </section>
      <section class="panel">
        <h2>3. Zero-Cost Background Cron Trigger</h2>
        <p>Trigger scheduled tasks externally from GitHub Actions or any free cron runner by sending a <code>POST /api/cron/due</code> request with <code>Authorization: Bearer &lt;CRON_SECRET&gt;</code>.</p>
      </section>
    `,
  },
  pricing: {
    slug: 'pricing',
    title: 'Pricing — Kova Autonomous AI Workspace',
    description:
      'Transparent pricing for Kova: Free Community Workspace with Local LLMs and bring-your-own API secrets, plus self-hosted team deployment.',
    heading: 'Simple, transparent pricing',
    subtitle:
      'Use Kova free with your local workstation LLMs or bring your own server-side API keys with hard budget caps.',
    bodyHtml: `
      <section class="grid">
        <article class="card">
          <h2>Starter (Free — ₹0 / month)</h2>
          <p class="price">₹0 <span>forever</span></p>
          <ul>
            <li>Full Workspace, Artifact Studio, Code Studio &amp; Terminal</li>
            <li>Unlimited Local LLM runs (Ollama, LM Studio, llama.cpp, vLLM)</li>
            <li>Demo Mode local browser storage + Google Sign-In cloud sync</li>
            <li>Hard INR budget guard &amp; token meter built in</li>
          </ul>
          <p><a class="btn-primary" href="/">Start Free in Workspace</a></p>
        </article>
        <article class="card">
          <h2>BYOK Server &amp; Self-Hosted</h2>
          <p class="price">Pay only your API provider</p>
          <ul>
            <li>Server-side secret proxy for Gemini, OpenAI, Anthropic, OpenRouter &amp; REST APIs</li>
            <li>Firebase Spark free tier or custom Firebase project persistence</li>
            <li>Deploy on Vercel Hobby, Cloud Run free tier, or your own Node 22 host</li>
            <li>External cron webhook support via <code>/api/cron/due</code></li>
          </ul>
          <p><a class="btn-secondary" href="/docs">View Self-Hosting Docs</a></p>
        </article>
      </section>
    `,
  },
  privacy: {
    slug: 'privacy',
    title: 'Privacy Policy — Kova Autonomous AI Workspace',
    description:
      'Privacy Policy explaining how Kova handles user data, Firebase persistence, Google Workspace OAuth permissions, and server-side API secrets.',
    heading: 'Privacy Policy',
    subtitle: 'Effective Date: December 10, 2026 · Domain: agentkova.com',
    bodyHtml: `
      <section class="panel">
        <h2>1. Information We Process</h2>
        <ul>
          <li><strong>Account Information:</strong> When you voluntarily sign in with Google (Firebase Authentication), Kova stores your user ID, display name, and verified email address to scope your private Workspace, Memory Vault, Skills, and Scheduled Tasks.</li>
          <li><strong>Workspace Content:</strong> Conversations, artifacts, memories, skills, and automations you create are saved locally in your browser in Demo Mode or inside your authenticated user scope when signed in.</li>
          <li><strong>Local LLM Mode:</strong> Prompts sent to local models (Ollama, LM Studio, llama.cpp, vLLM) stay between your browser and your local machine without traversing Kova cloud inference servers.</li>
        </ul>
      </section>
      <section class="panel">
        <h2>2. Google Workspace APIs &amp; Limited Use</h2>
        <p>When you explicitly authorize Google Workspace access (Gmail, Google Drive, Google Docs, Google Calendar, or Google Tasks), Kova uses your OAuth access token solely to perform the user-requested read or write action inside your active session. Kova does not sell Google user data, use Google Workspace data for advertising, or train generalized AI models on your private Workspace content.</p>
      </section>
      <section class="panel">
        <h2>3. API Keys &amp; Server Security</h2>
        <p>Server-side provider credentials are stored in server environment variables, never exposed to client browsers, and outbound proxy requests enforce HTTPS, private-IP SSRF blocks, and response secret redaction.</p>
      </section>
      <section class="panel">
        <h2>4. Data Deletion &amp; Contact</h2>
        <p>You may clear local workspace data directly in your browser or delete synced sessions, memories, skills, and automations inside the app at any time.</p>
      </section>
    `,
  },
  terms: {
    slug: 'terms',
    title: 'Terms of Service — Kova Autonomous AI Workspace',
    description:
      'Terms of Service governing access to and acceptable use of the Kova Autonomous AI Agent Workspace.',
    heading: 'Terms of Service',
    subtitle: 'Effective Date: December 10, 2026 · Domain: agentkova.com',
    bodyHtml: `
      <section class="panel">
        <h2>1. Acceptance of Terms</h2>
        <p>By accessing or using Kova (agentkova.com), you agree to comply with these Terms of Service and applicable laws.</p>
      </section>
      <section class="panel">
        <h2>2. User Responsibilities &amp; Autonomy Controls</h2>
        <ul>
          <li>You are responsible for prompts, connected external API keys, and actions approved under Supervised, Balanced, or Autonomous modes.</li>
          <li>Do not use Kova to attack private networks, bypass access controls, transmit unlawful spam, or violate third-party API terms.</li>
          <li>Always review AI-generated code, financial models, and outreach drafts before production deployment or external distribution.</li>
        </ul>
      </section>
      <section class="panel">
        <h2>3. Service Availability &amp; Disclaimers</h2>
        <p>Kova is provided on an &ldquo;as is&rdquo; and &ldquo;as available&rdquo; basis without warranties of uninterrupted availability, fitness for a particular purpose, or specific AI output accuracy.</p>
      </section>
    `,
  },
};

export function isPublicSeoPageSlug(value: string): value is PublicSeoPageSlug {
  return value === 'overview' || value === 'docs' || value === 'pricing' || value === 'privacy' || value === 'terms';
}

export function renderPublicSeoPage(slug: PublicSeoPageSlug, origin = 'https://www.agentkova.com'): string {
  const page = PAGES[slug];
  const canonicalUrl = `${origin.replace(/\/+$/, '')}/${page.slug}`;
  const jsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: page.title,
    description: page.description,
    url: canonicalUrl,
    isPartOf: {
      '@type': 'WebApplication',
      name: 'Kova',
      applicationCategory: 'DeveloperApplication',
      operatingSystem: 'All',
      url: origin,
    },
  });

  const navLink = (target: PublicSeoPageSlug, label: string) =>
    `<a href="/${target}"${target === slug ? ' aria-current="page" class="active"' : ''}>${label}</a>`;

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${page.title}</title>
    <meta name="description" content="${page.description}" />
    <link rel="canonical" href="${canonicalUrl}" />
    <meta property="og:type" content="website" />
    <meta property="og:title" content="${page.title}" />
    <meta property="og:description" content="${page.description}" />
    <meta property="og:url" content="${canonicalUrl}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${page.title}" />
    <meta name="twitter:description" content="${page.description}" />
    <link rel="icon" type="image/svg+xml" href="/icon.svg" />
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600&family=JetBrains+Mono:wght@400;500&family=Plus+Jakarta+Sans:wght@600;700&display=swap" rel="stylesheet" />
    <script type="application/ld+json">${jsonLd}</script>
    <style>
      :root { color-scheme: light; }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        font-family: "DM Sans", system-ui, -apple-system, sans-serif;
        background: #F8F9FA;
        color: #0F172A;
        line-height: 1.65;
      }
      header {
        background: #FFFFFF;
        border-bottom: 1px solid #E2E8F0;
      }
      .header-inner {
        max-width: 1080px;
        margin: 0 auto;
        padding: 0 24px;
        height: 60px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 24px;
      }
      .brand {
        font-family: "Plus Jakarta Sans", system-ui, sans-serif;
        font-weight: 700;
        font-size: 18px;
        color: #0F172A;
        text-decoration: none;
        white-space: nowrap;
      }
      nav {
        display: flex;
        align-items: center;
        gap: 20px;
        flex-wrap: wrap;
      }
      nav a {
        color: #475569;
        text-decoration: none;
        font-size: 14px;
        font-weight: 500;
        white-space: nowrap;
      }
      nav a:hover, nav a.active { color: #1D4ED8; }
      .cta {
        background: #1D4ED8;
        color: #FFFFFF;
        text-decoration: none;
        padding: 8px 14px;
        border-radius: 8px;
        font-size: 13px;
        font-weight: 600;
        white-space: nowrap;
      }
      main {
        max-width: 1080px;
        margin: 0 auto;
        padding: 48px 24px 72px;
      }
      h1, h2 {
        font-family: "Plus Jakarta Sans", system-ui, sans-serif;
        letter-spacing: -0.02em;
        margin-top: 0;
      }
      h1 { font-size: clamp(1.9rem, 3.6vw, 2.75rem); line-height: 1.15; margin-bottom: 12px; }
      .subtitle { color: #475569; font-size: 1.05rem; max-width: 72ch; margin-bottom: 32px; }
      .grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
        gap: 20px;
        margin-bottom: 28px;
      }
      .card, .panel {
        background: #FFFFFF;
        border: 1px solid #E2E8F0;
        border-radius: 12px;
        padding: 24px;
        margin-bottom: 20px;
      }
      .card h2, .panel h2 { font-size: 1.15rem; margin-bottom: 10px; }
      .price { font-family: "Plus Jakarta Sans", system-ui, sans-serif; font-size: 1.5rem; font-weight: 700; margin: 8px 0 14px; }
      .price span { font-size: 0.9rem; font-weight: 400; color: #64748B; }
      code {
        font-family: "JetBrains Mono", monospace;
        font-size: 0.86em;
        background: #F1F5F9;
        padding: 2px 6px;
        border-radius: 4px;
      }
      ul, ol { padding-left: 20px; margin: 10px 0; }
      li { margin-bottom: 6px; color: #334155; }
      .btn-primary, .btn-secondary {
        display: inline-block;
        padding: 10px 18px;
        border-radius: 8px;
        font-size: 14px;
        font-weight: 600;
        text-decoration: none;
        margin-right: 10px;
        margin-top: 8px;
      }
      .btn-primary { background: #1D4ED8; color: #FFFFFF; }
      .btn-secondary { background: #FFFFFF; color: #0F172A; border: 1px solid #CBD5E1; }
      footer {
        border-top: 1px solid #E2E8F0;
        background: #FFFFFF;
        padding: 24px;
      }
      .footer-inner {
        max-width: 1080px;
        margin: 0 auto;
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        gap: 16px;
        font-size: 13px;
        color: #64748B;
      }
      .footer-inner a { color: #475569; text-decoration: none; margin-left: 16px; }
      .footer-inner a:hover { color: #1D4ED8; }
    </style>
  </head>
  <body>
    <header>
      <div class="header-inner">
        <a href="/" class="brand">Kova</a>
        <nav aria-label="Primary navigation">
          ${navLink('overview', 'Overview')}
          ${navLink('docs', 'Docs')}
          ${navLink('pricing', 'Pricing')}
          ${navLink('privacy', 'Privacy')}
          ${navLink('terms', 'Terms')}
        </nav>
        <a href="/" class="cta">Open Workspace</a>
      </div>
    </header>
    <main>
      <h1>${page.heading}</h1>
      <p class="subtitle">${page.subtitle}</p>
      ${page.bodyHtml}
    </main>
    <footer>
      <div class="footer-inner">
        <span>Kova Autonomous AI Workspace</span>
        <div>
          <a href="/">Workspace</a>
          <a href="/overview">Overview</a>
          <a href="/docs">Docs</a>
          <a href="/pricing">Pricing</a>
          <a href="/privacy">Privacy Policy</a>
          <a href="/terms">Terms of Service</a>
        </div>
      </div>
    </footer>
  </body>
</html>`;
}

export function renderRobotsTxt(origin = 'https://www.agentkova.com'): string {
  const base = origin.replace(/\/+$/, '');
  return `User-agent: *\nAllow: /\nAllow: /overview\nAllow: /docs\nAllow: /pricing\nAllow: /privacy\nAllow: /terms\nDisallow: /api/\n\nSitemap: ${base}/sitemap.xml\n`;
}

export function renderSitemapXml(origin = 'https://www.agentkova.com'): string {
  const base = origin.replace(/\/+$/, '');
  const paths = ['/', '/overview', '/docs', '/pricing', '/privacy', '/terms'];
  const entries = paths
    .map((p) => `  <url><loc>${base}${p}</loc><changefreq>weekly</changefreq></url>`)
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>\n`;
}
