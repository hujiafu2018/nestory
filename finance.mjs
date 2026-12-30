// Both adapters validate amounts in integer cents. Only posted entries affect totals.
export function summarize(rows, entries, budget, money) {
  const balances = new Map();
  for (const e of entries) {
    if (e.state !== "posted") continue;
    const amounts = balances.get(e.expense) ?? { paid: 0, refunded: 0 };
    const field = e.kind === "refund" ? "refunded" : "paid";
    amounts[field] = money(amounts[field] + money(e.amount));
    balances.set(e.expense, amounts);
  }
  const expenses = rows.map((x) => {
    const balance = balances.get(x.id);
    const net = balance ? money(balance.paid - balance.refunded) : 0;
    const c = x.confirmed;
    return {
      ...x,
      net,
      due: c === null ? 0 : Math.max(c - net, 0),
      over: c === null ? 0 : Math.max(net - c, 0),
      forecast: c ?? Math.max(x.estimate ?? x.plan ?? 0, net),
      gap: c === null && x.plan === null && x.estimate === null,
    };
  });
  const total = (key) => expenses.reduce((n, x) => money(n + (x[key] ?? 0)), 0);
  const forecast = total("forecast");
  return {
    expenses,
    forecast,
    netPaid: total("net"),
    outstanding: total("due"),
    overpaid: total("over"),
    remaining: budget === null ? null : budget - forecast,
    unallocated: budget === null ? null : budget - total("plan"),
    unpriced: expenses.filter((x) => x.confirmed === null).length,
    incomplete: expenses.some((x) => x.gap),
  };
}
