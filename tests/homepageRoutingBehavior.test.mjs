import test from "node:test";
import assert from "node:assert/strict";
import { resolveMarketingApplicationPath, marketingApplicationDefinitions } from "../src/pages/marketingApplications.ts";

test("application routes distinguish available, unavailable and unknown destinations", () => {
  assert.equal(resolveMarketingApplicationPath('/applications').kind, 'other');
  for (const path of ['/applications/topicwise', '/applications/topicwise/act', '/applications/topicwise/team']) assert.equal(resolveMarketingApplicationPath(path).kind, 'unavailable');
  for (const path of ['/applications/unknown-test-application', '/applications/unknown-test-application/act']) assert.equal(resolveMarketingApplicationPath(path).kind, 'not-found');
  for (const path of ['/applications/campaign', '/applications/campaign/act', '/applications/campaign/team', '/applications/goudhan']) assert.equal(resolveMarketingApplicationPath(path).kind, 'available');
  assert.equal(resolveMarketingApplicationPath('/CampaignOS').kind, 'other');
  assert.equal(resolveMarketingApplicationPath('/engine').kind, 'other');
});

test("the shared catalogue retains TopicWise as unavailable", () => {
  const topicwise = marketingApplicationDefinitions.find(item => item.key === 'topicwise');
  assert.equal(topicwise.status, 'COMING SOON');
  assert.equal(topicwise.hasDetailPage, false);
  assert.equal(topicwise.enabled, false);
});

import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

test("applications gateway includes unavailable entry without a detail action", () => {
  const source = readFileSync(new URL('../src/pages/MarketingGateways.tsx', import.meta.url), 'utf8');
  const jsx = (type, props) => ({ type, props });
  const carousel = () => null;
  const ctx = { exports: {}, require(name) {
    if (name === 'react') return {};
    if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
    if (name === 'lucide-react') return {};
    if (name.includes('VoiceUpStoryCarousel')) return { VoiceUpStoryCarousel: carousel };
    throw Error(`unexpected import ${name}`);
  }};
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText, ctx);
  const apps = [
    { key:'campaign', name:'CampaignOS', status:'LIVE', statusDisplay:'Live', description:'Campaign', enabled:true, highlights:[] },
    { key:'topicwise', name:'TopicWiseOS', status:'COMING SOON', statusDisplay:'Coming soon', description:'Learning', enabled:false, hasDetailPage:false, highlights:[] }
  ];
  const screen = ctx.exports.MarketingApplicationGateways({page:'applications', applications:apps, t:key=>key});
  const tree = screen.type(screen.props);
  const carouselNode = tree.props.children.find(node => node?.type === carousel);
  assert.ok(carouselNode);
  assert.deepEqual(Array.from(carouselNode.props.slideIds), ['campaign','topicwise']);
  assert.equal(carouselNode.props.customSlides.topicwise.status, 'Coming soon');
  assert.equal(carouselNode.props.actions.topicwise, undefined);
  assert.equal(typeof carouselNode.props.actions.campaign.onClick, 'function');
});
