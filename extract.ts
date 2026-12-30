import fs from "node:fs";
import iconv from "iconv-lite";
import path from "node:path";

function collect(p: string) {
  const fileBuf = fs.readFileSync(p);
  const txt = iconv.decode(fileBuf, "shift_jis");

  const matchedStrings = txt.match(
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303F\uFF00-\uFFEF A-Za-z0-9\r\n…・―ー_◆:/\\\.[\]]{2,}/gu,
  );
  if (!matchedStrings) return [];
  const delRegex = [
    /^[\s\w：\\/._:＿]+/,
    /[\s\w：\\/._:＿]+$/,
    /\[[^[]+].*\n/,
    /\[[^[]+]$/,
    /^[\w\s!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]+$/,
  ];
  const matchedStringsWithoutWinBreak = matchedStrings.map((i) =>
    i.replace("\r", ""),
  );
  const texts = Array.from(
    new Set(
      matchedStringsWithoutWinBreak.filter((i) => {
        return !matchedStringsWithoutWinBreak.some((ii) => {
          return i !== ii && ii.includes(i);
        });
      }),
    ),
  )
    .map((i) => {
      const result1 = delRegex.reduce((res, regex) => {
        return res.replace(regex, "");
      }, i);
      return delRegex.reduce((res, regex) => {
        return res.replace(regex, "");
      }, result1);
    })
    .filter((i) => i.length > 1);
  return texts;
}

export default function extractTexts() {
  const output = Object.fromEntries(
    fs
      .readdirSync(".")
      .filter((i) => {
        return path.extname(i) === ".txt";
      })
      .map(collect)
      .flat()
      .sort((a, b) => b.length - a.length)
      .map((i) => [i, ""]),
  );

  fs.writeFileSync("output.json", JSON.stringify(output, null, 2));
}
