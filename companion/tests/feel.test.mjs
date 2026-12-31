// Pulling the drawer past its edge, and what happens when the finger lets go.
import assert from "node:assert/strict";
import { test } from "node:test";

import { drawerAt, drawerCloses, rubber } from "../src/hemi/site/feel.js";

test("a rubber band follows less the farther it is pulled, and has an end", () => {
  assert.equal(rubber(0, 300), 0);
  assert.ok(rubber(50, 300) < 50);
  assert.ok(rubber(200, 300) - rubber(150, 300) < rubber(50, 300));
  assert.ok(rubber(100000, 300) < 300);
  assert.equal(rubber(-80, 300), -rubber(80, 300));
});

test("the drawer goes along with the finger, but not past fully closed", () => {
  assert.equal(drawerAt(-120, 288), -120);
  assert.equal(drawerAt(-900, 288), -288);
  assert.ok(drawerAt(60, 288) > 0 && drawerAt(60, 288) < 60);
});

test("it closes when pushed more than half away or flicked, and otherwise springs back", () => {
  assert.equal(drawerCloses(-160, 0, 288), true);
  assert.equal(drawerCloses(-60, 0, 288), false);
  assert.equal(drawerCloses(-60, -0.8, 288), true);
  assert.equal(drawerCloses(-160, 0.6, 288), false);
  assert.equal(drawerCloses(90, 0, 288), false);
});
