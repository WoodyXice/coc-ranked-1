import assert from "node:assert/strict";
import test from "node:test";
import { matchesStyleName, styleColors } from "../src/strategy-search.mjs";

test("strategy search accepts partial names, ordered characters and known aliases", () => {
  for (const term of ["", "蓝胖", "天 蓝", "超级蓝胖", "隐龙"]) assert.ok(matchesStyleName("蓝胖", term));
  // Sub-style names find their merged parent.
  assert.ok(matchesStyleName("气球冰狗", "火球狗球"));
  assert.ok(matchesStyleName("火球拆阵", "四王"));
  assert.ok(matchesStyleName("根蔓武神", "根武"));
  assert.ok(!matchesStyleName("根蔓武神", "神根"));
  assert.ok(!matchesStyleName("气球冰狗", "蓝胖"));
  assert.deepEqual(styleColors("根蔓武神"), styleColors("根蔓武神"));
  assert.notEqual(styleColors("根蔓武神").pointColor, styleColors("蓝胖").pointColor);
});
