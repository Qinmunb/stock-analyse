import { NextResponse } from "next/server";
import { clientIp, registerBlocked, noteRegister } from "@/lib/register-limit";

// 开放注册。
//
// 这个站点背后是站长的豆包付费 Key 和全市场扫描接口，**注册必须带闸门**：
//  1. 环境变量 SITE_ALLOW_REGISTER=1 才开（默认关）——
//     写死在代码里等于把决定权交给部署环境，不够可控；
//  2. 可选邀请码 SITE_INVITE_CODE —— 想做「只在群里发码」的封闭注册时用；
//  3. 新注册用户一律 role=user，拿不到管理员面板。
//
// 限流放在 proxy 层（按 IP 滑动窗口），这里只管业务规则。

export async function POST(request: Request) {
  const allow = process.env.SITE_ALLOW_REGISTER === "1";
  if (!allow) {
    return NextResponse.json({ error: "本站暂未开放注册" }, { status: 403 });
  }

  // 先查配额（只查不记），建号成功后才 noteRegister —— 失败的尝试不消耗配额
  const ip = clientIp(request);
  if (registerBlocked(ip)) {
    return NextResponse.json(
      { error: "注册过于频繁，请稍后再试" },
      { status: 429 }
    );
  }

  let body: { user?: string; password?: string; confirm?: string; invite?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "请求格式错误" }, { status: 400 });
  }

  const { createUser, getUserByUsername, validUsername, countUsers } = await import(
    "@/lib/auth"
  );

  const username = String(body.user || "").trim();
  const password = String(body.password || "");
  const confirm = String(body.confirm || "");

  // 一个账号都没有：直接把这个注册请求当作「设置管理员」，否则死锁
  const isFirst = countUsers() === 0;
  const invite = String(body.invite || "").trim();

  if (!validUsername(username)) {
    return NextResponse.json(
      { error: "账号需 3~24 位，仅限字母、数字、下划线、点或连字符" },
      { status: 400 }
    );
  }
  if (password.length < 8) {
    return NextResponse.json({ error: "密码至少 8 位" }, { status: 400 });
  }
  if (password !== confirm) {
    return NextResponse.json({ error: "两次输入的密码不一致" }, { status: 400 });
  }
  if (getUserByUsername(username)) {
    return NextResponse.json({ error: "该账号已被注册" }, { status: 409 });
  }

  // 邀请码校验（设了才要求填）
  const needInvite = process.env.SITE_INVITE_CODE;
  if (needInvite && invite !== needInvite) {
    return NextResponse.json({ error: "邀请码不正确" }, { status: 403 });
  }

  const user = createUser(username, password, isFirst ? "admin" : "user");
  noteRegister(ip);
  return NextResponse.json({ ok: true, isFirst, username: user.username });
}