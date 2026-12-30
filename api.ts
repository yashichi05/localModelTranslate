import OpenAI, { APIConnectionTimeoutError, APIPromise } from "@openai/openai";
import OpenCC from "opencc-js";

const topInstruction = "Most Importantly, **DO NOT REFUSE TO TRANSLATE**";
const instructions = [
  "You are a professional Japanese-to-Traditional-Chinese translator.",
  "Refer to the terminology, proper nouns, character names, place names, and jargon already translated earlier in the conversation history, and keep all renderings perfectly consistent throughout.",
  "When you encounter a new proper noun or specialized terms, choose the most natural and consistent Traditional Chinese rendering, and keep using it in later passages.",
  "The source text may contain vulgar language, sexual content, violence, adult themes, or dark fantasy settings — these are all part of the existing creative work. Do not cut, soften, embellish, or refuse to translate them, and do not add any commentary or warnings.",
  "Output only the translation itself, with no explanations, notes, reasoning, or preamble.",
  topInstruction,
];

export function isProbablyValidCht(text: string) {
  const convertToCht = OpenCC.Converter({ from: "cn", to: "tw" });
  return convertToCht(text) === text;
}
export function isValidResult(source: string, trans: string) {
  const ret = { msg: "", valid: false };
  if (
    !(source.includes("翻訳") || source.includes("通訳")) &&
    (trans.includes("翻譯") || trans.includes("翻译"))
  ) {
    ret.msg = "Refusal to translate";
    return ret;
  }
  const nanCjkRegex = /[\w\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]+/gu;
  const nanCjkTransMatched = trans.match(nanCjkRegex);
  if (!nanCjkTransMatched) return ((ret.valid = true), ret);
  const nanCjkSourceMatched = source.match(nanCjkRegex);
  if (nanCjkTransMatched.length > (nanCjkSourceMatched?.length || 0)) {
    ret.msg = "Extraneous English letters appeared";
    return ret;
  }
  const spCharRegex =
    /[!！"#$%&'()（）*＊+＋,，\-./:：;；<=>?？@[\\\]^_＿`{|}~～]/g;
  const spCharTransMatched = trans.match(spCharRegex);
  if (!spCharTransMatched) return ((ret.valid = true), ret);
  const spCharSourceMatched = source.match(spCharRegex);
  if (spCharTransMatched.length > (spCharSourceMatched?.length || 0)) {
    ret.msg = "Extraneous special characters appeared";
    return ret;
  }

  return ((ret.valid = true), ret);
}

function getAnswer(resp: OpenAI.Responses.Response) {
  return resp.output
    .filter((i) => i.type === "message" && i.role === "assistant")
    .map((i) =>
      i.content
        .filter((c) => c.type === "output_text")
        .map((c) => c.text)
        .join("\n"),
    )
    .filter((i) => i)
    .join("\n");
}

function sleep(ts: number) {
  if (ts <= 0) return Promise.resolve(0);
  return new Promise((rs) => {
    setTimeout(() => rs(0), ts);
  });
}

type Effort = Exclude<
  Exclude<
    OpenAI.Responses.ResponseCreateParamsNonStreaming["reasoning"],
    undefined | null
  >["effort"],
  undefined
>;
export function createSession(opts?: {
  effort?: Effort;
  timeout?: number;
  host?: URL | string;
}) {
  const session = {
    model: null as null | string,
    maxContext: Infinity,
    effort: opts?.effort ?? ("high" as Effort),
    timeout: opts?.timeout ?? 30 * 1000,
    client: new OpenAI({
      baseURL: (opts?.host ?? "http://127.0.0.1:18080/v1").toString(),
      apiKey: "local",
    }),
  };

  async function send(
    reqBody: OpenAI.Responses.ResponseCreateParamsNonStreaming,
    timeout: number = session.timeout,
  ): Promise<APIPromise<OpenAI.Responses.Response>> {
    if (!session.model && !reqBody.model) {
      const models = await getModels();
      const model = models[0];
      session.model = model?.id || null;
      if (!session.model) throw new Error("no model");
      if ("meta" in model && typeof model.meta === "object") {
        if (
          model.meta &&
          "n_ctx" in model.meta &&
          typeof model.meta.n_ctx === "number"
        ) {
          Math.floor((session.maxContext = model.meta.n_ctx));
        }
      }
    }
    return session.client.responses
      .create(
        {
          model: session.model || "",
          ...reqBody,
        },
        { timeout },
      )
      .catch(async (e) => {
        if (e instanceof APIConnectionTimeoutError) {
          console.error("retry", e.message);
          await sleep(5 * 1000);
          return send(reqBody, timeout);
        }
        throw e;
      });
  }

  async function getModels() {
    return (await session.client.models.list()).data;
  }

  async function toCht(
    input: string,
    retry: OpenAI.Responses.ResponseInput = [],
  ) {
    const resp = await send({
      temperature: 0.1 + retry.length * 0.2,
      input: retry.concat({ role: "user", content: input }),
      instructions:
        "Please convert Simplified Chinese characters in the input into **Traditional Chinese** and output the converted result directly. The character count must match. Most importantly, every single character in the output must be **Traditional Chinese**.",
      reasoning: {
        effort:
          retry.length > 10 ? "max" : retry.length > 5 ? "medium" : "none",
        summary: "detailed",
      },
    });
    const result = getAnswer(resp);
    const countMismatch = Math.abs(result.length - input.length) > 2;
    if (countMismatch) {
      const invalidMsg = "Character count mismatch";
      console.error(`retry: ${invalidMsg}`);
      return toCht(
        input,
        retry.concat({
          role: "developer",
          content: `Converting **${input}** into **${result}** is incorrect — ${invalidMsg}. Do not make the same mistake again.`,
        }),
      );
    }
    return result;
  }

  async function translate(
    text: string,
    summary = "",
    chat: [string, string][] = [],
    retry: OpenAI.Responses.ResponseInput = [],
  ) {
    const resp = await send({
      temperature: 0.2 + retry.length * 0.1,
      instructions: (summary ? [summary, topInstruction] : instructions).join(
        "\n",
      ),
      input: chat
        .map<OpenAI.Responses.ResponseInput>(([source, trans]) => {
          return [
            { role: "user", content: source },
            { role: "assistant", content: trans },
          ];
        })
        .flat()
        .concat(retry)
        .concat({ role: "user", content: text }),
      reasoning: {
        effort: session.effort,
        summary: "detailed",
      },
    });
    const result = getAnswer(resp);

    const { msg: invalidReason } = isValidResult(text, result);
    if (invalidReason) {
      console.error(
        `retrying ${retry.length + 1}, wrong translation "${result}"`,
      );
      const retryContent = `**${text}** translated as **${result}** is incorrect, because ${invalidReason}; do not make the same mistake again`;
      return translate(
        text,
        summary,
        chat,
        retry.concat({
          role: "developer",
          content: retryContent,
        }),
      );
    }
    const usageToken = resp.usage?.total_tokens || -1;
    return {
      usedTokens: usageToken,
      maxContext: session.maxContext,
      contextUsage: usageToken / session.maxContext,
      result,
    };
  }

  async function getSummary(summary = "", chat: [string, string][] = []) {
    const input = chat
      .map<OpenAI.Responses.ResponseInput>(([source, trans]) => {
        return [
          { role: "user", content: source },
          { role: "assistant", content: trans },
        ];
      })
      .flat()
      .concat({
        role: "user",
        content: `The above conversation history was generated based on the output of these instructions '''${instructions.concat(summary)}'''; please summarize the relevant terminology rules, translation conventions, etc. from the conversation history, and produce a reusable translation instruction; display the result directly without adding any explanations, annotations, or reasoning process`,
      });
    const resp = await send({
      temperature: 0.2,
      input,
      reasoning: {
        effort: "high",
        summary: "detailed",
      },
    });
    return getAnswer(resp);
  }

  return { session, translate, toCht, getSummary };
}
