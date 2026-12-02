const args = process.argv.slice(2);
const [command = "start"] = args;

if (args.length <= 1 && command === "start") {
  void import("./index.js");
} else if (args.length === 1 && command === "setup:telegram") {
  void import("./cli.js");
} else {
  const usage = "Usage: reposter [start | setup:telegram | --help]";
  if (args.length === 1 && (command === "--help" || command === "-h")) {
    console.log(usage);
  } else {
    console.error(usage);
    process.exitCode = 1;
  }
}
