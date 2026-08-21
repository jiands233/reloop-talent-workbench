"""TTC 私域人才库客户端 (数据源接入)。

人才库网站(需飞书登录):
  https://app.ttcadvisory.com/app/private-talent/talents/all-talents/<space_id>

两种取数方式:
  1. fetch_talents()/fetch_talents_paged(): 带 Bearer Token 调网关接口
     (gateway.ttcadvisory.com, 2026-08-21 实测通过, 见 config.ttc_talent_*)。
  2. ingest_talents(): 直接灌入从页面上导出/复制的 JSON(开发期最实用)。

取出后统一走 normalizer.normalize_batch -> 标准结构化格式。

同步进度(前端"同步中(X/Y人)"):
  start_sync() 落一条 sync_jobs(running) -> 后台线程拉取+逐条入库,
  每处理 10 人提交一次进度 -> 前端轮询 status_of() 看到 total/processed。
"""

import logging
import threading
from concurrent.futures import ThreadPoolExecutor
from typing import Optional

import httpx

from reloop.config import settings
from reloop.db.engine import SessionLocal
from reloop.db.models import SyncJob
from reloop.modules.profile.structuring import structuring_service
from reloop.modules.sync.normalizer import normalize_batch

logger = logging.getLogger(__name__)


class TTCAuthError(RuntimeError):
    """TTC Token 无效/过期(401/403/缺失)。前端提示重新绑定。"""


class TTCFetchError(RuntimeError):
    """TTC 接口拉取失败(网络/非 2xx/返回结构异常)。"""


class TTCClient:
    """TTC 私域人才库数据源客户端。"""

    def __init__(self) -> None:
        self.base_url = settings.ttc_talent_base_url
        self.default_space_id = settings.ttc_talent_space_id
        self.auth_token = settings.ttc_talent_auth_token
        self.api_path = settings.ttc_talent_api_path

    # ---------------- 拉取 (接口方式) ----------------
    def _fetch_raw_pages(
        self,
        space_id: Optional[str] = None,
        auth_token: Optional[str] = None,
        page_size: int = 100,
    ) -> tuple[list[dict], int]:
        """翻页拉取原始列表。返回 (原始条目列表, total)。

        真实接口(2026-08-21 实测):
          GET {base_url}{api_path}/{space_id}/talents?page=&page_size=
          200 -> {"code":0, "message":"success", "data":{"list":[...], "total":N}}
        token 优先级: auth_token 参数(用户绑定) > .env 全局配置。
        401/403 -> TTCAuthError(引导重新绑定); 其他失败 -> TTCFetchError。
        """
        token = (auth_token or "").strip() or (self.auth_token or "").strip()
        if not token:
            raise TTCAuthError("未配置 TTC Token(请先绑定)")
        space_id = space_id or self.default_space_id
        base_path = self.api_path.rstrip("/")
        page = 1
        all_items: list[dict] = []
        total = 0
        while True:
            url = f"{self.base_url}{base_path}/{space_id}/talents"
            try:
                resp = httpx.get(
                    url,
                    params={"page": page, "page_size": page_size},
                    headers={
                        "Accept": "application/json",
                        "Authorization": f"Bearer {token}",
                    },
                    timeout=30,
                )
            except httpx.HTTPError as e:
                raise TTCFetchError(f"请求失败: {e}") from e
            if resp.status_code in (401, 403):
                raise TTCAuthError(
                    f"TTC 登录态已过期(HTTP {resp.status_code}), 请重新绑定 Token")
            if resp.status_code != 200:
                raise TTCFetchError(
                    f"TTC 接口 HTTP {resp.status_code} (url={url}), 请检查接口配置")
            payload = resp.json() or {}
            if payload.get("code") not in (0, None):
                logger.warning("[ttc] api code=%s msg=%s",
                               payload.get("code"), payload.get("message"))
            data = payload.get("data") or {}
            items = data.get("list") or []
            try:
                total = int(data.get("total") or 0)
            except (TypeError, ValueError):
                total = 0
            all_items.extend(items)
            logger.info("[ttc] page=%s got=%s total=%s", page, len(items), total)
            if not items or len(items) < page_size:
                break
            if total and len(all_items) >= total:
                break
            page += 1
        return all_items, total

    def fetch_talents_paged(
        self,
        space_id: Optional[str] = None,
        auth_token: Optional[str] = None,
        page_size: int = 100,
    ) -> tuple[list[dict], int]:
        """拉取全部人才 -> (标准结构化列表, total)。"""
        raw_items, total = self._fetch_raw_pages(space_id, auth_token, page_size)
        return normalize_batch(raw_items), total

    def fetch_talents(
        self,
        space_id: Optional[str] = None,
        auth_token: Optional[str] = None,
    ) -> list[dict]:
        """拉取全部人才 -> 标准结构化格式列表(兼容旧签名)。"""
        items, _ = self.fetch_talents_paged(space_id, auth_token)
        return items

    # ---------------- 导入 (页面导出 JSON) ----------------
    def ingest_talents(self, raw_payload) -> list[dict]:
        """把页面导出/复制的原始 JSON 转成标准结构化格式。"""
        return normalize_batch(raw_payload)


# 后台同步线程池(独立 DB 会话; 进度/状态落 sync_jobs 供前端轮询)
_SYNC_EXECUTOR = ThreadPoolExecutor(max_workers=2, thread_name_prefix="reloop-sync")
_SYNC_LOCK = threading.Lock()
_SYNC_RUNNING: set[str] = set()  # 防止同用户并发重复任务


class TalentSyncService:
    """同步编排: 取数(TTCClient) -> 入库(talent_profiles, 按用户隔离)。"""

    def __init__(self, client: Optional[TTCClient] = None) -> None:
        self.client = client or TTCClient()

    # ---------------- 同步执行(测试/离线管线用) ----------------
    def sync_for_user(
        self,
        owner_user_id: str,
        raw_payload=None,
        space_id: Optional[str] = None,
        auth_token: Optional[str] = None,
        db=None,
    ) -> int:
        """为指定用户同步人才库数据(隔离写入)。

        raw_payload 传入时走 ingest(页面导出 JSON); 否则尝试接口拉取。
        auth_token/space_id 未传时用 .env 全局配置。
        返回新增/更新的人才数。
        """
        if raw_payload is not None:
            talents = self.client.ingest_talents(raw_payload)
        else:
            talents = self.client.fetch_talents(space_id, auth_token=auth_token)
        if not talents:
            logger.info("[sync] no talents for owner=%s", owner_user_id)
            return 0

        own_session = db is None
        db = db or SessionLocal()
        try:
            count = 0
            for t in talents:
                row = structuring_service.enrich_and_save(
                    db, owner_user_id, t, source_id=t.get("source_id") or None, commit=False
                )
                if row:
                    count += 1
            if own_session:
                db.commit()
            else:
                db.flush()  # 外部会话: 提交由 get_db 负责
            logger.info("[sync] owner=%s synced %d talents", owner_user_id, count)
            return count
        except Exception:  # noqa: BLE001
            if own_session:
                db.rollback()
            raise
        finally:
            if own_session:
                db.close()

    # ---------------- 异步任务(带进度, 前端"同步中(X/Y人)") ----------------
    def start_sync(
        self,
        db,
        owner_user_id: str,
        space_id: Optional[str] = None,
        auth_token: Optional[str] = None,
    ) -> dict:
        """创建(或复用)当前用户的 running 同步任务并后台执行。

        返回 job 状态 dict {status,total,processed,synced,error}。
        已有 running 任务时直接返回其状态, 不重复提交。
        """
        running = (
            db.query(SyncJob)
            .filter(
                SyncJob.owner_user_id == owner_user_id,
                SyncJob.status == "running",
            )
            .order_by(SyncJob.id.desc())
            .first()
        )
        if running is not None:
            return self._job_dict(running)

        job = SyncJob(
            owner_user_id=owner_user_id,
            status="running",
            total=0,
            processed=0,
            synced=0,
        )
        db.add(job)
        db.commit()
        db.refresh(job)

        with _SYNC_LOCK:
            already = owner_user_id in _SYNC_RUNNING
            if not already:
                _SYNC_RUNNING.add(owner_user_id)
        if not already:
            _SYNC_EXECUTOR.submit(
                self._run_job, job.id, owner_user_id, space_id, auth_token)
        else:
            # 极小概率并发: 进程内已有人在跑(DB 里还没查到), 标记失败防重复
            job.status = "failed"
            job.error = "deduplicated: same owner already syncing"
            db.commit()
        return self._job_dict(job)

    def status_of(self, db, owner_user_id: str) -> dict:
        """当前用户最近一次同步任务状态(前端轮询入口)。"""
        job = (
            db.query(SyncJob)
            .filter(SyncJob.owner_user_id == owner_user_id)
            .order_by(SyncJob.id.desc())
            .first()
        )
        if job is None:
            return {"status": "idle", "total": 0, "processed": 0, "synced": 0}
        return self._job_dict(job)

    @staticmethod
    def _job_dict(job: SyncJob) -> dict:
        return {
            "status": job.status,
            "total": job.total,
            "processed": job.processed,
            "synced": job.synced,
            "error": job.error,
        }

    def _run_job(
        self,
        job_id: int,
        owner_user_id: str,
        space_id: Optional[str],
        auth_token: Optional[str],
    ) -> None:
        """后台线程: 拉取(更新 total) -> 逐条入库(更新 processed) -> done。"""
        db = SessionLocal()
        try:
            job = db.get(SyncJob, job_id)
            if job is None:
                return
            # 阶段1: 拉取全部人才
            items, total = self.client.fetch_talents_paged(space_id, auth_token)
            job.total = total
            db.commit()
            # 阶段2: 逐条结构化入库(每 10 条提交一次, 进度实时可见)
            saved = 0
            n = len(items)
            for i, t in enumerate(items, 1):
                row = structuring_service.enrich_and_save(
                    db, owner_user_id, t,
                    source_id=t.get("source_id") or None, commit=False,
                )
                if row:
                    saved += 1
                job.processed = i
                if i % 10 == 0 or i == n:
                    db.commit()
            job.synced = saved
            job.status = "done"
            db.commit()
            logger.info("[sync] job=%s owner=%s done total=%s synced=%s",
                        job_id, owner_user_id, total, saved)
        except TTCAuthError as e:
            db.rollback()
            job = db.get(SyncJob, job_id)
            if job is not None:
                job.status = "failed"
                job.error = f"TTC 登录态无效或已过期, 请重新绑定 Token: {e}"
                db.commit()
            logger.warning("[sync] job=%s auth failed: %s", job_id, e)
        except Exception as e:  # noqa: BLE001
            logger.exception("[sync] job failed job=%s owner=%s", job_id, owner_user_id)
            db.rollback()
            job = db.get(SyncJob, job_id)
            if job is not None and job.status == "running":
                job.status = "failed"
                job.error = str(e)[:2000]
                db.commit()
        finally:
            with _SYNC_LOCK:
                _SYNC_RUNNING.discard(owner_user_id)
            db.close()


talent_sync_service = TalentSyncService()
