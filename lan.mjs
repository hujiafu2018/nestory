import { networkInterfaces } from "node:os";
import { isIPv4 } from "node:net";

const privateIPv4 = (ip) =>
  isIPv4(ip) && /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/.test(ip);
const number = (ip) =>
  ip.split(".").reduce((n, part) => (n << 8) | Number(part), 0);

export function lanConfig(port, env, interfaces = networkInterfaces()) {
  if (env.NODE_ENV === "production" || env.NESTORY_ORIGIN)
    throw Error("LAN 模式不能与 production 或 NESTORY_ORIGIN 混用");
  const candidates = Object.values(interfaces)
    .flat()
    .filter(
      (n) =>
        !n.internal &&
        privateIPv4(n.address) &&
        isIPv4(n.netmask) &&
        number(n.netmask) !== 0,
    );
  const selected = env.NESTORY_LAN_HOST
    ? candidates.filter((n) => n.address === env.NESTORY_LAN_HOST)
    : candidates;
  if (selected.length !== 1)
    throw Error(
      "请选择本机唯一可信私网 IPv4（设置 NESTORY_LAN_HOST）。可选地址：" +
        (candidates.map((n) => n.address).join(", ") || "无"),
    );
  const { address, netmask } = selected[0];
  const mask = number(netmask);
  return {
    address,
    origin: `http://${address}:${port}`,
    allows(host, remote) {
      return (
        host === `${address}:${port}` &&
        privateIPv4(remote) &&
        (number(remote) & mask) === (number(address) & mask)
      );
    },
  };
}
