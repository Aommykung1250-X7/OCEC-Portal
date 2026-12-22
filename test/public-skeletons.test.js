import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createLogger, createServer } from 'vite';

let vite;
let skeletons;

before(async () => {
  vite = await createServer({
    configFile: false,
    customLogger: createLogger('silent'),
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
  });
  skeletons = await vite.ssrLoadModule('/src/components/ui/Skeleton.jsx');
});

after(async () => {
  await vite?.close();
});

test('all user-facing skeleton templates render accessible busy regions and shimmer blocks', () => {
  const cases = [
    ['HeaderAuthSkeleton', {}],
    ['FeaturedRoundSkeleton', {}],
    ['HomeRoundsSkeleton', {}],
    ['ResultsCardSkeleton', { query: '5540001' }],
    ['StatusCardsSkeleton', { query: 'Alice' }],
    ['ApplicationsListSkeleton', {}],
    ['SchoolGroupSkeleton', {}],
    ['ApplicationDetailSkeleton', {}],
    ['EditApplicationSkeleton', {}],
    ['RegistrationFormSkeleton', { label: 'กำลังตรวจสอบฉบับร่าง…' }],
    ['ReceiptCardSkeleton', { id: 'REQ-123' }],
    ['SlipReplacementSkeleton', {}],
  ];

  for (const [name, props] of cases) {
    const Component = skeletons[name];
    assert.equal(typeof Component, 'function', `${name} should be exported`);
    const html = renderToStaticMarkup(React.createElement(Component, props));
    assert.match(html, /aria-busy="true"/, `${name} should expose aria-busy`);
    assert.match(html, /role="status"/, `${name} should announce status`);
    assert.match(html, /class="pc-skeleton/, `${name} should render skeleton shimmer blocks`);
  }
});

test('search skeletons preserve status text expected by users and E2E checks', () => {
  const resultsHtml = renderToStaticMarkup(React.createElement(skeletons.ResultsCardSkeleton, { query: '5540001' }));
  assert.match(resultsHtml, /กำลังค้นหาผลสอบ\.\.\./);
  assert.match(resultsHtml, /5540001/);

  const statusHtml = renderToStaticMarkup(React.createElement(skeletons.StatusCardsSkeleton, { query: 'Alice' }));
  assert.match(statusHtml, /<h2[^>]*>กำลังตรวจสอบสถานะใบสมัคร…<\/h2>/);
  assert.match(statusHtml, /Alice/);

  const receiptHtml = renderToStaticMarkup(React.createElement(skeletons.ReceiptCardSkeleton, { id: 'REQ-42' }));
  assert.match(receiptHtml, /REQ-42/);
});
