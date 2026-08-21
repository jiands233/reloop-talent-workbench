import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, Navigate, Route, Routes, useLocation, useNavigate, useParams } from "react-router-dom";
import { ArrowUpRight, Bell, BriefcaseBusiness, ChevronDown, ChevronRight, CircleHelp, Database, Filter, LayoutDashboard, Moon, PanelLeftClose, PanelLeftOpen, Plus, Search, Settings, Sun, UsersRound, X, Zap } from "lucide-react";
import { api, config, type CurrentUser, type Position, type Recommendation, type SyncStatus, type Talent } from "./lib/api";
import { DirectGlassSegment } from "./components/DirectGlassSegment";

const nav = [
  { to: "/", label: "总览", icon: LayoutDashboard },
  { to: "/talents", label: "人才库", icon: UsersRound },
  { to: "/positions", label: "在招岗位", icon: BriefcaseBusiness },
  { to: "/settings", label: "数据连接", icon: Database },
];
const number = (value?: number | null) => value == null ? "—" : value.toFixed(2);

function App() { return <Routes><Route path="/auth/callback" element={<AuthCallback />} /><Route path="*" element={<Workbench />} /></Routes>; }

function AuthCallback() {
  const navigate = useNavigate();
  const location = useLocation();
  const [message, setMessage] = useState("正在完成飞书登录…");
  useEffect(() => { const code = new URLSearchParams(location.search).get("code"); if (!code) { setMessage("缺少飞书授权码，请返回重新登录。"); return; } api.feishuLogin(code).then((auth) => { config.setAuth(auth); navigate("/settings", { replace: true }); }).catch(() => setMessage("登录未完成，请返回设置页重新发起扫码。")); }, [location.search, navigate]);
  return <div className="callback"><strong>RE:LOOP</strong><p>{message}</p></div>;
}

function Workbench() {
  const location = useLocation();
  const navigate = useNavigate();
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("reloop.sidebar.collapsed") === "true");
  const [dark, setDark] = useState(() => localStorage.getItem("reloop.theme") === "dark");
  const section = nav.find((item) => location.pathname === item.to || (item.to === "/talents" && location.pathname.startsWith("/talent/")))?.label || "总览";
  useEffect(() => { document.documentElement.dataset.theme = dark ? "dark" : "light"; localStorage.setItem("reloop.theme", dark ? "dark" : "light"); }, [dark]);
  useEffect(() => { localStorage.setItem("reloop.sidebar.collapsed", String(collapsed)); }, [collapsed]);
  useEffect(() => { const listener = (event: KeyboardEvent) => { if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") { event.preventDefault(); navigate("/talents"); } }; addEventListener("keydown", listener); return () => removeEventListener("keydown", listener); }, [navigate]);
  return <div className={`app-shell ${collapsed ? "sidebar-collapsed" : ""}`}>
    <aside className="sidebar">
      <div className="sidebar-head"><Link className="brand" to="/"><span className="brand-mark">R</span><strong>RE:LOOP</strong></Link><IconButton label={collapsed ? "展开侧栏" : "收起侧栏"} onClick={() => setCollapsed(!collapsed)}>{collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}</IconButton></div>
      <button className="workspace-switch"><span className="workspace-logo">R</span><span><strong>RE:LOOP Talent Team</strong><small>企业工作区</small></span><ChevronDown size={15} /></button>
      <nav className="main-nav"><span className="nav-label">工作台</span>{nav.map(({ to, label, icon: Icon }) => <Link key={to} className={`nav-item ${section === label ? "active" : ""}`} to={to}><Icon size={17} /><span>{label}</span></Link>)}</nav>
      <div className="sidebar-spacer" />
      <Link className="data-health" to="/settings"><span className="status-orb"><i /></span><span><strong>数据连接</strong><small>{config.read().mode === "mock" ? "样本数据模式" : "同源 API · 实时同步"}</small></span><ChevronRight size={14} /></Link>
      <div className="sidebar-bottom"><button><CircleHelp size={17} />帮助中心</button><Link to="/settings"><Settings size={17} />设置</Link><div className="profile-mini"><span className="avatar">R</span><span><strong>{config.auth()?.user.display_name || "访客"}</strong><small>{config.auth() ? "已登录" : "未登录"}</small></span></div></div>
    </aside>
    <main className="main-stage"><header className="topbar"><div className="topbar-left"><span className="section-crumb">RE:LOOP</span><ChevronRight size={14} /><strong>{section}</strong></div><div className="topbar-actions"><button className="global-search" onClick={() => navigate("/talents")}><Search size={15} /><span>搜索人才、公司或职位…</span><kbd>⌘ K</kbd></button><IconButton label="切换显示模式" onClick={() => setDark(!dark)}>{dark ? <Sun size={18} /> : <Moon size={18} />}</IconButton><IconButton label="通知"><Bell size={18} /></IconButton><button className="top-add-button" onClick={() => navigate("/positions")}><Plus size={16} />添加岗位</button></div></header>
      <section className="page-content"><Routes><Route path="/" element={<Dashboard />} /><Route path="/talents" element={<TalentList />} /><Route path="/talent/:id" element={<TalentDetail />} /><Route path="/positions" element={<Positions />} /><Route path="/settings" element={<SettingsPage />} /><Route path="*" element={<Navigate to="/" replace />} /></Routes></section>
    </main>
  </div>;
}

function IconButton({ label, onClick, children }: { label: string; onClick?: () => void; children: ReactNode }) { return <button className="icon-button" type="button" aria-label={label} onClick={onClick}>{children}</button>; }
function PageHeading({ title, children }: { title: string; children?: ReactNode }) { return <div className="page-heading"><div><h1>{title}</h1><p>优先处理真实数据支持的招聘决策。</p></div><div className="page-heading-actions">{children}</div></div>; }
function apiError(error: unknown) { return error instanceof Error ? error.message : "请求未完成，请稍后重试。"; }

type DashboardMode = "activity" | "match";
type DashboardRow = { talent: Talent; score?: number | null; signal: string; activeAt?: string | null };

function relativeActivity(value?: string | null) {
  if (!value) return "近期";
  const minutes = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 60000));
  if (minutes < 60) return `${Math.max(minutes, 1)} 分钟前`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} 小时前`;
  if (minutes < 10080) return `${Math.floor(minutes / 1440)} 天前`;
  return "较早前";
}

function Dashboard() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<DashboardMode>("activity");
  const [positions, setPositions] = useState<Position[]>([]);
  const [selectedPosition, setSelectedPosition] = useState("");
  const [talents, setTalents] = useState<Talent[]>([]);
  const [matches, setMatches] = useState<Recommendation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => { void (async () => { try { const [nextTalents, nextPositions] = await Promise.all([api.listTalents(), api.listPositions()]); setTalents(nextTalents); setPositions(nextPositions); setSelectedPosition((current) => current || nextPositions[0]?.position_name || ""); } catch (reason) { setError(apiError(reason)); } finally { setLoading(false); } })(); }, []);
  useEffect(() => { if (mode !== "match" || !selectedPosition) return; let active = true; const loadMatches = async () => { setLoading(true); setError(""); try { const first = await api.recommend(selectedPosition); if (!active) return; setMatches(first.top_n || []); if (first.computing || first.phase === "preview") { const poll = async () => { const next = await api.recommendationResult(selectedPosition); if (!active) return; if (next.status === "done" && next.top_n) setMatches(next.top_n); else if (next.status === "running") setTimeout(() => void poll(), 2500); }; setTimeout(() => void poll(), 2500); } } catch (reason) { if (active) setError(apiError(reason)); } finally { if (active) setLoading(false); } }; void loadMatches(); return () => { active = false; }; }, [mode, selectedPosition]);

  const rows = useMemo<DashboardRow[]>(() => {
    if (mode === "match") {
      const byId = new Map(talents.map((talent) => [talent.id, talent]));
      return matches.map((match) => ({ talent: byId.get(match.talent_id) || { id: match.talent_id, name: match.name, company: match.company, position: match.position, base_location: match.base_location, work_years: match.work_years, education: match.education }, score: match.score, signal: match.contact_reason || "综合岗位匹配与近期行为信号，建议进一步查看。", activeAt: byId.get(match.talent_id)?.last_active_at }));
    }
    return [...talents].sort((a, b) => (b.last_active_at || "").localeCompare(a.last_active_at || "")).map((talent) => ({ talent, score: talent.value_score, signal: talent.last_active_at ? `最近 ${relativeActivity(talent.last_active_at)} 有活跃信号` : "已进入人才库，建议查看完整资料。", activeAt: talent.last_active_at }));
  }, [matches, mode, talents]);

  const sectionTitle = mode === "match" ? `${selectedPosition || "岗位"}匹配人才` : "最近活跃人才";
  return <div className="dashboard-single-screen">
    <div className="dashboard-overview-zone"><div className="dashboard-compact-heading"><PageHeading title="近 7 天活跃人才"><DirectGlassSegment className="dashboard-template-segment" value={mode} options={[{ value: "activity", label: "活跃优先" }, { value: "match", label: "岗位匹配" }]} onChange={(value) => setMode(value as DashboardMode)} ariaLabel="选择人才展示方式" />{mode === "match" && <label className="dashboard-position-select">岗位<select value={selectedPosition} onChange={(event) => setSelectedPosition(event.target.value)}>{positions.map((position) => <option key={position.id} value={position.position_name}>{position.position_name}</option>)}</select></label>}</PageHeading></div>
      <button className="today-active-highlight" onClick={() => navigate("/talents")}><span className="today-active-icon"><Zap size={17} /></span><span className="today-active-copy"><small>{mode === "match" ? "当前岗位匹配" : "近 7 天活跃人才"}</small><strong>{rows.length}</strong></span><span className="today-active-action">在人才库中继续处理 <ArrowUpRight size={14} /></span></button>
    </div>
    {error && <Notice tone="error">{error}</Notice>}
    <section className="recommend-section active-focus-section active-talent-stage"><div className="section-header"><div><h2>{sectionTitle}</h2></div><div className="section-actions"><span className="live-pill"><i />{config.read().mode === "mock" ? "样本数据" : "实时数据"}</span><button className="text-button" onClick={() => navigate("/talents")}>查看全部 <ArrowUpRight size={14} /></button></div></div>
      <div className="active-talent-columns" aria-hidden="true"><span>人才</span><span className="active-column-person">人才</span><span>工作经历</span><span>毕业院校</span><span>最新动态</span><span className="active-column-score">{mode === "match" ? "匹配度" : "活跃度"}</span><span>最近活跃</span><span /></div>
      {loading ? <Loading /> : rows.length === 0 ? <Empty text={mode === "match" ? "该岗位暂未返回匹配人才。" : "近 7 天暂无活跃人才。"} /> : <div className="active-talent-viewport" role="region" aria-label={`${sectionTitle}，可上下滚动查看更多`} tabIndex={0}><div className="active-talent-track">{rows.map((row, index) => <button className="active-talent-row" key={row.talent.id} onClick={() => navigate(`/talent/${row.talent.id}`)}><span className="active-talent-rank">{String(index + 1).padStart(2, "0")}</span><span className="active-talent-person"><span className="avatar avatar-lg">{row.talent.name.slice(0, 1)}</span><span><span><strong>{row.talent.name}</strong><em>{row.talent.base_location || ""}</em></span><small>{row.talent.company || "—"} · {row.talent.position || "—"}</small></span></span><span className="active-talent-experience"><small>工作经历</small><strong>{row.talent.work_years ? `${row.talent.work_years} 年 · ${row.talent.company || ""}` : "待补充"}</strong></span><span className="active-talent-school"><small>毕业院校</small><strong>{row.talent.education || "待补充"}</strong></span><span className="active-talent-signal"><small>最新动态</small><strong>{row.signal}</strong></span><span className="active-talent-score"><strong>{row.score == null ? "—" : Math.round(row.score * 100)}</strong><small>{mode === "match" ? "匹配分" : "价值分"}</small></span><span className="active-talent-time"><i /><strong>{relativeActivity(row.activeAt)}活跃</strong><small>近 7 天内</small></span><ChevronRight className="active-talent-open" size={16} /></button>)}</div></div>}
    </section>
  </div>;
}

function TalentList() { const [keyword, setKeyword] = useState(""); const [talents, setTalents] = useState<Talent[]>([]); const [error, setError] = useState(""); const load = async (next = keyword) => { try { setError(""); setTalents(await api.listTalents(next)); } catch (reason) { setError(apiError(reason)); } }; useEffect(() => { void load(""); }, []); return <div><PageHeading title="人才库"><button className="secondary-button"><Filter size={15} />筛选</button></PageHeading>{error && <Notice tone="error">{error}</Notice>}<form className="talent-toolbar" onSubmit={(event) => { event.preventDefault(); void load(); }}><Search size={17} /><input value={keyword} onChange={(event) => setKeyword(event.target.value)} placeholder="搜索人才、公司或职位…" /><button className="primary-button">搜索</button></form><div className="talent-table"><div className="talent-columns"><span>人才</span><span>当前公司 / 职位</span><span>核心技能</span><span>价值分</span></div>{talents.map((talent) => <Link className="talent-row" key={talent.id} to={`/talent/${talent.id}`}><span className="person"><span className="avatar">{talent.name.slice(0,1)}</span><span><strong>{talent.name}</strong><small>{talent.base_location || "—"} · {talent.work_years || "—"} 年</small></span></span><span>{talent.company || "—"}<small>{talent.position || ""}</small></span><span className="tags">{(talent.skills || []).slice(0,3).map((skill) => <i key={skill}>{skill}</i>)}</span><strong>{number(talent.value_score)}</strong></Link>)}</div></div>; }

function TalentDetail() { const { id } = useParams(); const navigate = useNavigate(); const [talent, setTalent] = useState<Talent | null>(null); const [interactions, setInteractions] = useState<Awaited<ReturnType<typeof api.interactions>>>([]); const [summary, setSummary] = useState(""); const [kind, setKind] = useState("call"); const [error, setError] = useState(""); const load = async () => { if (!id) return; try { const person = await api.getTalent(Number(id)); setTalent(person); setInteractions(await api.interactions(Number(id))); } catch (reason) { setError(apiError(reason)); } }; useEffect(() => { void load(); }, [id]); if (!talent) return <Loading />; return <div><button className="back-button" onClick={() => navigate("/talents")}>← 返回人才库</button><PageHeading title={talent.name}><button className="secondary-button">更多操作</button></PageHeading>{error && <Notice tone="error">{error}</Notice>}<div className="detail-grid"><section className="profile-card"><div className="profile-heading"><span className="avatar avatar-xl">{talent.name.slice(0,1)}</span><div><h2>{talent.name}</h2><p>{talent.company || "—"} · {talent.position || "—"}</p></div></div><KeyValue label="所在地" value={talent.base_location} /><KeyValue label="工作年限" value={talent.work_years ? `${talent.work_years} 年` : "—"} /><KeyValue label="学历" value={talent.education} /><KeyValue label="核心技能" value={(talent.skills || []).join("、")} /></section><section className="profile-card"><h3>互动记录</h3>{interactions.length ? interactions.map((item, index) => <div className="interaction" key={index}><i>{item.interaction_type}</i><span>{item.summary || "—"}</span><small>{new Date(item.occurred_at).toLocaleDateString()}</small></div>) : <Empty text="暂无互动记录" />}<form className="interaction-form" onSubmit={async (event) => { event.preventDefault(); if (!summary.trim()) return; await api.addInteraction(talent.id, { interaction_type: kind, summary }); setSummary(""); void load(); }}><select value={kind} onChange={(event) => setKind(event.target.value)}><option value="call">电话</option><option value="message">消息</option><option value="interview">面试</option><option value="note">备注</option></select><input value={summary} onChange={(event) => setSummary(event.target.value)} placeholder="记录一次互动" /><button className="primary-button">保存记录</button></form></section></div></div>; }
function KeyValue({ label, value }: { label: string; value?: string | null }) { return <div className="key-value"><span>{label}</span><strong>{value || "—"}</strong></div>; }

function Positions() { const [positions, setPositions] = useState<Position[]>([]); const [name, setName] = useState(""); const [jd, setJd] = useState(""); const [message, setMessage] = useState(""); const load = async () => setPositions(await api.listPositions()); useEffect(() => { void load(); }, []); return <div><PageHeading title="在招岗位"><span className="page-caption">岗位与 JD 直接驱动推荐计算</span></PageHeading><div className="positions-layout"><section className="positions-panel"><h3>已生效岗位</h3>{positions.length ? positions.map((position) => <article className="position-card" key={position.id}><div><strong>{position.position_name}</strong><p>{position.jd_text || "暂未填写 JD"}</p></div><button className="icon-button danger" aria-label="删除岗位" onClick={async () => { if (confirm(`删除「${position.position_name}」？`)) { await api.deletePosition(position.id); void load(); } }}><X size={15} /></button></article>) : <Empty text="还没有在招岗位" />}</section><form className="position-form" onSubmit={async (event) => { event.preventDefault(); if (!name.trim()) return; await api.setPosition({ position_name: name.trim(), jd_text: jd.trim() }); setName(""); setJd(""); setMessage("岗位已保存，可回到总览触发推荐。"); void load(); }}><h3>新增或更新岗位</h3><label>岗位名称<input value={name} onChange={(event) => setName(event.target.value)} placeholder="例如：商业分析师" required /></label><label>职位描述（JD）<textarea value={jd} onChange={(event) => setJd(event.target.value)} placeholder="填写职责、目标、关键能力与偏好" /></label><button className="primary-button"><Plus size={16} />保存岗位</button>{message && <Notice tone="success">{message}</Notice>}</form></div></div>; }

function SettingsPage() { const [cfg, setCfg] = useState(config.read()); const [user, setUser] = useState<CurrentUser | null>(null); const [token, setToken] = useState(""); const [sync, setSync] = useState<SyncStatus | null>(null); const [auto, setAuto] = useState<{ status: string; qr_b64?: string; error?: string } | null>(null); const [message, setMessage] = useState(""); const refreshMe = async () => { if (!config.auth()) { setUser(null); return; } try { setUser(await api.me()); } catch { config.clearAuth(); setUser(null); } }; useEffect(() => { void refreshMe(); }, []);
  const save = () => { const next = config.write(cfg); setCfg(next); setMessage("设置已保存。"); };
  const startSync = async () => { const first = await api.syncTtc(); setSync(first); if (first.status === "running") { const timer = setInterval(async () => { const next = await api.syncStatus(); setSync(next); if (next.status !== "running") clearInterval(timer); }, 1500); } };
  const startAuto = async () => { const start = await api.autoLogin(); let active = true; const poll = async () => { const next = await api.autoLoginStatus(start.session_id); if (!active) return; setAuto(next); if (["pending", "running"].includes(next.status)) setTimeout(() => void poll(), 1500); else { active = false; void refreshMe(); } }; void poll(); };
  return <div><PageHeading title="数据连接"><span className="page-caption">你的数据、认证与同步状态</span></PageHeading><div className="settings-layout"><section className="settings-card"><h3>数据来源</h3><DirectGlassSegment value={cfg.mode} options={[{ value: "live", label: "真实 API" }, { value: "mock", label: "样本数据" }]} onChange={(mode) => setCfg({ ...cfg, mode })} ariaLabel="数据模式" /><label>后端地址（可选）<input value={cfg.apiBase} onChange={(event) => setCfg({ ...cfg, apiBase: event.target.value })} placeholder="留空 = 同源后端" /></label><label>数据隔离键<input value={cfg.ownerId} onChange={(event) => setCfg({ ...cfg, ownerId: event.target.value })} /></label><button className="primary-button" onClick={save}>保存设置</button>{message && <Notice tone="success">{message}</Notice>}</section><section className="settings-card"><h3>飞书与私域人才库</h3>{user ? <><p>已登录为 <strong>{user.display_name}</strong> · 人才池 {user.pool_count} 人</p><p>{user.ttc_bound ? `已绑定：${user.ttc_bound_name || "TTC 人才库"}` : "尚未绑定 TTC 人才库"}</p><button className="secondary-button" onClick={() => { config.clearAuth(); setUser(null); }}>退出登录</button></> : <button className="primary-button" onClick={async () => { const result = await api.feishuUrl(); location.assign(result.url); }}>飞书扫码登录</button>}<div className="divider" /><label>TTC Authorization Token<textarea value={token} onChange={(event) => setToken(event.target.value)} placeholder="仅用于绑定你的私域人才库" /></label><div className="button-row"><button className="secondary-button" onClick={async () => { await api.bindTtc(token); setToken(""); void refreshMe(); }}>绑定 Token</button><button className="secondary-button" onClick={() => void startAuto()}>一键扫码绑定</button><button className="primary-button" onClick={() => void startSync()}>同步人才库</button></div>{auto?.qr_b64 && <img className="qr-code" src={`data:image/png;base64,${auto.qr_b64}`} alt="TTC 扫码登录二维码" />}{auto && <Notice tone={auto.error ? "error" : "info"}>扫码状态：{auto.error || auto.status}</Notice>}{sync && <Notice tone={sync.status === "failed" ? "error" : "info"}>同步状态：{sync.status}{sync.total ? ` · ${sync.processed || 0}/${sync.total}` : ""}{sync.synced ? ` · 已同步 ${sync.synced} 人` : ""}{sync.error ? ` · ${sync.error}` : ""}</Notice>}</section></div></div>; }

function Notice({ children, tone }: { children: ReactNode; tone: "error" | "success" | "info" }) { return <p className={`notice ${tone}`}>{children}</p>; }
function Empty({ text }: { text: string }) { return <div className="empty-state">{text}</div>; }
function Loading() { return <div className="loading">正在加载…</div>; }

export default App;
