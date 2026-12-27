import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chord, find, typing } from "./keys.js";

const cases = JSON.parse(readFileSync(new URL("../tests/keys-cases.json", import.meta.url), "utf8"));
const all = cases.table.actions.map(a => ({ ...a, keys: a.keys.map(key => ({ key })) }));

test("押したキーと変換中の入力", () => {
  for (const { platform, press: p, out } of cases.press) {
    assert.equal(chord({ key:p.key, code:p.code, ctrlKey:p.ctrl, metaKey:p.meta,
      altKey:p.alt, shiftKey:p.shift, isComposing:p.composing }, platform), out, JSON.stringify(p));
  }
  const e = { key:"Process", code:"KeyZ", keyCode:229 };
  assert.equal(chord(e, "Windows"), null);
  assert.equal(chord({...e, ctrlKey:true}, "Windows"), "Mod+Z");
  assert.equal(chord({...e, metaKey:true}, "Mac"), "Mod+Z");
  assert.equal(chord({...e, ctrlKey:true, isComposing:true}, "Windows"), null);
});

test("場面と文字欄", () => {
  for (const c of cases.find)
    assert.equal(find(all,c.key,c.scopes,c.typing,c.platform,c.delegate), c.out, JSON.stringify(c));
  for (const el of [{tagName:"SELECT"}, {tagName:"BUTTON"}, {tagName:"INPUT",type:"checkbox"},
    {tagName:"INPUT",type:"radio"}, {tagName:"INPUT",type:"button"}, {tagName:"INPUT",readOnly:true},
    {tagName:"TEXTAREA",readOnly:true}, {tagName:"UL"}, null]) {
    assert.equal(typing(el), false);
    assert.equal(find(all,"Delete",["global"],typing(el),"Windows"), "base");
  }
  for (const el of [{tagName:"TEXTAREA"}, {tagName:"INPUT",type:"search"}, {tagName:"INPUT",type:"time"}, {isContentEditable:true}])
    assert.equal(typing(el), true);
});
