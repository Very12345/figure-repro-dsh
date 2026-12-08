#!/usr/bin/env node
/**
 * Local, deterministic Anthropic-Messages mock used ONLY to verify the DSH
 * plugin end-to-end without a real API key or network access.
 *
 * It returns one tool_use for figure_repro_compare on the first substantive
 * request, then a final text answer after the tool_result. Model listing is
 * served so the DeepSeek adapter can discover the route.
 *
 * This is test infrastructure, not a product LLM. Nothing is sent off-machine.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.MOCK_PORT || 47831);
const ROOT = path.resolve(process.argv[2] || '.');
const LOG = process.env.MOCK_LOG ? path.resolve(process.env.MOCK_LOG) : path.join(ROOT, 'evidence', 'dsh-e2e-requests.jsonl');
const OUT = process.env.MOCK_OUT ? path.resolve(process.env.MOCK_OUT) : path.join(ROOT, 'evidence', 'dsh-e2e');
const OUT_LABEL = path.relative(ROOT, OUT).split(path.sep).join('/') || OUT;
fs.mkdirSync(path.dirname(LOG), { recursive: true });

const toolInput = {
  digitized_path: path.join(ROOT, 'samples', 'demo-A-digitized.csv'),
  simulated_path: path.join(ROOT, 'samples', 'demo-A-simulation.csv'),
  figure_no: '图 2(b)',
  figure_title: 'DSH 端到端验收（合成演示）',
  source_file: 'samples/demo-A-source-plot.svg（合成）',
  unit_x: 'a.u.',
  unit_y: 'a.u.',
  parameters: 'mock provider; demo only',
  interpretation: '端到端验收：由本地 mock 触发一次真实工具调用',
  interpolation: 'linear',
  out_dir: OUT,
  demo: true,
};

function sseEvent(type, data) {
  return `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
}

function messageStart(id, model, inputTokens = 1) {
  return sseEvent('message_start', {
    message: {
      id, type: 'message', role: 'assistant', model,
      content: [], stop_reason: null, stop_sequence: null,
      usage: { input_tokens: inputTokens, output_tokens: 0 },
    },
  });
}

function toolResponse(model) {
  return [
    messageStart('msg_mock_tool_1', model, 12),
    sseEvent('content_block_start', {
      index: 0,
      content_block: { type: 'tool_use', id: 'toolu_mock_0001', name: 'figure_repro_compare', input: toolInput },
    }),
    sseEvent('content_block_stop', { index: 0 }),
    sseEvent('message_delta', { delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 8 } }),
    sseEvent('message_stop', {}),
  ].join('');
}

function textResponse(model, text) {
  return [
    messageStart('msg_mock_text_1', model, 20),
    sseEvent('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }),
    sseEvent('content_block_delta', { index: 0, delta: { type: 'text_delta', text } }),
    sseEvent('content_block_stop', { index: 0 }),
    sseEvent('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 12 } }),
    sseEvent('message_stop', {}),
  ].join('');
}

function logEntry(entry) {
  fs.appendFileSync(LOG, JSON.stringify(entry) + '\n');
}

const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks).toString('utf8');
    let parsed = null;
    try { parsed = body ? JSON.parse(body) : null; } catch { parsed = null; }
    const model = (parsed && parsed.model) || 'deepseek-flash';
    const messages = parsed && Array.isArray(parsed.messages) ? parsed.messages : [];
    const hasToolResult = body.includes('"tool_result"');
    const hasTask = body.includes('figure_repro_compare') || body.includes('端到端');
    const tools = parsed && Array.isArray(parsed.tools) ? parsed.tools.map((t) => t.name) : [];
    logEntry({
      at: new Date().toISOString(),
      method: req.method,
      url: req.url,
      model,
      stream: parsed && parsed.stream,
      messages: messages.length,
      hasToolResult,
      hasTask,
      tools,
      size: body.length,
    });

    if (req.method === 'GET' && req.url === '/models') {
      const payload = {
        data: [
          { id: 'deepseek-flash', name: 'Mock Flash', input_modalities: ['text'], context_window: 1048576, max_output_tokens: 8192 },
          { id: 'deepseek-v4-pro', name: 'Mock Pro', input_modalities: ['text'], context_window: 1048576 },
        ],
      };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
      return;
    }

    if (req.method === 'POST' && req.url === '/v1/messages') {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      });
      // Second request (tool result) -> final text; first task request -> tool call.
      // Title/aux requests without the task get a short text response, so no loop.
      if (hasToolResult) {
        res.end(textResponse(model, `端到端验收通过：figure_repro_compare 已在真实 DSH 内执行，记录已写入 ${OUT_LABEL}。`));
      } else if (hasTask && tools.includes('figure_repro_compare')) {
        res.end(toolResponse(model));
      } else {
        res.end(textResponse(model, 'mock provider acknowledged'));
      }
      return;
    }

    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { type: 'not_found', message: req.url } }));
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[mock-provider] listening on http://127.0.0.1:${PORT}`);
  console.log(`[mock-provider] log: ${LOG}`);
  console.log(`[mock-provider] tool out: ${OUT}`);
});
