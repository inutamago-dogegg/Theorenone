import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chord, find, focus, label } from "./keys.js";

const cases = JSON.parse(readFileSync(new URL("../tests/keys-cases.json", import.meta.url), "utf8"));
const rows = actions => actions.map(a => ({ scopes:[], ...a, keys: a.keys.map(key => ({ key })) }));

const all = rows(cases.table.actions);
const shared = rows(cases.common.map(({ action, words }) => ({ ...action, words })));

test("押したキーと変換中の入力", () => {
  for (const { platform, press: p, out, label: expected } of cases.press) {
    if (out) assert.equal(label(out, platform), expected);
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
    assert.equal(find(c.common ? shared : all,c.key,c.scopes,c.focus,c.platform,c.delegate), c.out, JSON.stringify(c));
  const controls = [{tagName:"SELECT"}, {tagName:"BUTTON"}, {tagName:"INPUT",type:"checkbox"},
    {tagName:"INPUT",type:"radio"}, {tagName:"INPUT",type:"button"}, {tagName:"SPAN",closest:s => s.includes("button")},
    {tagName:"OPTION",closest:s => s.includes("select")}];
  const open = [{tagName:"INPUT",readOnly:true}, {tagName:"INPUT",disabled:true}, {tagName:"TEXTAREA",disabled:true},
    {tagName:"TEXTAREA",readOnly:true}, {tagName:"UL"}, null];
  for (const el of [...controls, ...open]) {
    assert.equal(focus(el), controls.includes(el) ? "control" : "open");
    assert.equal(find(shared,"Backspace",["global"],focus(el),"Windows"), controls.includes(el) ? null : "delete");
    assert.equal(find(all,"Delete",["global"],focus(el),"Windows"), "base");
  }
  for (const el of [{tagName:"TEXTAREA"}, {tagName:"INPUT",type:"search"}, {tagName:"INPUT",type:"time"}, {isContentEditable:true}])
    assert.equal(focus(el), "text");
});
