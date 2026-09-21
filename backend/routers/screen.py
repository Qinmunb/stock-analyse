# -*- coding: utf-8 -*-
"""AI 选股 API 路由"""

import asyncio
from fastapi import APIRouter, HTTPException

from models.schemas import ScreenRequest, ScreenResponse

router = APIRouter(prefix="/api", tags=["screen"])


@router.post("/screen", response_model=ScreenResponse)
async def screen_stocks(request: ScreenRequest):
    """NL 选股：自然语言 → 豆包解析 → AkShare 筛选"""
    from services.screen_service import screen_stocks as do_screen

    try:
        result = await asyncio.to_thread(do_screen, request.query)
        return result
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"选股失败: {e}")
