import { redirect } from "next/navigation";

// 兜底路由：地址栏被带入多余文字（例如 "localhost:3000/。"）时，
// 不再落到 404，而是回到首页。
export default function CatchAllPage() {
  redirect("/");
}
