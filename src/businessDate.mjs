const formatter = new Intl.DateTimeFormat("sv-SE", {
  timeZone: import.meta.env?.VITE_PROJECT_TIME_ZONE || "Asia/Shanghai",
});
export function today(now = new Date()) {
  return formatter.format(now);
}
export function offsetDay(days, now = new Date()) {
  const date = new Date(today(now) + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
