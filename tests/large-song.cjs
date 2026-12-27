const fs = require("node:fs");
const vm = require("node:vm");

exports.engine = function engine(mark) {
  const context = vm.createContext({mark});
  for (const name of ["language", "pattern", "functions", "model"]) {
    let code = fs.readFileSync("src/" + name + ".js", "utf8");
    if (mark && name === "model")
      code = code.replace("let bar = (beats * 3840)", "mark(); let bar = (beats * 3840)");
    vm.runInContext(code, context);
  }
  return vm.runInContext("({parse, blank, trackText})", context);
};

exports.report = function report(samples) {
  for (const [name, times] of Object.entries(samples)) {
    times.sort((a,b) => a-b);
    const median = times[Math.floor(times.length/2)];
    console.log(name, times.length, "median", median.toFixed(2), "max", times.at(-1).toFixed(2), "ms");
    if (!Number.isFinite(median) || median > 10000) throw Error(name + " stalled");
  }
};

exports.longSong = function longSong({trackText}) {
  const tracks = Array.from({length:20}, (_, i) => {
    const count = [1, 2, 4, 8][i % 4];
    const notes = Array.from({length:100 * count}, (_, j) =>
      `    at ${j * 3840 / count}/3840 C${2 + i % 5}:360/3840(vel=${60 + j % 30})`);
    return trackText("Lane_" + i)
      .replace("bars 4", ["bars 100", ...notes, "  }", "  clip part2 {", "    bars 100", ...notes].join("\n"))
      .replace("at bar 1 use part1", "at bar 1 use part1\n  at bar 101 use part2");
  });
  return "tempo 120\nmeter 4/4\n" + tracks.join("\n");
};

exports.largeSong = function largeSong({blank}) {
  const head = blank.replace("bars 4", "bars 4\n    at 0/3840 C4:480/3840(vel=90)") + "\n//";
  return head + "音".repeat(2500000) + "\n//" + "音".repeat(1000000) + "a".repeat(4500000 - head.length - 3);
};
