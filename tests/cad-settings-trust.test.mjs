import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
import {renderToStaticMarkup} from 'react-dom/server';
import React from 'react';
const require=createRequire(import.meta.url);
test('initial CAD settings render reports uncertainty without invented zero receipts or disabled integration status',()=>{
 const source=readFileSync('app/cad-integration-settings.tsx','utf8');
 const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 const target={exports:{}};
 new Function('require','module','exports',compiled)(name=>name==='./cis-key-panel'||name==='./table-viewport'||name==='./cis-routing-settings'?{default:()=>null}:require(name),target,target.exports);
 const html=renderToStaticMarkup(React.createElement(target.exports.default));
 assert.match(html,/Checking CIS status/);assert.match(html,/Accepted count not verified/);assert.match(html,/Rejected count not verified/);assert.match(html,/Secret configuration has not been verified/);
 assert.doesNotMatch(html,/0 accepted|0 rejected|No CIS deliveries received|CIS disabled/);
});
