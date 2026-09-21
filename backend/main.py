# -*- coding: utf-8 -*-
"""FastAPI 应用主入口"""

from contextlib import asynccontextmanager
from datetime import datetime

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from routers.news import router as news_router
from routers.screen import router as screen_router
from routers.market import router as market_router


@asynccontextmanager
async def lifespan(app: FastAPI):
    print(f"[Backend] 启动于 {datetime.now().isoformat()}")
    yield
    print(f"[Backend] 关闭于 {datetime.now().isoformat()}")


app = FastAPI(
    title="盘前新闻 API",
    description="A股盘前新闻聚合 + AI综合分析 + 盘中板块监测 + 智能选股",
    version="1.1.0",
    lifespan=lifespan,
)

# CORS: 允许 Next.js 开发服务器
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(news_router)
app.include_router(screen_router)
app.include_router(market_router)


@app.get("/api/health")
async def health():
    return {
        "status": "ok",
        "timestamp": datetime.now().isoformat(),
        "version": "1.1.0",
    }


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="127.0.0.1", port=8000, reload=True)
