// @vitest-environment jsdom
import fs from 'node:fs';
import vm from 'node:vm';
import { transformFromAstSync, transformSync, types } from '@babel/core';
import tag from 'html-tag-js';

// Render storefront components without starting homepage network requests.
const names = new Set(['QUICK_FILTERS', 'StorePluginCard']);
const { ast } = transformSync(fs.readFileSync('client/pages/home/index.js', 'utf8'), {
  ast: true,
  code: false,
  configFile: false,
  babelrc: false,
  plugins: ['html-tag-js/jsx/syntax-parser.js'],
});
const declarations = ast.program.body.filter((node) => names.has(node.id?.name || node.declarations?.[0]?.id.name));
const { code } = transformFromAstSync(types.file(types.program(declarations)), undefined, {
  configFile: false,
  babelrc: false,
  plugins: ['html-tag-js/jsx/jsx-to-tag.js'],
});

function loadHomeStoreComponents() {
  return vm.runInNewContext(`${code}\n({ QUICK_FILTERS, StorePluginCard })`, {
    tag,
    calcRating: (up, down) => `${up}/${up + down}`,
  });
}

it('provides SS Coding marketplace quick filters linking to /plugins', () => {
  const { QUICK_FILTERS } = loadHomeStoreComponents();
  expect(QUICK_FILTERS.length).toBeGreaterThanOrEqual(5);
  expect(QUICK_FILTERS[0]).toEqual({ label: 'All Plugins', href: '/plugins' });
  for (const item of QUICK_FILTERS) {
    expect(item.href).toMatch(/^\/plugins(\?|$)/);
  }
});

it('renders free and paid storefront plugin cards with direct /plugin/:id links', () => {
  const { StorePluginCard } = loadHomeStoreComponents();

  const freeCard = StorePluginCard({
    plugin: {
      id: 'com.sscoding.prettier',
      name: 'Prettier Formatter',
      author: 'SS Coding',
      version: '1.2.0',
      downloads: 420,
      price: 0,
      votes_up: 9,
      votes_down: 1,
      supported_editor: 'all',
    },
  });
  expect(freeCard.tagName).toBe('A');
  expect(freeCard.getAttribute('href')).toBe('/plugin/com.sscoding.prettier');
  expect(freeCard.querySelector('.store-pill--free')?.textContent).toBe('Free');
  expect(freeCard.querySelector('.store-pill--editor')?.textContent).toBe('Universal');

  const paidCard = StorePluginCard({
    plugin: {
      id: 'com.sscoding.propack',
      name: 'Pro Theme Pack',
      author: 'Studio',
      version: '2.0.0',
      downloads: 80,
      price: 99,
      currencySymbol: '₹',
      supported_editor: 'cm',
    },
  });
  expect(paidCard.querySelector('.store-pill--paid')?.textContent.replace(/\s+/g, '')).toBe('₹99');
  expect(paidCard.querySelector('.store-pill--editor')?.textContent.trim()).toBe('CM');
});
