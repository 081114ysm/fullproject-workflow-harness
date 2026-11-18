import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const supported = new Set(['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts']);
const parserFile = fileURLToPath(new URL('../vendor/babel-parser/index.cjs', import.meta.url));

const span = node => [Math.min(node.loc.start.line, ...(node.decorators || []).map(item => item.loc.start.line)), node.loc.end.line];
const nameOf = node => node?.name ?? node?.id?.name ?? (typeof node?.value === 'string' ? node.value : null);

function markdownSymbols(text) {
  const lines = text.split(/\r\n|\n|\r/); const headings = []; let fence;
  for (let index = 0; index < lines.length; index++) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(lines[index]);
    if (marker) {
      if (!fence) fence = { character: marker[1][0], length: marker[1].length };
      else if (marker[1][0] === fence.character && marker[1].length >= fence.length && !marker[2].trim()) fence = undefined;
      continue;
    }
    if (fence) continue;
    const heading = /^ {0,3}(#{1,6})(?:\s+|$)(.*)$/.exec(lines[index]);
    if (heading) headings.push({ localName: heading[2].replace(/\s+#+\s*$/, '').trim(), level: heading[1].length, line: index + 1 });
  }
  const stack = []; const declarations = [];
  for (const item of headings) {
    while (stack.length && stack.at(-1).level >= item.level) declarations[stack.pop().index].range[1] = item.line - 1;
    declarations.push({ name: [...stack.map(parent => parent.localName), item.localName].join('.'), localName: item.localName,
      range: [item.line, lines.length - (lines.at(-1) === '' ? 1 : 0)], kind: 'heading', topLevel: !stack.length });
    stack.push({ ...item, index: declarations.length - 1 });
  }
  return { supported: true, declarations, imports: [] };
}

/** 소스는 실행하지 않는다. 지원하지 않는 언어나 파싱 오류는 명시적 줄 조회로 돌린다. */
export function codeSymbols(file, text) {
  const extension = path.extname(file).toLowerCase();
  if (extension === '.md') return markdownSymbols(text);
  if (extension === '.py') {
    const helper = fileURLToPath(new URL('./python-symbols.py', import.meta.url));
    const result = spawnSync('python3', [helper], { input: text, encoding: 'utf8', shell: false, timeout: 3000, maxBuffer: 1024 * 1024 });
    if (result.status !== 0) return { supported: false, reason: 'Python AST 분석 불가. python3 또는 구문을 확인하고 range로 조회', declarations: [], imports: [] };
    return JSON.parse(result.stdout);
  }
  if (!supported.has(extension)) return { supported: false, reason: '이 언어는 range로 조회', declarations: [], imports: [] };
  let tree;
  try {
    const typescript = ['.ts', '.tsx', '.mts', '.cts'].includes(extension);
    tree = require(parserFile).parse(text, { sourceType: 'unambiguous', allowReturnOutsideFunction: true,
      plugins: ['decorators-legacy', ...(typescript ? [['typescript', { dts: /\.d\.[cm]?ts$/.test(file) }]] : []),
        ...(!typescript || extension === '.tsx' ? ['jsx'] : [])] });
  } catch (error) {
    return { supported: false, reason: `구문 분석 실패 (${error.loc?.line ?? '?'}행). 수정 중인 구문은 range로 조회`, declarations: [], imports: [] };
  }
  const declarations = []; const imports = [];
  const emit = (node, name, scope, kind) => {
    if (!name) return;
    declarations.push({ name: [...scope, name].join('.'), localName: name, range: span(node), kind, topLevel: scope.length === 0, node });
  };
  const walk = (node, scope = []) => {
    if (!node || typeof node !== 'object' || typeof node.type !== 'string') return;
    if (node.type === 'ImportDeclaration') {
      imports.push({ names: node.specifiers.map(item => item.local.name), range: span(node) }); return;
    }
    if (node.type === 'VariableDeclaration') {
      for (const declaration of node.declarations) {
        const name = nameOf(declaration.id);
        emit(node, name, scope, 'variable');
        walk(declaration.init, name ? [...scope, name] : scope);
      }
      return;
    }
    let name;
    if (['FunctionDeclaration', 'TSDeclareFunction', 'ClassDeclaration', 'TSModuleDeclaration', 'TSInterfaceDeclaration', 'TSTypeAliasDeclaration', 'TSEnumDeclaration'].includes(node.type)) name = nameOf(node.id);
    if (['ClassMethod', 'ClassPrivateMethod', 'TSDeclareMethod', 'ObjectMethod', 'ClassProperty', 'ClassPrivateProperty'].includes(node.type)) name = node.key?.type === 'PrivateName' ? `#${node.key.id.name}` : nameOf(node.key);
    if (name) emit(node, name, scope, node.type);
    if (node.type === 'ExportDefaultDeclaration' && !node.declaration.id) emit(node.declaration, 'default', scope, node.declaration.type);
    const nested = name ? [...scope, name] : scope;
    for (const [key, value] of Object.entries(node)) {
      if (['loc', 'tokens', 'comments', 'leadingComments', 'trailingComments', 'innerComments'].includes(key)) continue;
      if (Array.isArray(value)) value.forEach(item => walk(item, nested)); else walk(value, nested);
    }
  };
  walk(tree.program);
  return { supported: true, declarations, imports };
}

export function symbolSelection(index, name, lines) {
  if (!index.supported) throw new Error(index.reason);
  const matches = index.declarations.filter(item => item.name === name || (item.kind === 'heading' && item.localName === name));
  if (matches.length !== 1) {
    const choices = (matches.length ? matches : index.declarations).slice(0, 16).map(item => `${item.name.slice(0, 80)}:${item.range.join('-')}`);
    throw new Error(`${name}: ${matches.length ? '동일 이름이 여러 개임' : '심볼 없음'}. range로 선택. 후보: ${choices.join(', ')}`);
  }
  const selected = matches[0]; const names = new Set(selected.references || []);
  const visit = node => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'Identifier') names.add(node.name);
    for (const [key, value] of Object.entries(node)) {
      if (['loc', 'comments', 'leadingComments', 'trailingComments', 'innerComments'].includes(key)) continue;
      if (Array.isArray(value)) value.forEach(visit); else if (value && typeof value === 'object') visit(value);
    }
  };
  if (selected.node) visit(selected.node);
  const dependencies = [...index.declarations.filter(item => item.topLevel && item !== selected && names.has(item.localName)),
    ...index.imports.filter(item => item.names.some(name => names.has(name))).map(item => ({ name: item.names.join(', '), range: item.range, kind: 'import' }))];
  const included = []; const deferred = [];
  for (const item of dependencies) {
    const [start, end] = item.range;
    if (included.length < 8 && end - start < 40 && Buffer.byteLength(lines.slice(start - 1, end).join('\n')) <= 4096) included.push(item);
    else deferred.push(item);
  }
  return { ranges: [selected.range, ...included.map(item => item.range)],
    related: included.map(({ name, range }) => ({ name, range })),
    deferred: deferred.slice(0, 24).map(({ name, range }) => ({ name, range })), deferredOmitted: Math.max(0, deferred.length - 24) };
}
