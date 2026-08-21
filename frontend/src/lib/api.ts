export type Talent = {
  id: number;
  name: string;
  base_location?: string | null;
  company?: string | null;
  position?: string | null;
  work_years?: number | null;
  education?: string | null;
  skills?: string[] | null;
  value_score?: number | null;
  tendency_score?: number | null;
  last_active_at?: string | null;
  tags?: string[] | null;
};

export type Position = { id: number; position_name: string; jd_text?: string | null; is_active: boolean };
export type Breakdown = Record<"activity" | "match" | "value" | "relationship" | "tendency", number>;
export type Recommendation = {
  rank: number; talent_id: number; name: string; company?: string | null; position?: string | null;
  base_location?: string | null; work_years?: number | null; education?: string | null;
  score: number; score_breakdown?: Partial<Breakdown> | null; contact_reason?: string | null;
  status?: "pending" | "confirmed" | "rejected";
};
export type RecommendResult = {
  run_id: string; position: string; total_pool: number; shortlisted: number; top_n: Recommendation[];
  phase?: "preview" | "final"; computing?: boolean; cached?: boolean;
};
export type Interaction = { interaction_type: string; summary?: string; occurred_at: string };
export type SyncStatus = { status: "idle" | "running" | "done" | "failed"; total?: number; processed?: number; synced?: number; error?: string };
export type CurrentUser = { user_id: string; display_name: string; pool_count: number; ttc_bound: boolean; ttc_bound_name?: string; ttc_space_id?: string };

type Config = { mode: "live" | "mock"; apiBase: string; ownerId: string; locale: "zh-CN" | "en-US" };
type Auth = { token: string; user: { user_id: string; display_name: string } };
const CFG_KEY = "reloop.cfg";
const AUTH_KEY = "reloop.auth";
const defaultConfig: Config = { mode: "live", apiBase: "", ownerId: "ou_ff894386d0ca340dcc2f7bdc53c57a81", locale: "zh-CN" };
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();

export const config = {
  read(): Config { try { return { ...defaultConfig, ...JSON.parse(localStorage.getItem(CFG_KEY) || "{}") }; } catch { return defaultConfig; } },
  write(patch: Partial<Config>): Config { const next = { ...this.read(), ...patch }; localStorage.setItem(CFG_KEY, JSON.stringify(next)); return next; },
  auth(): Auth | null { try { return JSON.parse(localStorage.getItem(AUTH_KEY) || "null"); } catch { return null; } },
  setAuth(auth: Auth) { localStorage.setItem(AUTH_KEY, JSON.stringify(auth)); },
  clearAuth() { localStorage.removeItem(AUTH_KEY); },
};

const seedTalents: Talent[] = [
  { id: 1, name: "张韵", base_location: "上海", company: "字节跳动", position: "商业分析师", work_years: 8, education: "复旦大学", skills: ["商业分析", "增长", "SQL"], value_score: .86, tendency_score: .78, last_active_at: hoursAgo(1), tags: ["高活跃", "消费互联网"] },
  { id: 2, name: "李哲", base_location: "深圳", company: "腾讯", position: "数据产品经理", work_years: 7, education: "中山大学", skills: ["数据策略", "A/B Test"], value_score: .82, tendency_score: .74, last_active_at: hoursAgo(3), tags: ["待联系"] },
  { id: 3, name: "周青", base_location: "杭州", company: "阿里云", position: "解决方案架构师", work_years: 10, education: "浙江大学", skills: ["云计算", "AI 平台"], value_score: .88, tendency_score: .71, last_active_at: hoursAgo(8), tags: ["技术型"] },
  { id: 4, name: "陈默", base_location: "北京", company: "美团", position: "策略运营", work_years: 6, education: "北京大学", skills: ["策略", "用户研究"], value_score: .79, tendency_score: .68, last_active_at: hoursAgo(26), tags: ["近期活跃"] },
];
let mockPositions: Position[] = [{ id: 1, position_name: "商业分析师", jd_text: "负责业务分析、增长策略与经营复盘", is_active: true }, { id: 2, position_name: "HRBP", jd_text: "支持业务组织发展与人才策略", is_active: true }];
let mockFeedback = new Map<number, Recommendation["status"]>();
let mockInteractions = new Map<number, Interaction[]>();

function isMock() { return config.read().mode === "mock"; }
async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const cfg = config.read();
  const auth = config.auth();
  const headers: HeadersInit = { "Content-Type": "application/json", ...(init.headers || {}) };
  if (auth?.token) (headers as Record<string, string>)["X-Auth-Token"] = auth.token;
  else (headers as Record<string, string>)["X-Owner-User-Id"] = cfg.ownerId;
  const base = cfg.apiBase.trim().replace(/\/$/, "");
  const response = await fetch(base + path, { ...init, headers });
  if (!response.ok) throw new Error(`${init.method || "GET"} ${path} → ${response.status}`);
  return response.json() as Promise<T>;
}

const mockRecommendation = (position: string): RecommendResult => ({
  run_id: "mock_" + Date.now(), position, total_pool: 12, shortlisted: seedTalents.length, phase: "final", cached: true,
  top_n: seedTalents.map((talent, index) => ({
    rank: index + 1, talent_id: talent.id, name: talent.name, company: talent.company, position: talent.position,
    base_location: talent.base_location, work_years: talent.work_years, education: talent.education,
    score: [.89, .75, .70, .66][index], status: mockFeedback.get(talent.id) || "pending",
    score_breakdown: { activity: [.94,.80,.75,.70][index], match: [.92,.81,.78,.74][index], value: talent.value_score || .7, relationship: [.71,.64,.70,.59][index], tendency: talent.tendency_score || .65 },
    contact_reason: index === 0 ? "近期高频活跃且与当前岗位高度匹配，建议优先联系。" : "综合匹配稳定，建议结合近期动态推进。",
  })),
});

export const api = {
  async listTalents(keyword = "") { if (isMock()) return seedTalents.filter((item) => [item.name, item.company, item.position, ...(item.skills || [])].join(" ").includes(keyword)); return request<Talent[]>(`/talents${keyword ? `?keyword=${encodeURIComponent(keyword)}` : ""}`); },
  async getTalent(id: number) { if (isMock()) return seedTalents.find((item) => item.id === id) || null; return request<Talent>(`/talents/${id}`); },
  async listPositions() { return isMock() ? mockPositions.filter((item) => item.is_active) : request<Position[]>("/positions"); },
  async setPosition(body: Pick<Position, "position_name" | "jd_text">) { if (isMock()) { const existing = mockPositions.find((item) => item.position_name === body.position_name); if (existing) return Object.assign(existing, body, { is_active: true }); const created = { id: Date.now(), ...body, is_active: true }; mockPositions = [created, ...mockPositions]; return created; } return request<Position>("/positions", { method: "POST", body: JSON.stringify(body) }); },
  async deletePosition(id: number) { if (isMock()) { mockPositions = mockPositions.filter((item) => item.id !== id); return; } await request(`/positions/${id}`, { method: "DELETE" }); },
  async recommend(position: string) { return isMock() ? mockRecommendation(position) : request<RecommendResult>(`/recommend/compute?position_name=${encodeURIComponent(position)}`, { method: "POST" }); },
  async recommendationResult(position: string) { return request<SyncStatus & Partial<RecommendResult>>(`/recommend/result?position_name=${encodeURIComponent(position)}`); },
  async feedback(talentId: number, action: "confirm" | "reject" | "correct") { if (isMock()) { mockFeedback.set(talentId, action === "confirm" ? "confirmed" : action === "reject" ? "rejected" : "pending"); return; } await request("/recommend/feedback", { method: "POST", body: JSON.stringify({ talent_id: talentId, action }) }); },
  async interactions(id: number) { return isMock() ? mockInteractions.get(id) || [] : []; },
  async addInteraction(id: number, body: Omit<Interaction, "occurred_at">) { if (isMock()) { const next = [{ ...body, occurred_at: new Date().toISOString() }, ...(mockInteractions.get(id) || [])]; mockInteractions.set(id, next); return; } await request(`/talents/${id}/interaction`, { method: "POST", body: JSON.stringify({ ...body, count: 1 }) }); },
  async me() { return request<CurrentUser>("/auth/me"); },
  async feishuUrl() { return request<{ url: string }>(`/auth/feishu/url?redirect_uri=${encodeURIComponent(`${location.origin}${location.pathname}#/auth/callback`)}`); },
  async feishuLogin(code: string) { return request<Auth>("/auth/feishu/login", { method: "POST", body: JSON.stringify({ code }) }); },
  async bindTtc(token: string, space_id?: string) { return request<{ ok: boolean; bound_name?: string }>("/auth/ttc/bind", { method: "POST", body: JSON.stringify({ token, space_id: space_id || null }) }); },
  async syncTtc() { return request<SyncStatus>("/sync/ttc", { method: "POST" }); },
  async syncStatus() { return request<SyncStatus>("/sync/ttc/status"); },
  async autoLogin() { return request<{ session_id: string; status: string }>("/auth/ttc/auto-login", { method: "POST", body: "{}" }); },
  async autoLoginStatus(id: string) { return request<{ status: string; qr_b64?: string; bound_name?: string; error?: string }>(`/auth/ttc/auto-login/${encodeURIComponent(id)}/status`); },
};
