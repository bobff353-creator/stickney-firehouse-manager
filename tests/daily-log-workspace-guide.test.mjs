import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import test from 'node:test';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const source = readFileSync(new URL('../app/portal-wayfinding.tsx', import.meta.url), 'utf8');
const {outputText} = ts.transpileModule(source, {
  compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX},
});
const noop = () => {};
const mocks = {
  './scenario-help': {default: noop},
  './everyday-guide': {default: noop},
  react: {useRef: () => ({current: null}), useState: value => [value, noop]},
  'react/jsx-runtime': require('react/jsx-runtime'),
  './workspace-view-state': {},
  './portal-navigation': {portalPageLabel: page => page},
  './portal-workflows': {portalWorkflows: { 'Daily Log': {group:'Operations'}, Scheduling: {group:'Operations', steps:[]} }},
  './workspace-task-navigation': {useWorkspaceTaskNavigation: () => null},
  './workspace-help': {workspaceHelp: {'Daily Log': {}, Scheduling: {}}, workspaceConnectionHelp: () => null},
  './admin-tasks': {availableModuleSetupTasks: () => []},
};
const compiled = {exports: {}};
new Function('require', 'module', 'exports', outputText)(name => mocks[name], compiled, compiled.exports);

function nodes(node) {
  if (Array.isArray(node)) return node.flatMap(nodes);
  if (!node?.props) return [];
  return [node, ...nodes(node.props.children)];
}

test('Daily Log omits the workspace guide but keeps workspace navigation and All tools', () => {
  const tree = nodes(compiled.exports.WorkspaceGuide({page:'Daily Log', home:'Dashboard', backLabel:'Today', onBack:noop, onNavigate:noop}));
  assert.ok(!tree.some(node => node.props.className === 'workspace-guide'));
  assert.ok(!tree.some(node => node.type === noop));
  assert.ok(tree.some(node => node.props['aria-label'] === 'Workspace navigation'));
  assert.ok(tree.some(node => node.type === 'button' && node.props.children === 'All tools'));
});

test('other workspaces keep the help guide', () => {
  const tree = nodes(compiled.exports.WorkspaceGuide({page:'Scheduling', home:'Dashboard', onBack:noop, onNavigate:noop}));
  assert.ok(tree.some(node => node.props.className === 'workspace-guide'));
});

test('the phone schedule strip can hide ordinary navigation without hiding a contextual return', () => {
  const defaults = {page:'Scheduling', home:'Dashboard', backLabel:'Today', onBack:noop, onNavigate:noop};
  const normal = compiled.exports.WorkspaceGuide(defaults);
  assert.equal(normal.props['data-schedule-wayfinding'], true);
  assert.equal(normal.props['data-contextual-return'], undefined);
  const contextual = compiled.exports.WorkspaceGuide({...defaults,returnLabel:'Task queue',onReturn:noop});
  assert.equal(contextual.props['data-contextual-return'], true);
  assert.ok(nodes(contextual).some(node => node.type === 'button' && node.props.children[1] === 'Task queue'));
});
