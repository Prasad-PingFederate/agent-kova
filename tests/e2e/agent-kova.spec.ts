import { expect, test, type Page } from '@playwright/test';

async function openSidebarView(page: Page, label: string, expandApps = false) {
  if (expandApps) {
    const appsBtn = page.locator('aside nav button').filter({ hasText: 'Apps' }).first();
    const appsExpanded = await appsBtn.getAttribute('aria-expanded');
    if (appsExpanded !== 'true') {
      await appsBtn.click();
    }
  }
  await page.locator('aside nav button').filter({ hasText: label }).first().click();
}

test.describe('Agent Kova — Full E2E Feature & UI Audit Suite', () => {
  test('TC-001..005: Workspace, navigation labels, primary CTA consistency, real .dark mode neutral inputs, typography >=12px, and zero page errors', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();

    // Activate true Tailwind `.dark` class via the real sidebar theme toggle button
    const darkToggle = page.getByLabel('Switch to dark appearance').first();
    await darkToggle.click();
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);

    const bodyText = await page.locator('body').innerText();
    for (const banned of ['Hermes & Harness', '+ noul', 'OpenClaw', 'Mem0', 'Twenty CRM', 'Firecrawl Markdown', '0-tok check']) {
      expect(bodyText).not.toContain(banned);
    }

    // Open Model Engine Hub modal from header/workspace chip and verify 3 unified engine cards
    await page.locator('aside button').filter({ hasText: /Model Engine|Gemini|Ollama|NVIDIA|Local/i }).first().click();
    await expect(page.getByText('Model Engine Hub')).toBeVisible();
    await expect(page.getByText('NVIDIA & Open Cloud')).toBeVisible();
    await page.getByLabel('Close model engine modal').click();

    // Verify all main views load cleanly with zero sub-12px interactive typography or horizontal overflow
    await openSidebarView(page, 'Device Monitor', true);
    const navLabels: Array<[string, boolean]> = [
      ['Workspace', false],
      ['Workflow Studio', false],
      ['Sales Agent', false],
      ['Code Studio', false],
      ['CI Autopilot', false],
      ['Terminal', false],
      ['Google Workspace', false],
      ['Scheduled Tasks', false],
      ['Memory Vault', false],
      ['Skills Registry', false],
      ['Soul & Identity', false],
      ['Sparks Studio', true],
      ['Creative Studio', true],
      ['Decision Model', true],
    ];

    for (const [label, isApp] of navLabels) {
      await openSidebarView(page, label, isApp);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `Desktop overflow on ${label}`).toBeLessThanOrEqual(2);

      // Assert dark-mode inputs/selects have neutral RGB (no navy/blue cast where B - R > 12)
      const blueTintedInputs = await page.evaluate(() => {
        const bad: Array<{ tag: string; bg: string }> = [];
        for (const el of document.querySelectorAll('main input, main select, main textarea')) {
          const st = getComputedStyle(el);
          if (st.display === 'none' || st.visibility === 'hidden' || (el as HTMLElement).offsetWidth === 0) continue;
          const m = st.backgroundColor.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
          if (!m) continue;
          const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])];
          if (r === 0 && g === 0 && b === 0) continue;
          if (b - r > 12) bad.push({ tag: el.tagName, bg: st.backgroundColor });
        }
        return bad.slice(0, 5);
      });
      expect(blueTintedInputs, `Blue-tinted dark input on ${label}`).toEqual([]);

      const smallFonts = await page.evaluate(() => {
        const bad: Array<{ tag: string; text: string; fs: number }> = [];
        for (const el of document.querySelectorAll('button, a, label, input, select, p, span')) {
          const st = getComputedStyle(el);
          if (st.display === 'none' || st.visibility === 'hidden' || (el as HTMLElement).offsetWidth === 0) continue;
          const txt = (el as HTMLElement).innerText?.trim() || '';
          if (!txt) continue;
          const fs = parseFloat(st.fontSize);
          if (fs > 0 && fs < 11.5) bad.push({ tag: el.tagName, text: txt.slice(0, 30), fs });
        }
        return bad.slice(0, 5);
      });
      expect(smallFonts, `Sub-12px font on ${label}`).toEqual([]);
    }

    expect(pageErrors).toEqual([]);
  });

  test('TC-006..010: Workflow Studio canvas fit (all 6 nodes unclipped), tabs, and deterministic DAG execution', async ({ page }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await openSidebarView(page, 'Workflow Studio');

    const metrics = await page.evaluate(() => {
      const surf = document.querySelector('[data-testid="workflow-canvas-surface"]');
      if (!surf) return null;
      const sr = surf.getBoundingClientRect();
      const nodes = Array.from(surf.querySelectorAll('.cursor-grab'));
      let maxR = 0;
      for (const n of nodes) {
        const r = n.getBoundingClientRect();
        if (r.right > maxR) maxR = r.right;
      }
      return { surfRight: sr.right, nodeCount: nodes.length, maxNodeRight: maxR, clipped: maxR > sr.right + 4 };
    });
    expect(metrics).not.toBeNull();
    expect(metrics!.nodeCount).toBeGreaterThanOrEqual(4);
    expect(metrics!.clipped).toBe(false);

    // Execute the default deterministic RAG-template routing workflow
    await page.getByRole('button', { name: 'Run Workflow' }).click();
    await expect(page.getByTestId('workflow-final-output')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('workflow-final-output')).toContainText(/Portronics|India D2C|Route/i);

    // Switch through Workflow Studio tabs
    await page.getByRole('tab', { name: /Knowledge \(RAG\)/i }).click();
    await page.getByRole('tab', { name: /Prompt IDE/i }).click();
    await page.getByRole('tab', { name: /Logs & API/i }).click();
  });

  test('TC-011..014: Code Studio desktop verification + standalone terminal command execution & single Clear button', async ({ page }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await openSidebarView(page, 'Code Studio');

    await expect(page.locator('textarea').first()).toBeVisible();
    await page.getByRole('button', { name: /Run Tests/i }).first().click();
    await expect(page.getByText(/Passed|failed|Verified/i).first()).toBeVisible({ timeout: 20_000 });

    // Switch to Terminal and run virtual shell commands + single Clear button check
    await openSidebarView(page, 'Terminal');
    const clearButtons = await page.locator("main button:has-text('Clear'), header button:has-text('Clear')").count();
    expect(clearButtons).toBe(1);

    const termInput = page.getByLabel('Terminal command input');
    await termInput.fill('help');
    await termInput.press('Enter');
    await expect(page.locator('main')).toContainText(/git status|ollama|ls/i);

    await termInput.fill('git status');
    await termInput.press('Enter');
    await expect(page.locator('main')).toContainText(/branch|clean|working/i);
  });

  test('TC-015..018: CI Autopilot "No data yet" KPI and simulated 2h failed run capture + failure triage', async ({ page }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await openSidebarView(page, 'CI Autopilot');

    const mainText = await page.locator('main').innerText();
    expect(mainText).toContain('No data yet');
    expect(mainText).not.toContain('100%\n');

    await page.getByRole('button', { name: /Simulate Failed Run/i }).first().click();
    await expect(page.getByText(/Retry Flaky Jobs/i)).toBeVisible();
    await expect(page.getByText(/Auto-Fix/i).first()).toBeVisible();
  });

  test('TC-019..024: OpenSky Voice/Command bar, privacy route badge, Numbers toggle, and Ask-First safety gate', async ({ page }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await openSidebarView(page, 'Device Monitor', true);

    await expect(page.getByText('Desktop Voice & Command Bar')).toBeVisible();
    const cmdInput = page.getByLabel('Desktop voice or text command');

    // Local zero-latency command
    await cmdInput.fill('Hey Sky, open Google Chrome');
    await cmdInput.press('Enter');
    await expect(page.locator('main')).toContainText('0-ms Local Command');
    await expect(page.locator('main')).toContainText(/chrome/i);

    // Numbers toggle command
    await cmdInput.fill('hide numbers');
    await cmdInput.press('Enter');
    await expect(page.getByRole('button', { name: /Show Numbers/i })).toBeVisible();

    await cmdInput.fill('show numbers');
    await cmdInput.press('Enter');
    await expect(page.getByRole('button', { name: /Numbers On/i })).toBeVisible();

    // Ask-First review gate triggered on destructive input + voice/click cancellation
    await cmdInput.fill('type rm -rf /');
    await cmdInput.press('Enter');
    const reviewDialog = page.getByRole('alertdialog', { name: 'Desktop action approval review' });
    await expect(reviewDialog).toBeVisible();
    await expect(reviewDialog).toContainText(/Risk: (RUN|DELETE)/i);

    await reviewDialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(reviewDialog).toBeHidden();

    // Verify Web Agent & OS Bridge tab renders OpenSky companion bridge download
    await page.getByRole('tab', { name: /Web Agent & OS Bridge/i }).click();
    await expect(page.getByRole('button', { name: /Download kova-local-bridge\.mjs/i })).toBeVisible();
  });

  test('TC-025..030: Decision Model "+ Yes / No", Sales Agent clean UI, Google Workspace single CTA & Memory/Skills views', async ({ page }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    // Decision Model
    await openSidebarView(page, 'Decision Model', true);
    const decText = await page.locator('main').innerText();
    expect(decText).toContain('Yes / No');
    expect(decText.toLowerCase()).not.toContain('noul');
    await page.getByRole('button', { name: /Yes \/ No/i }).first().click();

    // Sales Agent clean branding & navigation
    await openSidebarView(page, 'Sales Agent');
    const salesText = await page.locator('main').innerText();
    for (const banned of ['OpenClaw', 'Mem0', 'Twenty CRM', 'Firecrawl', 'CrewAI']) {
      expect(salesText).not.toContain(banned);
    }

    // Google Workspace single Sign-In button check
    await openSidebarView(page, 'Google Workspace');
    const signInCount = await page
      .locator("button:has-text('Sign in with Google'), button:has-text('Connect Google')")
      .count();
    expect(signInCount).toBeLessThanOrEqual(1);

    // Skills Registry neutral starter pack check
    await openSidebarView(page, 'Skills Registry');
    await expect(page.locator('main')).not.toContainText('Hermes');
    await page.getByRole('button', { name: /Starter Hub/i }).click();
    await expect(page.locator('main')).toContainText('Featured Skills Starter Pack');
    await expect(page.locator('main')).not.toContainText('Hermes');

    // Scheduled Tasks non-jargon gate label check
    await openSidebarView(page, 'Scheduled Tasks');
    await page.getByRole('button', { name: 'New Task' }).first().click();
    await expect(page.locator('body')).toContainText('Decision Condition Gate');
    await expect(page.locator('body')).not.toContainText('0-tok check');
  });
});

test.describe('Agent Kova — Mobile Viewport (375x812) Responsive Suite', () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test('TC-031..035: Mobile drawer navigation, Code Studio full editor visibility, and zero horizontal overflow', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/', { waitUntil: 'domcontentloaded' });

    const mobileTargets: Array<[string, boolean]> = [
      ['Code Studio', false],
      ['Workflow Studio', false],
      ['CI Autopilot', false],
      ['Sales Agent', false],
      ['Device Monitor', true],
    ];

    for (const [label, isApp] of mobileTargets) {
      await page.getByLabel('Open navigation menu').click();
      if (isApp) {
        const appsBtn = page.locator('div.fixed button').filter({ hasText: 'Apps' }).first();
        if ((await appsBtn.getAttribute('aria-expanded')) !== 'true') {
          await appsBtn.click();
        }
      }
      await page.locator('div.fixed button').filter({ hasText: label }).first().click();

      const mOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(mOverflow, `Mobile overflow on ${label}`).toBeLessThanOrEqual(2);

      if (label === 'Code Studio') {
        const editor = page.locator('textarea').first();
        await expect(editor).toBeVisible();
        const box = await editor.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.height).toBeGreaterThanOrEqual(180);
        expect(box!.width).toBeGreaterThanOrEqual(280);
      }
    }

    expect(pageErrors).toEqual([]);
  });
});

test.describe('Agent Kova — Action Approvals & Governance Suite', () => {
  test('TC-036..038: Soul & Identity approval policy controls and Needs You inbox / 4-scope approval cards', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/', { waitUntil: 'domcontentloaded' });

    // Seed an unresolved pending approval in workspace localStorage so Needs You inbox renders live
    await page.evaluate(() => {
      const raw = window.localStorage.getItem('kova_workspace_v1');
      if (!raw) return;
      const snap = JSON.parse(raw);
      const sessId = snap.sessions[0]?.id || 'sess_kova_blueprint';
      snap.messagesBySession[sessId] = [
        {
          id: 'msg_e2e_user_appr',
          sessionId: sessId,
          role: 'user',
          content: 'Send release webhook to Slack',
          createdAt: new Date().toISOString(),
        },
        {
          id: 'msg_e2e_assistant_appr',
          sessionId: sessId,
          role: 'assistant',
          content: 'Paused while awaiting your decision.',
          pendingApprovals: [
            {
              id: 'external_api_call::{"method":"POST","url":"https://hooks.slack.com/services/T0/B0/X"}',
              toolName: 'external_api_call',
              category: 'external_send',
              riskLevel: 'high',
              actionSummary: 'POST https://hooks.slack.com/services/T0/B0/X',
              reason: 'Mutating POST request to an external API requires confirmation before sending.',
              args: { method: 'POST', url: 'https://hooks.slack.com/services/T0/B0/X' },
            },
          ],
          createdAt: new Date().toISOString(),
        },
      ];
      window.localStorage.setItem('kova_workspace_v1', JSON.stringify(snap));
    });

    await page.reload({ waitUntil: 'domcontentloaded' });

    // Verify Needs You banner + 4-scope approval buttons in Workspace
    const inbox = page.getByLabel('Needs you approval inbox');
    await expect(inbox).toBeVisible();
    await expect(inbox).toContainText('Needs you · 1');
    await expect(inbox.getByRole('button', { name: 'Allow once' })).toBeVisible();
    await expect(inbox.getByRole('button', { name: 'Allow for conversation' })).toBeVisible();
    await expect(inbox.getByRole('button', { name: 'Always allow' })).toBeVisible();
    await expect(inbox.getByRole('button', { name: 'Reject' })).toBeVisible();

    // Reject via Needs You inbox and confirm card resolves cleanly
    await inbox.getByRole('button', { name: 'Reject' }).click();
    await expect(inbox).toHaveCount(0);
    await expect(page.locator('main')).toContainText('Rejected');

    // Open Soul & Identity -> verify Action Approvals & Governance controls & persistence
    await openSidebarView(page, 'Soul & Identity');
    const panel = page.getByLabel('Action Approvals and Governance');
    await expect(panel).toBeVisible();
    await panel.getByRole('button', { name: /Every change/i }).click();
    await panel.getByLabel('Close External Sends (POST / PUT / PATCH)').check();
    await expect(panel).toContainText('Recent Approval Decisions');
    await expect(panel).toContainText('POST https://hooks.slack.com/services/T0/B0/X');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await openSidebarView(page, 'Soul & Identity');
    const panelAfter = page.getByLabel('Action Approvals and Governance');
    await expect(panelAfter.getByRole('button', { name: /Every change/i })).toHaveAttribute('aria-pressed', 'true');
    await expect(panelAfter.getByLabel('Close External Sends (POST / PUT / PATCH)')).toBeChecked();

    expect(pageErrors).toEqual([]);
  });
});
