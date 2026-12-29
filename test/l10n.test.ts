import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import { afterEach, test } from 'node:test';
import ts from 'typescript';
import { locale, t, useLanguage } from '../src/l10n';
import { ago } from '../src/time';

const ROOT = path.join(__dirname, '../..');
const readJson = (file: string) => JSON.parse(readFileSync(path.join(ROOT, file), 'utf8')) as Record<string, string>;
const placeholders = (text: string) => (text.match(/\{\d+\}/g) ?? []).sort();

/** Every literal in the source, and those passed to `t()`. */
function readSource(): { literals: string[]; messages: string[]; dynamic: string[] } {
  const found = { literals: [] as string[], messages: [] as string[], dynamic: [] as string[] };
  for (const name of readdirSync(path.join(ROOT, 'src'), { recursive: true, encoding: 'utf8' })) {
    if (!name.endsWith('.ts')) continue;
    const source = ts.createSourceFile(name, readFileSync(path.join(ROOT, 'src', name), 'utf8'), ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node): void => {
      if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) {
        found.literals.push(node.text);
      }
      if (ts.isCallExpression(node) && node.expression.getText() === 't') {
        const [message] = node.arguments;
        if (ts.isStringLiteralLike(message)) found.messages.push(message.text);
        else found.dynamic.push(`${name}: ${node.getText()}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return found;
}

afterEach(() => useLanguage('en'));

test('every text has a Spanish translation, with the same placeholders', () => {
  const { messages, dynamic } = readSource();
  const spanish = readJson('l10n/bundle.l10n.es.json');
  assert.deepEqual(dynamic, [], 'a text that is not a literal cannot be translated');
  assert.deepEqual(Object.keys(spanish).sort(), [...new Set(messages)].sort());
  for (const [message, translation] of Object.entries(spanish)) {
    assert.deepEqual(placeholders(translation), placeholders(message), message);
  }
});

test('every text of the manifest is in both languages', () => {
  const manifest = readFileSync(path.join(ROOT, 'package.json'), 'utf8');
  const used = [...new Set([...manifest.matchAll(/"%([\w.]+)%"/g)].map((m) => m[1]))].sort();
  assert.ok(used.length > 0);
  assert.deepEqual(Object.keys(readJson('package.nls.json')).sort(), used);
  assert.deepEqual(Object.keys(readJson('package.nls.es.json')).sort(), used);
});

test('the source and the default texts are in English', () => {
  const texts = [...readSource().literals, readFileSync(path.join(ROOT, 'package.json'), 'utf8'), ...Object.values(readJson('package.nls.json'))];
  assert.deepEqual(texts.filter((text) => /[áéíóúñ¿¡]|\b(sesión|sesiones|cuenta|repos? de|hace|hoy|ayer|ahora|Fijad|Abrir|Mover|Nuev[oa])\b/i.test(text)), []);
});

const SHOWN = new Set(['message', 'title', 'text', 'label', 'description', 'detail', 'tooltip', 'placeHolder', 'openLabel']);

/** Words given to VS Code to be shown without going through `t()`. */
function readUntranslated(): string[] {
  const found: string[] = [];
  const collect = (node: ts.Node): void => {
    if (ts.isCallExpression(node) || ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken) return;
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) {
      if (/[a-z]{3}/i.test(node.text.replace(/\$\([\w~-]+\)/g, ''))) found.push(node.text);
    }
    ts.forEachChild(node, collect);
  };
  for (const name of readdirSync(path.join(ROOT, 'src'))) {
    if (!name.endsWith('.ts')) continue;
    const source = ts.createSourceFile(name, readFileSync(path.join(ROOT, 'src', name), 'utf8'), ts.ScriptTarget.Latest, true);
    const visit = (node: ts.Node): void => {
      if (ts.isPropertyAssignment(node) && SHOWN.has(node.name.getText())) collect(node.initializer);
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
        if (ts.isPropertyAccessExpression(node.left) && SHOWN.has(node.left.name.text)) collect(node.right);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return found;
}

test('nothing is shown without being translatable', () => {
  // The name of the git feature, the same in every language.
  assert.deepEqual(readUntranslated().filter((text) => text !== 'worktree'), []);
});

test('translates with the language in use, and falls back to English', () => {
  assert.equal(t('{0} days ago', 3), '3 days ago');
  assert.equal(ago(0, 3 * 86_400_000), '3 days ago');
  useLanguage('es', (message, ...args) => `es:${message}:${args.join()}`);
  assert.equal(ago(0, 3 * 86_400_000), 'es:{0} days ago:3');
  assert.equal(locale(), 'es');
});
