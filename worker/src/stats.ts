export type Who = "visitor" | "account" | "invite" | "paid";

export interface DayRow {
  day: string;
  who: Who;
  outcome: string;
  count: number;
  cost: number;
}

/** Adds one attempt to the daily sums. Never throws: a failed count must not take the notes away. */
export async function record(db: D1Database, day: string, who: Who, outcome: string, cost = 0): Promise<void> {
  try {
    await db
      .prepare("INSERT INTO readings VALUES (?, ?, ?, 1, ?) ON CONFLICT DO UPDATE SET count = count + 1, cost = cost + excluded.cost")
      .bind(day, who, outcome, cost)
      .run();
  } catch (err) {
    console.log(JSON.stringify({ stats: String(err) }));
  }
}
