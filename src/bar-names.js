// One-based, half-open intervals. Names never determine playback length.
function readBarName(arrangement,line,row,check) {
  const m = /^bars_name\s+(\d+)\s+(\d+)\s+(".*")$/u.exec(line);
  let name;
  if (m) try { name = JSON.parse(m[3]); } catch {}
  const first = +m?.[1], last = first + +m?.[2];
  check(name?.trim() && first>0 && first<last && Number.isSafeInteger(last),
    "始まりの小節、小節数、二重引用符で囲んだ名前を確認してください");
  const names = arrangement.barNames ??= [];
  check(!names.some(n=>first<n.last && n.first<last),"名前を付ける小節が重なっています");
  names.push({first,last,name,row});
}

function barNameLines(names) {
  return names.sort((a,b)=>a.first-b.first).map(({first,last,name})=>
    "bars_name "+first+" "+(last-first)+" "+JSON.stringify(name));
}

function barNameChange(source,{first,count,name,action}) {
  const last = first+count;
  if (!Number.isSafeInteger(first) || first<1 || !Number.isSafeInteger(count) || count<1 ||
      !Number.isSafeInteger(last)) throw Error("始まりの小節と小節数を確認してください");
  const remove = action==="remove_bar_name";
  if (!remove && (typeof name!=="string" || !name.trim())) throw Error("名前を入力してください");
  const {lines,arrangement} = parse(source);
  const output = [];
  for (const n of arrangement.barNames ?? []) {
    if (n.last<=first || last<=n.first) continue;
    if (n.first<first) output.push({...n,last:first});
    if (last<n.last) output.push({...n,first:last});
    lines[n.row] = null;
  }
  if (!remove) output.push({first,last,name});
  const rows = barNameLines(output);
  const index = lines.indexOf(null);
  lines.splice(index<0 ? lines.length-Number(lines.at(-1)==="") : index,0,...rows);
  return lines.filter(line=>line!==null).join("\n");
}

// barSlices has already assigned the destination and resolved clipboard owners.
function rewriteBarNames(song,parts) {
  const names = song.arrangement.barNames ?? [];
  const output = [];
  for (const part of parts) {
    if (part.empty) continue;
    for (const n of (part.owner ?? song).arrangement.barNames ?? []) {
      const lo = Math.max(n.first,part.from), hi = Math.min(n.last,part.from+part.size);
      const shift = part.at-part.from;
      if (lo>=hi) continue;
      // Taking bars out of a named part leaves one shorter part. A repeat goes
      // back to earlier bars, so it stays a part of its own.
      const prev = output.find(q=>q.from===n && q.last===lo+shift && q.end<=lo);
      if (prev) Object.assign(prev,{last:hi+shift,end:hi});
      else output.push({first:lo+shift,last:hi+shift,name:n.name,from:n,end:hi});
    }
  }
  for (const n of names) song.lines[n.row] = "";
  if (output.length) song.lines[names[0]?.row ?? song.lines.length] = barNameLines(output).join("\n");
}
