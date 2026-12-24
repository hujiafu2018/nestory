const rawApiOrigin = (import.meta.env.VITE_API_BASE_URL ?? "").trim();
const pagesBuild = import.meta.env.MODE === "pages";
// The public Pages site intentionally uses only browser-local demo data.
export const demoMode = pagesBuild;

function resolveApiOrigin(): { origin: string; error: string } {
  if (!rawApiOrigin) {
    return {
      origin: "",
      error: "",
    };
  }

  try {
    const url = new URL(rawApiOrigin);
    const validProtocol =
      url.protocol === "https:" || (!pagesBuild && url.protocol === "http:");
    if (
      !validProtocol ||
      url.pathname !== "/" ||
      url.search ||
      url.hash ||
      url.username ||
      url.password
    ) {
      throw new Error("Invalid API origin");
    }
    return { origin: url.origin, error: "" };
  } catch {
    return {
      origin: "",
      error: "API 地址配置有误，请检查服务地址；线上必须使用 HTTPS。",
    };
  }
}

const apiConfig = demoMode ? { origin: "", error: "" } : resolveApiOrigin();
export const deploymentError = apiConfig.error;
export const assetUrl = (path: string) => import.meta.env.BASE_URL + path;

export function apiUrl(path: string) {
  if (demoMode) throw new Error("演示模式不连接真实 API");
  if (deploymentError) throw new Error(deploymentError);
  return apiConfig.origin + "/api/v1/" + path;
}
