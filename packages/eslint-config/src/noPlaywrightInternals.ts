import type { Rule } from 'eslint';

// The lib/ folders of the packages Playwright ships: internal, unversioned, and rewritten
// between minor releases. Playnium's first non-negotiable is never to depend on them.
const INTERNAL = /^(?:playwright-core|playwright|@playwright\/test)\/lib(?:\/|$)/;

type Node = Rule.Node & { type: string };

/** The module a static `import`/`export`, `import()`, `require()` or `require.resolve()` names, if a literal. */
function literal(node: Node | null | undefined): string | undefined {
  if (!node) return undefined;
  if (node.type === 'Literal' && typeof (node as { value?: unknown }).value === 'string') return (node as { value: string }).value;
  // import(`@playwright/test/lib/x`): a template literal with no expressions is still a literal.
  const t = node as unknown as { type: string; expressions?: unknown[]; quasis?: Array<{ value: { cooked: string | null } }> };
  if (t.type === 'TemplateLiteral' && t.expressions?.length === 0) return t.quasis?.[0]?.value.cooked ?? undefined;
  return undefined;
}

export const noPlaywrightInternals: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: { description: "Disallow importing Playwright's internals (playwright-core/lib, playwright/lib, @playwright/test/lib)" },
    messages: {
      internal: "'{{source}}' is a Playwright internal: it is unversioned and changes between minor releases. Use the public API, or propose an upstream change.",
    },
    schema: [],
  },
  create(context) {
    const check = (node: Node | null | undefined) => {
      const source = literal(node);
      if (source !== undefined && INTERNAL.test(source)) context.report({ node: node!, messageId: 'internal', data: { source } });
    };
    return {
      ImportDeclaration: (node) => check(node.source as Node),
      ExportNamedDeclaration: (node) => check(node.source as Node | null),
      ExportAllDeclaration: (node) => check(node.source as Node),
      ImportExpression: (node) => check(node.source as Node),
      CallExpression(node) {
        const callee = node.callee as { type: string; name?: string; object?: { type: string; name?: string }; property?: { type: string; name?: string } };
        const isRequire = callee.type === 'Identifier' && callee.name === 'require';
        const isResolve = callee.type === 'MemberExpression' && callee.object?.type === 'Identifier' && callee.object.name === 'require'
          && callee.property?.type === 'Identifier' && callee.property.name === 'resolve';
        if (isRequire || isResolve) check(node.arguments[0] as Node | undefined);
      },
    };
  },
};
