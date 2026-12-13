import type { Rule } from 'eslint';

// The lib/ folders of the packages Playwright ships: internal, unversioned, and rewritten
// between minor releases. Playnium's first non-negotiable is never to depend on them.
// Also reached through a node_modules path. A template literal with ${} is judged on its fixed
// prefix, which must already name a file inside lib/.
const INTERNAL = /(?:^|\/node_modules\/)(?:playwright-core|playwright|@playwright\/test)\/lib(?:\/|$)/;
const INTERNAL_PREFIX = /(?:^|\/node_modules\/)(?:playwright-core|playwright|@playwright\/test)\/lib\//;

type Node = Rule.Node & { type: string };

/** Whether a module specifier node names an internal; returns the text to report, if so. */
function internal(node: Node | null | undefined): string | undefined {
  if (!node) return undefined;
  if (node.type === 'Literal' && typeof (node as { value?: unknown }).value === 'string') {
    const source = (node as { value: string }).value;
    return INTERNAL.test(source) ? source : undefined;
  }
  const t = node as unknown as { type: string; expressions?: unknown[]; quasis?: Array<{ value: { cooked: string | null } }> };
  if (t.type === 'TemplateLiteral') {
    const head = t.quasis?.[0]?.value.cooked ?? '';
    if (t.expressions?.length === 0) return INTERNAL.test(head) ? head : undefined;
    return INTERNAL_PREFIX.test(head) ? head + '…' : undefined;
  }
  return undefined;
}

type Member = { type: string; name?: string; object?: Member; property?: Member; meta?: Member };
const isName = (n: Member | undefined, name: string) => n?.type === 'Identifier' && n.name === name;
// require(), require.resolve(), module.require(), import.meta.resolve()
function loadsModule(callee: Member): boolean {
  if (isName(callee, 'require')) return true;
  if (callee.type !== 'MemberExpression') return false;
  const { object, property } = callee;
  if (isName(object, 'require') && isName(property, 'resolve')) return true;
  if (isName(object, 'module') && isName(property, 'require')) return true;
  return object?.type === 'MetaProperty' && isName(object.meta, 'import') && isName(property, 'resolve');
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
      const source = internal(node);
      if (source !== undefined) context.report({ node: node!, messageId: 'internal', data: { source } });
    };
    // TypeScript-only nodes (typescript-eslint's parser); plain ESTree has no such types.
    const ts = {
      // import x = require('…')
      TSImportEqualsDeclaration(node: { moduleReference?: { type: string; expression?: Node } }) {
        if (node.moduleReference?.type === 'TSExternalModuleReference') check(node.moduleReference.expression);
      },
      // type T = typeof import('…')
      TSImportType(node: { argument?: { type: string; literal?: Node } }) {
        const arg = node.argument;
        check(arg?.type === 'TSLiteralType' ? arg.literal : (arg as Node | undefined));
      },
    };
    return {
      ImportDeclaration: (node) => check(node.source as Node),
      ExportNamedDeclaration: (node) => check(node.source as Node | null),
      ExportAllDeclaration: (node) => check(node.source as Node),
      ImportExpression: (node) => check(node.source as Node),
      CallExpression(node) {
        if (loadsModule(node.callee as unknown as Member)) check(node.arguments[0] as Node | undefined);
      },
      ...(ts as unknown as Rule.RuleListener),
    };
  },
};
