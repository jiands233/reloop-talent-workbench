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

    if (url.pathname === "/api/ai/jd") {
      return handleDeepSeekJDAnalysis(request, env);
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

const jdRoleTypes = [
  "product-strategy",
  "product-operations",
  "growth-commercial",
  "algorithm-model",
  "ai-engineering",
  "backend-architecture",
  "data-science",
  "research",
  "solution",
  "sales-success",
  "recruiting",
  "organization-management",
  "autonomous-driving",
  "design-experience",
] as const;

type JDRoleType = (typeof jdRoleTypes)[number];

type JDAnalysis = {
  jobTitle: string;
  summary: string;
  roleTypes: JDRoleType[];
};

function resolveDeepSeekApiKey(value: unknown, env: Env): string | null {
  if (typeof value === "string" && value.trim()) {
    const apiKey = value.trim();
    return apiKey.length <= 512 ? apiKey : null;
  }
  return env.DEEPSEEK_API_KEY?.trim() || null;
}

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

  let instruction = "";
  let resumeName = "";
  let requestApiKey: unknown;
  try {
    const body = await request.json() as { instruction?: unknown; resumeName?: unknown; apiKey?: unknown };
    instruction = typeof body.instruction === "string" ? body.instruction.trim() : "";
    resumeName = typeof body.resumeName === "string" ? body.resumeName.trim() : "";
    requestApiKey = body.apiKey;
  } catch {
    return json({ error: "请求内容无法读取。" }, 400);
  }

  const deepSeekApiKey = resolveDeepSeekApiKey(requestApiKey, env);
  if (!deepSeekApiKey) {
    return json({ error: "尚未配置 DeepSeek API Key。请前往「设置 → AI 设置」填写后重试。" }, 503);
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
        Authorization: `Bearer ${deepSeekApiKey}`,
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

function parseJDAnalysis(content: string): JDAnalysis | null {
  const fencedContent = content.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1] ?? content;
  const start = fencedContent.indexOf("{");
  const end = fencedContent.lastIndexOf("}");
  if (start < 0 || end < start) return null;

  try {
    const parsed = JSON.parse(fencedContent.slice(start, end + 1)) as { jobTitle?: unknown; summary?: unknown; roleTypes?: unknown };
    const jobTitle = typeof parsed.jobTitle === "string" ? parsed.jobTitle.trim() : "";
    const summary = typeof parsed.summary === "string" ? parsed.summary.trim() : "";
    const roleTypes = Array.isArray(parsed.roleTypes)
      ? [...new Set(parsed.roleTypes.filter((roleType): roleType is JDRoleType => typeof roleType === "string" && (jdRoleTypes as readonly string[]).includes(roleType)))].slice(0, 4)
      : [];

    return jobTitle && summary ? { jobTitle, summary, roleTypes } : null;
  } catch {
    return null;
  }
}

async function handleDeepSeekJDAnalysis(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") {
    return json({ error: "仅支持 POST 请求。" }, 405);
  }

  let jd = "";
  let requestApiKey: unknown;
  try {
    const body = await request.json() as { jd?: unknown; apiKey?: unknown };
    jd = typeof body.jd === "string" ? body.jd.trim() : "";
    requestApiKey = body.apiKey;
  } catch {
    return json({ error: "请求内容无法读取。" }, 400);
  }

  const deepSeekApiKey = resolveDeepSeekApiKey(requestApiKey, env);
  if (!deepSeekApiKey) {
    return json({ error: "尚未配置 DeepSeek API Key。请前往「设置 → AI 设置」填写后重试。" }, 503);
  }

  if (!jd) return json({ error: "请先粘贴 JD 文本。" }, 400);
  if (jd.length > 12_000) return json({ error: "单次输入不能超过 12,000 个字符。" }, 400);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);
  const roleTypeGuide = [
    "product-strategy=产品策略",
    "product-operations=产品运营",
    "growth-commercial=增长 / 商业化",
    "algorithm-model=算法 / 大模型",
    "ai-engineering=AI 工程",
    "backend-architecture=后端 / 架构",
    "data-science=数据科学",
    "research=研究 / 科研",
    "solution=解决方案",
    "sales-success=销售 / 客户成功",
    "recruiting=招聘 / 人力",
    "organization-management=组织 / 管理",
    "autonomous-driving=智能驾驶",
    "design-experience=设计 / 用户体验",
  ].join("；");

  try {
    const deepSeekResponse = await fetch("https://api.deepseek.com/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${deepSeekApiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: "deepseek-chat",
        temperature: 0.1,
        max_tokens: 450,
        messages: [
          {
            role: "system",
            content: `你是 RE:LOOP 的 JD 解析器。只根据用户提供的 JD 判断目标岗位；不要编造职位信息、候选人事实或薪资。请只返回一个合法 JSON 对象，禁止 Markdown 和其他文字，格式为 {"jobTitle":"职位名称","summary":"不超过60字的岗位判断与筛选依据","roleTypes":["可选枚举值"]}。roleTypes 只能从以下映射的左侧枚举值中选择 1 到 4 个，按匹配程度排序：${roleTypeGuide}。若无法确定映射，返回空数组。`,
          },
          { role: "user", content: jd },
        ],
      }),
      signal: controller.signal,
    });

    if (!deepSeekResponse.ok) {
      return json({ error: "DeepSeek 暂时无法处理请求，请稍后重试。" }, deepSeekResponse.status === 429 ? 429 : 502);
    }

    const payload = await deepSeekResponse.json() as DeepSeekResponse;
    const content = payload.choices?.[0]?.message?.content?.trim();
    const result = content ? parseJDAnalysis(content) : null;
    if (!result) return json({ error: "DeepSeek 返回的岗位解析格式无效，请重试。" }, 502);

    return json(result);
  } catch (error) {
    const message = error instanceof DOMException && error.name === "AbortError"
      ? "DeepSeek 响应超时，请缩短 JD 后重试。"
      : "无法连接 DeepSeek，请稍后重试。";
    return json({ error: message }, 502);
  } finally {
    clearTimeout(timeout);
  }
}
