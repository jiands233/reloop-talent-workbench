"""当前招聘岗位路由(设定后实时触发推荐引擎)。"""

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from reloop.api.deps import get_db, owner_user_id
from reloop.db.models import Position
from reloop.modules.profile.llm import llm_service
from reloop.schemas.talent import PositionCreate, PositionOut

router = APIRouter(prefix="/positions", tags=["岗位设定"])


@router.post("", response_model=PositionOut, summary="设定当前招聘岗位(如: HRBP)")
def set_position(
    body: PositionCreate,
    db: Session = Depends(get_db),
    owner: str = Depends(owner_user_id),
):
    # 幂等: 同名且 JD 未变的生效岗位直接复用(不动 jd_embedding, 稳定缓存键,
    # 避免每次重设岗位都触发全量重算)
    existing = (
        db.query(Position)
        .filter(
            Position.owner_user_id == owner,
            Position.is_active == 1,
            Position.position_name == body.position_name,
        )
        .order_by(Position.created_at.desc())
        .first()
    )
    if existing is not None and (existing.jd_text or "") == (body.jd_text or ""):
        return existing

    # 同名旧岗位(或 JD 已变化的)置为失效
    db.query(Position).filter(
        Position.owner_user_id == owner,
        Position.is_active == 1,
        Position.position_name == body.position_name,
    ).update({Position.is_active: 0})
    emb = llm_service.embed(body.jd_text or body.position_name)
    pos = Position(
        owner_user_id=owner,
        position_name=body.position_name,
        jd_text=body.jd_text,
        jd_embedding=emb,
        is_active=1,
    )
    db.add(pos)
    db.commit()
    db.refresh(pos)
    return pos


@router.get("", response_model=list[PositionOut], summary="列出我的生效岗位")
def list_positions(
    db: Session = Depends(get_db),
    owner: str = Depends(owner_user_id),
):
    return (
        db.query(Position)
        .filter(Position.owner_user_id == owner, Position.is_active == 1)
        .order_by(Position.created_at.desc())
        .all()
    )


@router.delete("/{position_id}", summary="删除岗位")
def delete_position(
    position_id: int,
    db: Session = Depends(get_db),
    owner: str = Depends(owner_user_id),
):
    """删除本人设定的岗位(含未生效的历史同名岗位一并清理)。"""
    pos = db.get(Position, position_id)
    if pos is None:
        raise HTTPException(status_code=404, detail="岗位不存在")
    if pos.owner_user_id != owner:
        raise HTTPException(status_code=403, detail="无权删除该岗位")
    # 同名历史(含 is_active=0 的旧版本)一并删除, 避免残留
    db.query(Position).filter(
        Position.owner_user_id == owner,
        Position.position_name == pos.position_name,
    ).delete(synchronize_session=False)
    db.commit()
    return {"ok": True, "deleted_position": pos.position_name}
