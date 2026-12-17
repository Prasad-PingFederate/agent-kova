import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getSalesTabMeta,
  SALES_WORKFLOW_STAGES,
  SALES_WORKFLOW_TABS,
} from './salesWorkflowNav';

test('Sales Agent workflow tabs are ordered sequentially 1 through 11 without duplicates', () => {
  assert.equal(SALES_WORKFLOW_TABS.length, 11);
  assert.equal(SALES_WORKFLOW_TABS[0].id, 'offer');
  assert.equal(SALES_WORKFLOW_TABS[1].id, 'market_research');
  assert.equal(SALES_WORKFLOW_TABS[2].id, 'research');

  const steps = SALES_WORKFLOW_TABS.map((t) => t.step);
  assert.deepEqual(steps, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);

  const ids = new Set(SALES_WORKFLOW_TABS.map((t) => t.id));
  assert.equal(ids.size, 11);

  for (const tab of SALES_WORKFLOW_TABS) {
    assert.ok(tab.detail.trim().length > 20, `Expected descriptive tooltip for ${tab.id}`);
  }
});

test('Sales Agent stage groups cover all 11 tabs in ascending order', () => {
  assert.equal(SALES_WORKFLOW_STAGES.length, 4);
  const flattened = SALES_WORKFLOW_STAGES.flatMap((s) => s.tabs.map((t) => t.id));
  assert.deepEqual(
    flattened,
    SALES_WORKFLOW_TABS.map((t) => t.id),
  );
  assert.equal(getSalesTabMeta('closing').step, 8);
});
