if (require("./app.cjs").standalone(module)) return;
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict')
const context=vm.createContext({assert})
for(let file of ['language','pattern','functions','model'])vm.runInContext(fs.readFileSync('src/'+file+'.js','utf8'),context)
vm.runInContext(`
const code=blank.replace('bars 4','bars 4\\n    unit 1/8\\n    R C4(hold=1/4) R |')
const note=parse(code).plan.notes[0]
assert.equal(note.start,480)
assert.equal(note.len,960)
const test=code.replace('mix 80','follow test\\n  mix 80')+'\\nchords test {\\n  i\\n}'
const a=parse(test),b=parse('key D\\n'+test)
assert.equal(a.plan.notes.length,4)
assert.equal(b.plan.notes[0].pitch-a.plan.notes[0].pitch,2)
assert.equal(b.plan.notes.at(-1).pitch,a.plan.notes.at(-1).pitch)
assert.throws(()=>parse(test.replace('follow test','follow missing')))
assert.throws(()=>parse(code.replace('hold=1/4','hold=1/4,gate=50%')))
assert.equal(parse(blank.replace('bars 4','bars 4\\n [C4 Eb4 G4]:1/2')).plan.notes.length,3)
assert.equal(parse(blank.replace('bars 4','bars 4\\n at 2:2:80 C4')).plan.notes[0].start,4880)
const routed=blank.replace('mix 80','route 3 Other 75\\n  mix 80')+'\\n'+trackText('Other')+'\\nbus 3 40 0'
const strip=parse(routed).plan.channels[0]
assert.equal(strip.bus_gain,.4)
assert.equal(strip.sidechain,1)
assert.throws(()=>parse(routed.replace('3 Other','3 Track_01')))
assert.equal(parse(routed.replace('40 0','40 1')).plan.channels[0].bus_gain,0)
const design = '  design [1,2,"主旋律","D ドリアン","上行","アルペジオ","裏拍","応答"]'
const designed = code.replace('  mix', design+'\\n  mix')
const song = parse(designed)
assert.equal(song.tracks[0].designs[0].values[3], 'アルペジオ')
assert.deepEqual(song.plan.notes.map(n=>[n.start,n.len,n.pitch,n.vel]), [[note.start,note.len,note.pitch,note.vel]])
assert.equal(song.tracks[0].performance[0].pitch,note.pitch)
assert.throws(()=>parse(designed.replace('  mix',design+'\\n  mix')), /重複/)
assert.throws(()=>parse(designed.replace('1,2','3,2')))
assert.equal(parse(designed.replace('  mix',design.replace('1,2','3,4')+'\\n  mix')).tracks[0].designs.length,2)
console.log('model OK')
`,context)
vm.runInContext(`
const arranged=code.replace('at bar 1 use part1','at second use part1 fill=loop')+'\\narrangement {\\n section first 4bars\\n section second 8bars\\n marker loop_start at second\\n marker loop_end at second.end\\n region loop {\\n from loop_start\\n to loop_end\\n }\\n}'
const sections=parse(arranged)
assert.equal(sections.plan.notes.length,2)
assert.equal(sections.arrangement.regions[0].start,4*3840)
assert.equal(parse(arranged.replace('first 4bars','first 8bars')).plan.notes[0].start,8*3840+480)
assert.equal(parse(arranged.replace('fill=loop','fill=stretch')).plan.notes[0].len,1920)
assert.throws(()=>parse(arranged.replace('at second use','at missing use')))
`,context)
vm.runInContext(`
const drum=blank.replace('mix 80','apply beat\\n  mix 80')+'\\npattern beat {\\n steps 4\\n kick x...\\n}'
assert.equal(parse(drum).plan.notes.length,4)
assert.throws(()=>parse(drum.replace('x...','x..')))
const patterned=test.replace('follow test','follow test\\n  apply patternA')+'\\npattern patternA {\\n unit 1/1\\n degrees [1]\\n}'
assert.equal(parse(patterned).plan.notes.length,2)
`,context)
vm.runInContext(`
const template=blank.replace(/clip part1 [{][^}]*[}]/,"clip part1 = identity(C4)")
const fn="fn identity(x: Pitch) -> Pitch {\\n return x\\n}\\n"
assert.equal(parse(fn+template).plan.notes.length,1)
assert.throws(()=>parse(fn.replace("return x","return x + 250ms")+template))
assert.throws(()=>parse(fn.replace("return x","return identity(x)")+template))
assert.throws(()=>parse(fn.replace("return x","return globalThis()")+template))
`,context)
vm.runInContext(`
const rests=blank.replace("bars 4","bars 4\\n    tuplet(3:2) { R R R }\\n    fit 1/4 { R*2 R R }")
assert.equal(parse(rests).tracks[0].clips[0].cursor,1920)
const varied=parse(code.replace("at bar 1 use part1","at bar 1 use part1 scale=200 transpose=1 velocity=50"))
assert.equal(varied.plan.notes[0].start,960)
assert.equal(varied.plan.notes[0].pitch,note.pitch+1)
assert.equal(varied.plan.notes[0].vel,note.vel/2)
`,context)
vm.runInContext(`
const varying=parse("meter_at 3840 6/8\\ntempo_at 6720 1000000 curve\\n"+blank.replace("at bar 1","at bar 3"))
assert.equal(varying.tracks[0].places[0].start,6720)
assert.equal(varying.grid.number(9600),4)
assert.equal(varying.tempoPoints.length,1)
assert(varying.plan.tempos.length>100)
assert.equal(varying.plan.tempos.at(-1).us,1000000)
assert.equal(Math.round(timeline(varying.plan).tick(timeline(varying.plan).seconds(3333))),3333)
`,context)
vm.runInContext(`
const shorthand=['track piano {',' instrument "Grand Piano"',' clip part {',' voice right {',' R R',' }',' voice left {',' R',' }',' }','}'].join('\\n')
const part=parse(shorthand).tracks[0]
assert.equal(part.gain,80)
assert.equal(part.places[0].start,0)
assert.equal(part.clips[0].extent,960)
const higher=['fn positive(v: Int) -> Bool {',' return v > 0','}','fn helper(v: Int) -> Int {',' return v + 1','}','fn sum() -> Int {',' let result = 0',' for v in map(filter(range(4), positive), helper) {',' result = result + v',' }',' return result','}','let total = sum()','let rng = random(seed=42)'].join('\\n')
assert.doesNotThrow(()=>parse(higher+'\\n'+shorthand))
assert.throws(()=>parse('let nope = random()\\n'+shorthand))
`,context)
vm.runInContext(`
const event=progression("i","C","close",3840)[0]
assert.equal(chordDisplay(event,"C","number"),"1m")
assert.equal(chordDisplay(event,"C","roman"),"i")
assert.equal(chordDisplay(event,"C","symbol"),"Cm")
assert.equal(parse(blank.replace("bars 4","bars 4\\n    chord(C7)")).plan.notes.length,4)
const ranged=parse(test.replace("follow test","follow test\\n  range C3..C6\\n  override bar 1 {\\n    voicing [Ab2 Eb3 C4]\\n  }").replace("range C3","range C2"))
assert.deepEqual(ranged.tracks[0].harmony[0].pitches,[44,51,60])
`,context)

const spec=fs.readFileSync('Theorenone-Implementation-Kit/Language-Spec.md','utf8').replaceAll('\r','')
const example=spec.slice(spec.indexOf('chords harmony { Cm | Ab | Eb | Bb | }')).split('~~~')[0]
assert(example.includes('clip picking'))
context.example='tempo 120\nmeter 6/8\n'+example
vm.runInContext(`
{
 const m=parse(example), tm=timeline(m.plan)
 const notes=m.plan.notes
 assert.equal(notes.length,48)
 assert.deepEqual([22,23,46,47].map(i=>tm.seconds(notes[i].start)),[5.5,5.75,11.5,11.75])
 assert.equal(tm.seconds(notes[22].start+notes[22].len),5.75)
 assert.equal(tm.seconds(notes[46].start+notes[46].len),12)
}
`,context)
vm.runInContext(`
{
const make=expr=>parse(blank.replace(/clip part1 [^}]*}/,"clip part1 = "+expr)).tracks[0].clips[0]
const clip=make("sequence(rest(3840), event(C4,ticks=100,velocity=55),rest(480))")
assert.equal(clip.bars,2)
assert.equal(clip.notes[0].start,3840)
assert.equal(clip.notes[0].len,100)
assert.equal(clip.notes[0].vel,55)
assert.throws(()=>make("event(C4,10,128)"))
assert.throws(()=>make("sequence(rest(47185920),C4)"))
assert.equal(make("parallel(rest(960),C4)").notes[0].start,0)
}
`,context)
vm.runInContext(`
{
const f=scoreFunctions((ok,msg)=>assert(ok,msg))
for(const line of ['enum Mode { Fixed, Free }','struct Item { label: String, value: Pitch, mode: Mode }','let item = Item("label", C4, Mode.Fixed)','let selected = filter([item], |v| v.mode == Mode.Fixed)','let read = |v| v.value'])assert(f.consume(line))
assert.equal(f.expand('map(selected,read)').notes[0].pitch,60)
assert.equal(f.expand('map(filter(selected, |x| x.label == "label"), |v| v.value)').notes.length,1)
assert.throws(()=>f.expand('item.constructor'))
assert.throws(()=>f.expand('Item(3,C4,Mode.Free).value'))
}
`,context)
vm.runInContext(`
{
const shifted=blank.replace('bars 4','bars 4\\n    tuplet(3:2) { R R R }\\n    tuplet(5:4) { R R R R R }\\n    C4(offset=-12ms)')
const score=parse('meter_at 3840 6/8\\ntempo_at 1920 1000000\\n'+shifted)
const n=score.tracks[0].clips[0].notes[0]
assert.equal(n.start,2880)
assert.equal(score.plan.notes[0].start,2868)
assert.equal(parse(score.lines.join('\\n')).plan.notes[0].start,2868)
assert.equal(parse(blank.replace('bars 4','bars 4\\n    '+noteText(n))).plan.notes[0].start,2857)
assert.throws(()=>parse(shifted.replace('-12ms','-2001ms')))
}
`,context)

vm.runInContext(`
{
const bad=['fn unused(t: Time) -> Time {','if false {','return t + 1Hz','}','return t','}'].join('\\n')+'\\n'
assert.throws(()=>parse(bad+blank),/3 行目.*単位/)
assert.doesNotThrow(()=>parse(bad.replace('1Hz','1ms')+blank))
assert.doesNotThrow(()=>parse('let label = "https://example.invalid/path/*" // metadata\\n'+blank))
assert.throws(()=>parse('fn recurse(x: Int) -> Int {\\n return recurse(x)\\n}\\nlet t = recurse(1)\\n'+blank),/上限/)
}
`,context)
vm.runInContext(`
{
for(const [symbol,detune] of [["C4(+15c)",15],["Eb4(-12c)",-12],["F##4",0],["Bbb4",0]]){
const song=parse("tuning 442Hz\\n"+blank.replace("bars 4","bars 4\\n "+symbol))
const item=song.tracks[0].clips[0].notes[0]
assert.equal(item.cents,detune)
assert.equal(song.tuning,442)
assert.equal(song.plan.notes[0].detune,1200*Math.log2(442/440)+detune)
assert.equal(parse(blank.replace("bars 4","bars 4\\n "+noteText(item))).plan.notes[0].pitch,item.pitch)
}
}
`,context)
vm.runInContext(`
for(const [unit,seconds] of [["1/8",4.23529],["1/4",2.11765],["1/4.",1.41176]]){
const tune=parse(blank.replace("tempo 120","tempo 85 "+unit).replace("meter 4/4","meter 6/8"))
assert(Math.abs(timeline(tune.plan).seconds(tune.bar)-seconds)<.0001)
}
`,context)
