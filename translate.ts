import { createSession, isProbablyValidCht } from "./api.ts";
import fs from "node:fs";
import readline from "node:readline";
import extractTexts from "./extract.ts";

const outputFileName = "output.json";
const outputChtFileName = "output_cht.json";
const summaryFileName = "summary.json";
const finalSummaryFileName = "resultSummary.md";

if (!fs.existsSync(outputFileName)) {
  extractTexts();
}
if (!fs.existsSync(summaryFileName)) {
  fs.writeFileSync(summaryFileName, JSON.stringify([]));
}

const session = createSession();
const output: Record<string, string> = JSON.parse(
  fs.readFileSync(outputFileName).toString(),
);
let [lastSummarySource = "", summary = ""] = JSON.parse(
  fs.readFileSync(summaryFileName).toString(),
) as [string, string];
const outputAry = Object.entries(output);
const lastSummarySourceIndex = outputAry.findIndex(
  ([source]) => source === lastSummarySource,
);
const lastTransIndex = outputAry.findLastIndex(([, trans]) => trans);
const lastInput = outputAry.slice(
  lastSummarySourceIndex + 1,
  lastTransIndex + 1,
);
const last10TimeCost = Array(10).fill(0);

for (let index = lastTransIndex + 1; index < outputAry.length; index++) {
  const [source] = outputAry[index];
  const startTs = Date.now();
  const { contextUsage, result } = await session.translate(
    source,
    summary,
    lastInput,
  );
  last10TimeCost.splice(0, 1);
  last10TimeCost.push(Date.now() - startTs);
  const avgCost =
    last10TimeCost.reduce((r, c) => r + c, 0) / last10TimeCost.length;

  lastInput.push([source, result]);
  outputAry[index][1] = result;
  fs.writeFileSync(
    outputFileName,
    JSON.stringify(Object.fromEntries(outputAry), null, 2),
  );
  logInline([
    `${index + 1} / ${outputAry.length}`,
    `conetxt usage: ${Math.floor(contextUsage * 100)}%`,
    `chat length: ${lastInput.length}`,
    `avg cost time: ${(avgCost / 1000).toFixed(2)}s`,
  ]);
  if (contextUsage >= 0.7 || (avgCost >= 10000 && lastInput.length >= 50)) {
    console.log("Generating Summary");
    const summaryNew = await session.getSummary(summary, lastInput);
    lastInput.splice(0, Infinity);
    summary = summaryNew;
    fs.writeFileSync(summaryFileName, JSON.stringify([source, summary]));
  }
}
if (!fs.existsSync(finalSummaryFileName)) {
  console.log("Generating Final Summary");
  fs.writeFileSync(
    "resultSummary.md",
    await session.getSummary(summary, lastInput),
  );
}

if (!fs.existsSync(outputChtFileName)) {
  fs.writeFileSync(outputChtFileName, JSON.stringify({}));
}
const converted: Record<string, string> = JSON.parse(
  fs.readFileSync(outputChtFileName).toString(),
);
for (let index = 0; index < outputAry.length; index++) {
  const [source, trans] = outputAry[index];
  logInline(`Checking Chinese ${index} / ${outputAry.length}`);
  if (source in converted) continue;
  converted[source] = isProbablyValidCht(trans)
    ? trans
    : await session.toCht(trans);
  fs.writeFileSync(outputChtFileName, JSON.stringify(converted, null, 2));
}

function logInline(text: string | string[]) {
  readline.cursorTo(process.stdout, 0, 0);
  readline.clearScreenDown(process.stdout);
  const texts = ([] as string[]).concat(text);
  texts.forEach((t) => {
    console.log(t);
  });
}
