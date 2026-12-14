import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chunkDocumentText,
  createStarterKnowledgeDatasets,
  createStarterWorkflows,
  evaluateBranchCondition,
  executeWorkflowGraph,
  exportWorkflowDsl,
  extractTemplateVariables,
  parseWorkflowDsl,
  resolveWorkflowTemplate,
  runSafeTransform,
  searchKnowledgeDataset,
  type WorkflowDefinition,
} from './workflowEngine.ts';

test('resolveWorkflowTemplate resolves Dify {{#node.var#}} and flat {{var}} syntax', () => {
  const pool = {
    start: { brand: 'Portronics', budget: 1500 },
    rag_kb: { citations: '[1] Playbook #1 (94%)', nested: { tag: 'india-d2c' } },
  };
  const out = resolveWorkflowTemplate(
    'Brand: {{#start.brand#}} | Tag: {{#rag_kb.nested.tag#}} | Flat: {{budget}} | Cite: {{#rag_kb.citations#}}',
    pool,
  );
  assert.equal(out, 'Brand: Portronics | Tag: india-d2c | Flat: 1500 | Cite: [1] Playbook #1 (94%)');
});

test('extractTemplateVariables returns deduplicated placeholders', () => {
  const vars = extractTemplateVariables(
    'Hello {{brand_name}}, featuring {{product_category}} on {{platform}} for {{brand_name}} and {{#start.extra#}}.',
  );
  assert.deepEqual(vars, ['brand_name', 'product_category', 'platform', 'start.extra']);
});

test('evaluateBranchCondition handles string, numeric, empty, and regex operators', () => {
  assert.equal(evaluateBranchCondition({ left: 'India D2C', operator: 'contains', right: 'd2c' }), true);
  assert.equal(evaluateBranchCondition({ left: 'Global Enterprise', operator: 'contains', right: 'D2C' }), false);
  assert.equal(evaluateBranchCondition({ left: '2,500', operator: 'gt', right: '2000' }), true);
  assert.equal(evaluateBranchCondition({ left: '150', operator: 'lt', right: '200' }), true);
  assert.equal(evaluateBranchCondition({ left: '   ', operator: 'is_empty', right: '' }), true);
  assert.equal(
    evaluateBranchCondition({ left: 'support@ambrane.com', operator: 'regex', right: '@[a-z]+\\.com$' }),
    true,
  );
});

test('runSafeTransform executes deterministic JSON path, regex, bullets, and safe math without eval', () => {
  const bullets = runSafeTransform({
    operation: 'bullet_list',
    input: 'Power Banks, GaN Chargers, Earbuds',
  });
  assert.equal(bullets.count, 3);
  assert.equal(bullets.result, '- Power Banks\n- GaN Chargers\n- Earbuds');

  const jsonPath = runSafeTransform({
    operation: 'extract_json_path',
    input: JSON.stringify({ brand: { name: 'Mivi', rating: 4.5 } }),
    expression: 'brand.name',
  });
  assert.equal(jsonPath.result, 'Mivi');

  const math = runSafeTransform({
    operation: 'math_eval',
    input: '',
    expression: '(1999 - 1499) / 1999 * 100',
  });
  assert.equal(math.count, 1);
  assert.ok(math.result.startsWith('25.01'));

  const emails = runSafeTransform({
    operation: 'regex_extract',
    input: 'Reach partners@mivi.in or press@mivi.in today.',
    expression: '[a-z0-9._%+-]+@[a-z0-9.-]+\\.[a-z]{2,}',
  });
  assert.equal(emails.count, 2);
  assert.equal(emails.result, 'partners@mivi.in, press@mivi.in');
});

test('chunkDocumentText splits text cleanly with overlap and searchKnowledgeDataset ranks relevant chunks', () => {
  const datasets = createStarterKnowledgeDatasets();
  const ds = datasets[0];
  assert.ok(ds.documents[0].chunks.length >= 3);

  const taxSearch = searchKnowledgeDataset(ds, 'W-8BEN Indian PAN tax form', { topK: 2 });
  assert.ok(taxSearch.matches.length >= 1);
  assert.match(taxSearch.matches[0].content, /W-8BEN/i);
  assert.ok(taxSearch.matches[0].score > 0.5);

  const customChunks = chunkDocumentText({
    documentId: 'doc_test',
    documentTitle: 'Test.md',
    rawText: 'Paragraph one about earbuds.\n\nParagraph two about power banks.\n\nParagraph three about chargers.',
    chunkSize: 120,
    chunkOverlap: 20,
    delimiter: '\\n\\n',
  });
  assert.ok(customChunks.length >= 1);
  assert.equal(customChunks[0].enabled, true);
});

test('executeWorkflowGraph routes IF/ELSE TRUE and FALSE branches and marks inactive branch skipped', async () => {
  const workflows = createStarterWorkflows();
  const datasets = createStarterKnowledgeDatasets();
  const router = workflows.find((w) => w.id === 'wf_lead_branch_router')!;

  // Case 1: India D2C -> TRUE branch active, FALSE branch skipped
  const traceTrue = await executeWorkflowGraph({
    workflow: router,
    inputs: {
      brand_name: 'Portronics',
      brand_tier: 'India D2C',
      category: 'Bluetooth speakers',
    },
    datasets,
  });

  assert.equal(traceTrue.status, 'completed');
  assert.match(traceTrue.finalOutput, /Direct Zero-Risk Pitch \(Portronics\)/);
  const directTrace = traceTrue.nodeTraces.find((t) => t.nodeId === 'tmpl_direct_pitch');
  const trafficTrace = traceTrue.nodeTraces.find((t) => t.nodeId === 'tmpl_traffic_first');
  assert.equal(directTrace?.status, 'completed');
  assert.equal(trafficTrace?.status, 'skipped');

  // Case 2: Global Enterprise -> FALSE branch active, TRUE branch skipped
  const traceFalse = await executeWorkflowGraph({
    workflow: router,
    inputs: {
      brand_name: 'Anker Solix',
      brand_tier: 'Global Enterprise',
      category: 'Portable power stations',
    },
    datasets,
  });

  assert.equal(traceFalse.status, 'completed');
  assert.match(traceFalse.finalOutput, /Grow Traffic Before Re-Applying \(Anker Solix\)/);
  assert.equal(traceFalse.nodeTraces.find((t) => t.nodeId === 'tmpl_direct_pitch')?.status, 'skipped');
  assert.equal(traceFalse.nodeTraces.find((t) => t.nodeId === 'tmpl_traffic_first')?.status, 'completed');
});

test('executeWorkflowGraph invokes custom LLM and HTTP runtime handlers end-to-end', async () => {
  const workflows = createStarterWorkflows();
  const datasets = createStarterKnowledgeDatasets();
  const webSeo = workflows.find((w) => w.id === 'wf_web_seo_pipeline')!;

  const trace = await executeWorkflowGraph({
    workflow: webSeo,
    inputs: {
      website_url: 'https://bharatbazaro.com',
      goal: 'Grow organic traffic',
    },
    datasets,
    handlers: {
      fetchUrlStep: async ({ url }) => ({
        url,
        title: 'BharatBazaro Deals',
        text: 'Amazon India daily price drops and electronics deals.',
        status: 200,
      }),
      runLlmStep: async ({ userPrompt }) => {
        assert.match(userPrompt, /BharatBazaro Deals/);
        return {
          text: '1. Add 15 buyer guides with quick-pick tables.',
          engineLabel: 'Local Ollama · qwen2.5-coder:7b',
        };
      },
    },
  });

  assert.equal(trace.status, 'completed');
  assert.match(trace.finalOutput, /15 buyer guides/);
  assert.match(trace.engineSummary, /Local Ollama/);
});

test('exportWorkflowDsl and parseWorkflowDsl round-trip cleanly and reject cyclic graphs', () => {
  const workflows = createStarterWorkflows();
  const dsl = exportWorkflowDsl(workflows[0]);
  const imported = parseWorkflowDsl(dsl);
  assert.equal(imported.ok, true);
  if (imported.ok) {
    assert.equal(imported.workflow.name, workflows[0].name);
    assert.equal(imported.workflow.nodes.length, workflows[0].nodes.length);
  }

  const cyclic: WorkflowDefinition = {
    id: 'wf_bad',
    name: 'Cyclic',
    description: '',
    category: 'custom',
    version: '1.0.0',
    createdAt: '',
    updatedAt: '',
    nodes: [
      { id: 'a', type: 'start', title: 'A', x: 0, y: 0, config: {} },
      { id: 'b', type: 'template', title: 'B', x: 100, y: 0, config: {} },
    ],
    edges: [
      { id: 'e1', source: 'a', target: 'b' },
      { id: 'e2', source: 'b', target: 'a' },
    ],
  };
  const rejected = parseWorkflowDsl(exportWorkflowDsl(cyclic));
  assert.equal(rejected.ok, false);
});
