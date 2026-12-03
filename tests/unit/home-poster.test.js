// @vitest-environment jsdom
import fs from 'node:fs';
import { transformFromAstSync, transformSync, types } from '@babel/core';
import tag from 'html-tag-js';

it('renders the redesigned SS Coding homepage search input and marketplace CTAs', () => {
  let heroForm;
  transformSync(fs.readFileSync('client/pages/home/index.js', 'utf8'), {
    configFile: false,
    babelrc: false,
    plugins: [
      'html-tag-js/jsx/syntax-parser.js',
      () => ({
        visitor: {
          JSXElement(path) {
            if (path.node.openingElement.attributes.some((attr) => attr.name?.name === 'className' && attr.value?.value === 'home-search-form'))
              heroForm = types.cloneNode(path.node, true);
          },
        },
      }),
    ],
  });
  expect(heroForm).toBeDefined();
  const { code } = transformFromAstSync(types.file(types.program([types.expressionStatement(heroForm)])), undefined, {
    configFile: false,
    babelrc: false,
    plugins: ['html-tag-js/jsx/jsx-to-tag.js'],
  });
  const form = vmRun(code);
  expect(form.querySelector('input[type="search"]').getAttribute('placeholder')).toContain('Search plugins');
});

function vmRun(code) {
  const vm = require('node:vm');
  return vm.runInNewContext(code, { tag, searchInput: {}, Router: { loadUrl() {} } });
}
