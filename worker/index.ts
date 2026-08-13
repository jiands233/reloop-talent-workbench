/** Cloudflare Worker entry point for the vinext-starter template. */
import { handleImageOptimization, DEFAULT_DEVICE_SIZES, DEFAULT_IMAGE_SIZES } from "vinext/server/image-optimization";
import handler from "vinext/server/app-router-entry";

interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  DEEPSEEK_API_KEY?: string;
  IMAGES: {
    input(stream: ReadableStream): {
      transform(options: Record<string, unknown>): {
        output(options: { format: string; quality: number }): Promise<{ response(): Response }>;
      };
    };
  };
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

// Image security config. SVG sources with .svg extension auto-skip the
// optimization endpoint on the client side (served directly, no proxy).
// To route SVGs through the optimizer (with security headers), set
// dangerouslyAllowSVG: true in next.config.js and uncomment below:
// const imageConfig: ImageConfig = { dangerouslyAllowSVG: true };

const worker = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/ai") {
      return handleDeepSeekAssistant(request, env);
    }

    if (url.pathname === "/_vinext/image") {
      const allowedWidths = [...DEFAULT_DEVICE_SIZES, ...DEFAULT_IMAGE_SIZES];
      return handleImageOptimization(request, {
        fetchAsset: (path) => env.ASSETS.fetch(new Request(new URL(path, request.url))),
        transformImage: async (body, { width, format, quality }) => {
          const result = await env.IMAGES.input(body).transform(width > 0 ? { width } : {}).output({ format, quality });
          return result.response();
        },
      }, allowedWidths);
    }

    return handler.fetch(request, env, ctx);
  },
};

export default worker;

type DeepSeekResponse = {
  choices?: Array<{ message?: { content?: string } }>;
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

async function handleDeepSeekAssistant(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") {
    return json({ error: "仅支持 POST 请求。" }, 405);
  }

  if (!env.DEEPSEEK_API_KEY) {
    return json({
      error: "DEEPSEEK_API_KEY 尚未配置。请在 ChatGPT 站点的运行环境中添加密钥后重试。",
    }, 503);
  }

  let instruction = "";
  let resumeName = "";
  try {
    const body = await request.json() as { instruction?: unknown; resumeName?: unknown };
    instruction = typeof body.instruction === "string" ? body.instruction.trim() : "";
    resumeName = typeof body.resumeName === "string" ? body.resumeName.trim() : "";
  } catch {
    return json({ error: "请求内容无法读取。" }, 400);
  }

  if (!instruction) {
    return json({ error: "请先输入人才需求或粘贴简历文本。" }, 400);
  }
  if (instruction.length > 12_000) {
    return json({ error: "单次输入不能超过 12,000 个字符。" }, 400);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);

  try {
    const deepSeekResponse = await fetch("https://api.deepseek.com/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.DEEPSEEK_API_KEY}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: "deepseek-chat",
        temperature: 0.25,
        max_tokens: 900,
        messages: [
          {
            role: "system",
            content: "你是 RE:LOOP 招聘工作台的 AI 助手。仅依据用户提供的文本进行判断，不要编造候选人事实。用简洁中文输出四部分：判断、建议筛选、建议标签、待确认信息。若文本是招聘需求，明确岗位关键责任和优先验证点；若文本是候选人简历，明确匹配岗位和证据缺口。",
          },
          {
            role: "user",
            content: `${instruction}${resumeName ? `\n\n已选择文件名：${resumeName}（请仅把它作为上下文名称；未提供的文件内容不要推断）。` : ""}`,
          },
        ],
      }),
      signal: controller.signal,
    });

    if (!deepSeekResponse.ok) {
      return json({ error: "DeepSeek 暂时无法处理请求，请稍后重试。" }, deepSeekResponse.status === 429 ? 429 : 502);
    }

    const payload = await deepSeekResponse.json() as DeepSeekResponse;
    const content = payload.choices?.[0]?.message?.content?.trim();
    if (!content) {
      return json({ error: "DeepSeek 没有返回可用结果，请重试。" }, 502);
    }

    return json({ content });
  } catch (error) {
    const message = error instanceof DOMException && error.name === "AbortError"
      ? "DeepSeek 响应超时，请缩短输入后重试。"
      : "无法连接 DeepSeek，请稍后重试。";
    return json({ error: message }, 502);
  } finally {
    clearTimeout(timeout);
  }
}
