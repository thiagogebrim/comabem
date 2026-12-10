import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';

const compilerOptions = { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, esModuleInterop: true };
const translate = (message, ...args) => message.replace(/{(\d+)}/g, (_, index) => String(args[Number(index)]));
const Panel = ({ children }) => React.createElement('div', null, children);
const Chip = ({ label, selected }) => React.createElement('button', { 'aria-pressed': selected }, label);
const nothing = () => null;

const appSource = ts.createSourceFile('App.tsx',
  await readFile(new URL('../App.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function declaration(node, name) {
  if (ts.isVariableDeclaration(node) && node.name.getText(appSource) === name) return node;
  return ts.forEachChild(node, child => declaration(child, name));
}
const openNotificationTarget = declaration(appSource, 'openNotificationTarget').initializer.arguments[0].getText(appSource);
const routeCode = ts.transpileModule('exports.open = ' + openNotificationTarget, { compilerOptions }).outputText;
const hubCode = ts.transpileModule(await readFile(new URL('../src/circuito-participation.tsx', import.meta.url), 'utf8'),
  { compilerOptions }).outputText;

function renderNotification(kind, dates) {
  const exports = {};
  let page;
  runInNewContext(routeCode, { exports, push: next => { page = next; }, refreshNotifications() {} });
  exports.open({ kind, market_id: 'market', listing_id: 'listing', vendor_id: 'vendor', application_dates: dates });
  assert.equal(page.marketId, 'market');
  assert.equal(page.listingId, 'listing');

  const entry = { vendor_id: 'vendor', series_id: 'listing', market_id: 'market', market: 'Feira',
    vendor_profile: { name: 'Expositor' }, date_selected: true, scope_days: [] };
  const resources = [
    [],
    null,
    {
      openings: [{ id: 'listing', title: 'Vaga', market: 'Feira', day: '2027-01-01', pending_approvals: 0 }],
      entries: [
        { ...entry, id: '1', day: '2027-01-01', status: 'confirmed', decision_note: 'Confirmação do expositor' },
        { ...entry, id: '2', day: '2027-01-02', status: 'declined', decision_note: 'Motivo da primeira recusa' },
        { ...entry, id: '3', day: '2027-01-03', status: 'declined', decision_note: 'Motivo da segunda recusa' },
        { ...entry, id: '4', vendor_id: 'other', day: '2027-01-04', status: 'declined', decision_note: 'Outro expositor' },
        { ...entry, id: '5', day: '2027-01-05', status: 'canceled', decision_note: 'Data cancelada pelo organizador' },
      ],
    },
  ];
  const modules = {
    react: React,
    'react/jsx-runtime': jsxRuntime,
    'react-native': { Text: Panel, View: Panel, Pressable: Panel, StyleSheet: { create: styles => styles } },
    'react-native-reanimated': { default: { View: Panel }, __esModule: true, useReducedMotion: () => true },
    './circuito-language': { t: translate, locale: () => 'pt-BR', displayDate: date => date },
    './circuito-preferences': { useDefaultCity: () => undefined },
    './discovery-covers': { useMarketCovers: () => ({ covers: new Map() }) },
    './circuito-api': { api: {} },
    './circuito-ui': {
      useResource: () => ({ value: resources.shift() }), today: () => '2027-01-01', styles: {},
      CardList: Panel, Panel, ProfileSummary: nothing, NetworkState: nothing,
    },
    './calendar': { addDays: date => date },
    './ui': { Button: Panel, Chip, Icon: nothing, color: {}, styles: {} },
  };
  const hub = {};
  runInNewContext(hubCode, { exports: hub, require: name => modules[name] ?? {} });
  return renderToStaticMarkup(React.createElement(hub.ParticipationHub, {
    marketId: page.marketId, listingId: page.listingId, initialSection: page.section, vendorMode: true,
    decisionAlert: page.decisionAlert, renderPage: body => body,
  }));
}

test('a declined alert opens its vendor’s declined dates with both decision notes visible', () => {
  const html = renderNotification('application_rejected');
  assert.match(html, /aria-pressed="true">Recusadas \(2\)/);
  assert.match(html, /2027-01-02.*Motivo da primeira recusa/);
  assert.match(html, /2027-01-03.*Motivo da segunda recusa/);
  assert.doesNotMatch(html, /Outro expositor|Inscrição confirmada|Ver histórico/);
});

test('an approval alert still opens the confirmed filter and shows confirmation', () => {
  const html = renderNotification('application_approved', [{ participation_id: '1', day: '2027-01-01' }]);
  assert.match(html, /aria-pressed="true">Confirmadas \(1\)/);
  assert.match(html, /Inscrição confirmada/);
  assert.match(html, /Confirmação do expositor/);
  assert.doesNotMatch(html, /Motivo da primeira recusa/);
});

test('a canceled date cannot inherit confirmation from a different date in the same series', () => {
  const html = renderNotification('application_approved', [{ participation_id: '5', day: '2027-01-05' }]);
  assert.match(html, /Esta inscrição não está mais confirmada/);
  assert.match(html, /2027-01-05.*Data cancelada pelo organizador/);
  assert.doesNotMatch(html, /Inscrição confirmada|Confirmação do expositor/);
});

test('a legacy approval without a date shows the application history without a confirmation banner', () => {
  const html = renderNotification('application_approved');
  assert.match(html, /Confira a situação de cada data/);
  assert.doesNotMatch(html, /Inscrição confirmada/);
});
