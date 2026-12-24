const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict')
const context=vm.createContext({assert})
for(let file of ['language','model'])vm.runInContext(fs.readFileSync('src/'+file+'.js','utf8'),context)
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
console.log('model OK')
`,context)
