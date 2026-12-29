/* Local model adapter: the address helper and the OpenAI-format calls. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  DEFAULT_LOCAL_BASE_URL,
  localChat,
  localChatStream,
  normaliseBaseUrl,
  probeLocalModel,
} from '../src/services/localModelService.ts';

const readBody = (req) =>
  new Promise((resolve) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });

/** A fake local server that answers in the OpenAI format. */
const startFakeServer = async () => {
  const server = http.createServer(async (req, res) => {
    if (req.url === '/v1/models') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ data: [{ id: 'llama3.2' }, { id: 'qwen2.5' }] }));
      return;
    }
    if (req.url === '/v1/chat/completions') {
      const body = JSON.parse(await readBody(req));
      if (body.stream) {
        res.setHeader('Content-Type', 'text/event-stream');
        res.write('data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n');
        res.write('data: {"choices":[{"delta":{"content":"lo"}}]}\n\n');
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      const wantsTool = Array.isArray(body.tools) && body.tools.length > 0 && body.messages.some((m) => m.role === 'user' && /tool/.test(m.content));
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          choices: [
            {
              message: wantsTool
                ? { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'readUploadedDocument', arguments: '{"payload":"a"}' } }] }
                : { role: 'assistant', content: 'Plain answer.' },
            },
          ],
        }),
      );
      return;
    }
    res.statusCode = 404;
    res.end('not found');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, port: server.address().port };
};

test('normaliseBaseUrl accepts the usual user inputs', () => {
  assert.equal(normaliseBaseUrl('127.0.0.1:11434'), 'http://127.0.0.1:11434/v1');
  assert.equal(normaliseBaseUrl('http://127.0.0.1:11434/'), 'http://127.0.0.1:11434/v1');
  assert.equal(normaliseBaseUrl('http://127.0.0.1:11434/v1'), 'http://127.0.0.1:11434/v1');
  assert.equal(normaliseBaseUrl('http://127.0.0.1:1234/v1/'), 'http://127.0.0.1:1234/v1');
  assert.equal(normaliseBaseUrl(''), DEFAULT_LOCAL_BASE_URL);
});

test('probeLocalModel lists the models of a running server', async () => {
  const { server, port } = await startFakeServer();
  try {
    const result = await probeLocalModel({ baseUrl: `http://127.0.0.1:${port}/v1`, model: 'llama3.2' });
    assert.equal(result.ok, true);
    assert.match(result.message, /Connected\. 2 models found\./);
    assert.deepEqual(result.models, ['llama3.2', 'qwen2.5']);
  } finally {
    server.close();
  }
});

test('probeLocalModel gives a short message when no server answers', async () => {
  const { server, port } = await startFakeServer();
  server.close();
  const result = await probeLocalModel({ baseUrl: `http://127.0.0.1:${port}/v1`, model: 'llama3.2' });
  assert.equal(result.ok, false);
  assert.match(result.message, /Start your local server/);
  assert.deepEqual(result.models, []);
});

test('localChat reads a plain answer', async () => {
  const { server, port } = await startFakeServer();
  try {
    const result = await localChat({ baseUrl: `http://127.0.0.1:${port}`, model: 'llama3.2' }, [
      { role: 'user', content: 'Hello' },
    ]);
    assert.equal(result.text, 'Plain answer.');
    assert.equal(result.toolCall, null);
  } finally {
    server.close();
  }
});

test('localChat reads a tool call', async () => {
  const { server, port } = await startFakeServer();
  try {
    const result = await localChat(
      { baseUrl: `http://127.0.0.1:${port}`, model: 'llama3.2' },
      [{ role: 'user', content: 'use a tool' }],
      [{ name: 'readUploadedDocument', description: 'Read a file.', parameters: { type: 'object', properties: {} } }],
    );
    assert.equal(result.text, '');
    assert.deepEqual(result.toolCall, { name: 'readUploadedDocument', args: { payload: 'a' } });
  } finally {
    server.close();
  }
});

test('localChatStream joins the text chunks and stops at [DONE]', async () => {
  const { server, port } = await startFakeServer();
  try {
    const chunks = [];
    const result = await localChatStream({ baseUrl: `http://127.0.0.1:${port}`, model: 'llama3.2' }, [{ role: 'user', content: 'Hi' }], [], (text) =>
      chunks.push(text),
    );
    assert.deepEqual(chunks, ['Hel', 'lo']);
    assert.equal(result.text, 'Hello');
    assert.equal(result.toolCall, null);
  } finally {
    server.close();
  }
});

test('localChat throws a short error when the server says no', async () => {
  const server = http.createServer((req, res) => {
    res.statusCode = 500;
    res.end('model not loaded');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await assert.rejects(
      () => localChat({ baseUrl: `http://127.0.0.1:${server.address().port}`, model: 'missing' }, [{ role: 'user', content: 'Hi' }]),
      /answered 500\. model not loaded/,
    );
  } finally {
    server.close();
  }
});
