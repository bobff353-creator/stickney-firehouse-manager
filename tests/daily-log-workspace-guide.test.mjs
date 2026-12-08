import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import test from 'node:test';
import ts from 'typescript';
import {portalPages} from '../app/portal-navigation.ts';

const require = createRequire(import.meta.url);
const source = readFileSync(new URL('../app/portal-wayfinding.tsx', import.meta.url), 'utf8');
const {outputText} = ts.transpileModule(source, {
  compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX},
});
let task = null;
const mocks = {
  react: {},
  'react/jsx-runtime': require('react/jsx-runtime'),
  './workspace-view-state': {},
  './portal-navigation': {},
  './portal-workflows': {},
  './workspace-task-navigation': {useWorkspaceTaskNavigation: () => task},
  './workspace-help': {},
};
const compiled = {exports: {}};
new Function('require', 'module', 'exports', outputText)(name => mocks[name], compiled, compiled.exports);
const {WorkspaceReturn,TaskDirectory} = compiled.exports;

test('ordinary screens have no duplicate header and the requested tool directory still exists', () => {
  for (const page of portalPages) assert.equal(WorkspaceReturn({page}),null,page);
  assert.equal(typeof TaskDirectory,'function');
});

test('a return from another workspace retains its exact callback', () => {
  let returned = 0;
  const back = WorkspaceReturn({page:'Scheduling',returnLabel:'Task queue',onReturn:()=>returned++});
  assert.equal(back.props['aria-label'],'Return to previous work');
  const button = back.props.children;
  assert.deepEqual(button.props.children,['← Back to ','Task queue']);
  button.props.onClick();
  assert.equal(returned,1);
});

test('open task return takes priority and keeps permission to leave controlled by the task', () => {
  let closed = 0;
  task = {label:'Preplan list',disabled:true,onBack:()=>closed++};
  try {
    const back = WorkspaceReturn({page:'Field Preplans',returnLabel:'Task queue',onReturn:()=>assert.fail('must use task callback')});
    const button = back.props.children;
    assert.equal(button.props.disabled,true);
    assert.deepEqual(button.props.children,['← Back to ','Preplan list']);
    button.props.onClick();
    assert.equal(closed,1);
  } finally { task = null; }
});
