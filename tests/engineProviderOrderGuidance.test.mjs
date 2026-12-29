import assert from "node:assert/strict";
import test from "node:test";
import { checkoutBlock, manualRefundLimit, orderBalance } from "../src/engine/saas/commerce/orderGuidance.ts";
import { translateCommerce } from "../src/engine/saas/commerce/copy.ts";

test("a cancelled paid order never requests another payment or presumes a refund", () => {
  assert.deepEqual(orderBalance(true, 500, 0, 300), {due: 0, refundOutstanding: 0, reviewCancellation: true});
  assert.deepEqual(orderBalance(true, 500, 500, 300), {due: 0, refundOutstanding: 300, reviewCancellation: false});
  assert.deepEqual(orderBalance(true, 500, 500, 0), {due: 0, refundOutstanding: 0, reviewCancellation: false});
});
test("manual refund recording excludes online funds and prior refunds", () => {
  const cash = { method:"cash", kind:"received", amountMinor:300 };
  const online = { ...cash, method:"online" };
  assert.equal(manualRefundLimit([online],300),0);
  assert.equal(manualRefundLimit([cash,online,{...cash,kind:"refunded",amountMinor:125}],475),175);
  assert.equal(manualRefundLimit([cash],150),150);
  assert.equal(manualRefundLimit([cash,{...cash,kind:"refunded"}],0),0);
});
test("partial returns account for money already sent back without double counting", () => {
  assert.equal(orderBalance(false, 800, 300, 700).refundOutstanding, 200);
  assert.equal(orderBalance(false, 800, 300, 500).refundOutstanding, 0);
  assert.equal(orderBalance(false, 800, 300, 400).due, 100);
});
test("basket blockers follow server readiness and have localised next steps", () => {
  const b = {ready: false, lines: [{}], shares: [{}]};
  assert.equal(checkoutBlock({...b,ready:true},true),null);
  for(const [basket,area,expected] of [
    [{...b,lines:[]},false,"emptyCheckout"],[b,false,"chooseAreaFirst"],
    [{...b,lines:[{problem:"insufficient_stock"}]},true,"checkBasketItems"],
    [{...b,shares:[{problem:"no_delivery"}]},true,"checkDelivery"],
    [{...b,couponProblem:"invalid"},true,"checkCoupon"],[b,true,"refreshBasket"]
  ]) assert.equal(checkoutBlock(basket,area),expected);
  for(const k of ["emptyCheckout","chooseAreaFirst","checkBasketItems","checkDelivery","checkCoupon","refreshBasket","cancelReview","remainingRefund"]) {
    assert.match(translateCommerce("en")(k),/[a-z]/i);
    assert.match(translateCommerce("hi")(k),/[\u0900-\u097f]/);
    assert.match(translateCommerce("or")(k),/[\u0b00-\u0b7f]/);
  }
});
