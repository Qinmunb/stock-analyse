# -*- coding: utf-8 -*-
"""FastAPI 应用主入口"""

from contextlib import asynccontextmanager
from datetime import datetime

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from routers.news import router as news_router, start_prewarm
from routers.market import router as market_router
from routers.watchlist import router as watchlist_router


@asynccontextmanager
async def lifespan(app: FastAPI):
    print(f"[Backend] 启动于 {datetime.now().isoformat()}")
    # 后台预热新闻缓存：让「第一次点击获取新闻」也能命中缓存而不是干等
    start_prewarm()
    yield
    print(f"[Backend] 关闭于 {datetime.now().isoformat()}")


app = FastAPI(
    title="盘前新闻 API",
    description="A股盘前新闻聚合 + AI综合分析 + 盘中板块监测 + 盘后自选筛选",
    version="1.2.0",
    lifespan=lifespan,
)

# CORS: 允许 Next.js 开发服务器，以及线上域名。
# 线上前端走的是同源 /api/* 代理，其实用不到 CORS；但把域名列进来是为了
# 以后想用别的客户端（比如手机 App、Postman）直连 8000 时不会被浏览器拦。
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "https://stock.qmapi.xyz",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(news_router)
app.include_router(market_router)
app.include_router(watchlist_router)


@app.get("/api/health")
async def health():
    return {
        "status": "ok",
        "timestamp": datetime.now().isoformat(),
        "version": "1.2.0",
    }


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="127.0.0.1", port=8000, reload=True)
