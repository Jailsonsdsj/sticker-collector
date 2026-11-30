import { env } from "cloudflare:test";
import {
  addDays,
  occurrencesInWindow,
  todayIn,
  WEEKDAYS_MASK_WEEKDAYS,
} from "@sticker-collector/shared";
import { beforeEach, describe, expect, it } from "vitest";
import { db } from "../src/db/client";
import app from "../src/index";
import { listGeneratingTasks } from "../src/lib/tasks";

// Exercises the real router against a real D1, through a real session — the same
// path a browser takes. Nothing here stubs the database.

const TS = "2026-07-01T00:00:00Z";

let userId: string;
let token: string;

async function makeUser(): Promise<{ id: string; token: string }> {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO user (id,auth_key_hash,kdf_salt,kdf_iterations,timezone,created_at) VALUES (?,?,?,?,?,?)",
  )
    .bind(id, "h", "s", 600000, "America/Sao_Paulo", TS)
    .run();
  const { sign } = await import("hono/jwt");
  const iat = Math.floor(Date.now() / 1000);
  const tok = await sign({ sub: id, iat, exp: iat + 3600 }, env.TOKEN_SIGNING_KEY, "HS256");
  return { id, token: tok };
}

function req(method: string, path: string, body?: unknown, auth = true): Request {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (auth) headers.Authorization = `Bearer ${token}`;
  return new Request(`http://localhost${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const call = (method: string, path: string, body?: unknown, auth = true) =>
  app.fetch(req(method, path, body, auth), env);

const ROUTINE = {
  type: "routine" as const,
  title: "Stretch",
  effortMinutes: 15,
  weekdays: WEEKDAYS_MASK_WEEKDAYS,
};

async function createRoutine(overrides: Record<string, unknown> = {}) {
  const res = await call("POST", "/api/tasks", { ...ROUTINE, ...overrides });
  expect(res.status).toBe(201);
  return (await res.json()) as { id: string; [k: string]: unknown };
}

beforeEach(async () => {
  const u = await makeUser();
  userId = u.id;
  token = u.token;
});

describe("POST /api/tasks", () => {
  it("creates a routine and defaults the reward to the effort", async () => {
    const created = await createRoutine({ effortMinutes: 45 });
    expect(created.type).toBe("routine");
    expect(created.rewardCoins).toBe(45);
    expect(created.weekdays).toBe(WEEKDAYS_MASK_WEEKDAYS);
    expect(created.dueAt).toBeNull();
    expect(created.deletedAt).toBeNull();
  });

  it("creates a one-off with a due date", async () => {
    const res = await call("POST", "/api/tasks", {
      type: "oneoff",
      title: "Renew passport",
      effortMinutes: 60,
      dueAt: "2026-08-05T09:00:00Z",
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.dueAt).toBe("2026-08-05T09:00:00Z");
    expect(body.weekdays).toBeNull();
  });

  it("rejects an invalid payload with 400, not 500", async () => {
    const noMask = await call("POST", "/api/tasks", { ...ROUTINE, weekdays: undefined });
    expect(noMask.status).toBe(400);
    const routineWithDue = await call("POST", "/api/tasks", {
      ...ROUTINE,
      dueAt: "2026-08-05T09:00:00Z",
    });
    expect(routineWithDue.status).toBe(400);
    expect((await call("POST", "/api/tasks", null)).status).toBe(400);
  });

  it("rejects an epic that is not yours with 400, not a foreign-key 500", async () => {
    const res = await call("POST", "/api/tasks", { ...ROUTINE, epicId: crypto.randomUUID() });
    expect(res.status).toBe(400);
  });

  it("requires a session", async () => {
    expect((await call("POST", "/api/tasks", ROUTINE, false)).status).toBe(401);
    expect((await call("GET", "/api/tasks", undefined, false)).status).toBe(401);
  });
});

describe("POST /api/tasks/quick-add", () => {
  it("captures a one-off with the default effort and no epic", async () => {
    const res = await call("POST", "/api/tasks/quick-add", { title: "Buy milk" });
    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.type).toBe("oneoff");
    expect(body.effortMinutes).toBe(30);
    expect(body.rewardCoins).toBe(30);
    expect(body.epicId).toBeNull();
    expect(body.dueAt).toBeNull();
  });

  it("rejects an empty title", async () => {
    expect((await call("POST", "/api/tasks/quick-add", { title: "  " })).status).toBe(400);
  });
});

describe("GET /api/tasks", () => {
  it("lists only your own live tasks", async () => {
    await createRoutine({ title: "Mine" });

    const other = await makeUser();
    const saved = token;
    token = other.token;
    await createRoutine({ title: "Theirs" });
    token = saved;

    const res = await call("GET", "/api/tasks");
    const body = (await res.json()) as Array<{ title: string }>;
    expect(body.map((t) => t.title)).toEqual(["Mine"]);
  });

  it("filters by type and epic", async () => {
    await createRoutine();
    await call("POST", "/api/tasks/quick-add", { title: "Buy milk" });

    const routines = (await (await call("GET", "/api/tasks?type=routine")).json()) as unknown[];
    const oneoffs = (await (await call("GET", "/api/tasks?type=oneoff")).json()) as unknown[];
    expect(routines).toHaveLength(1);
    expect(oneoffs).toHaveLength(1);
  });

  it("404s another user's task by id", async () => {
    const mine = await createRoutine();
    const other = await makeUser();
    token = other.token;
    expect((await call("GET", `/api/tasks/${mine.id}`)).status).toBe(404);
  });
});

describe("PATCH /api/tasks/:id", () => {
  it("applies a partial update", async () => {
    const created = await createRoutine();
    const res = await call("PATCH", `/api/tasks/${created.id}`, { title: "Stretch more" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.title).toBe("Stretch more");
    expect(body.effortMinutes).toBe(15); // untouched
  });

  it("refuses to change the type — that is fixed at creation", async () => {
    const created = await createRoutine();
    const res = await call("PATCH", `/api/tasks/${created.id}`, { type: "oneoff" });
    expect(res.status).toBe(400);
  });

  it("refuses scheduling fields that do not belong to the task's type", async () => {
    const routine = await createRoutine();
    expect(
      (await call("PATCH", `/api/tasks/${routine.id}`, { dueAt: "2026-08-05T09:00:00Z" })).status,
    ).toBe(400);

    const quick = (await (
      await call("POST", "/api/tasks/quick-add", { title: "Buy milk" })
    ).json()) as { id: string };
    expect(
      (await call("PATCH", `/api/tasks/${quick.id}`, { weekdays: WEEKDAYS_MASK_WEEKDAYS })).status,
    ).toBe(400);
  });

  it("checks the date bounds against the merged row, not just the patch", async () => {
    const created = await createRoutine({ startsOn: "2026-08-01", endsOn: "2026-08-31" });
    // endsOn alone is valid in isolation; against the stored startsOn it is not.
    const res = await call("PATCH", `/api/tasks/${created.id}`, { endsOn: "2026-07-01" });
    expect(res.status).toBe(400);
  });

  it("404s a soft-deleted task", async () => {
    const created = await createRoutine();
    await call("DELETE", `/api/tasks/${created.id}`);
    expect((await call("PATCH", `/api/tasks/${created.id}`, { title: "x" })).status).toBe(404);
  });
});

describe("DELETE — soft, and it stops generation", () => {
  it("keeps the row and sets deleted_at", async () => {
    const created = await createRoutine();
    expect((await call("DELETE", `/api/tasks/${created.id}`)).status).toBe(200);

    const row = await env.DB.prepare("SELECT id, deleted_at FROM task WHERE id = ?")
      .bind(created.id)
      .first<{ id: string; deleted_at: string | null }>();
    expect(row?.id).toBe(created.id); // the row is still there
    expect(row?.deleted_at).toBeTypeOf("string");

    const list = (await (await call("GET", "/api/tasks")).json()) as unknown[];
    expect(list).toHaveLength(0);
    expect(
      ((await (await call("GET", "/api/tasks?includeDeleted=true")).json()) as unknown[]).length,
    ).toBe(1);
  });

  it("stops generating occurrences", async () => {
    const created = await createRoutine();
    const database = db(env);

    const before = await listGeneratingTasks(database, userId);
    expect(before).toHaveLength(1);
    expect(
      occurrencesInWindow(
        { kind: "routine", weekdays: before[0]?.weekdays ?? 0 },
        "2026-08-03",
        "2026-08-07",
      ),
    ).toHaveLength(5); // Mon–Fri

    await call("DELETE", `/api/tasks/${created.id}`);

    const after = await listGeneratingTasks(database, userId);
    expect(after).toHaveLength(0); // nothing left to generate from
  });

  it("leaves past occurrences and the coins they paid untouched", async () => {
    const created = await createRoutine();
    const occurrenceId = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO occurrence (id,task_id,scheduled_on,status,completed_at,reward_snapshot_coins) VALUES (?,?,?,?,?,?)",
    )
      .bind(occurrenceId, created.id, "2026-06-01", "done", TS, 15)
      .run();
    await env.DB.prepare(
      "INSERT INTO ledger (id,user_id,amount_coins,reason,occurrence_id,created_at) VALUES (?,?,?,?,?,?)",
    )
      .bind(crypto.randomUUID(), userId, 15, "task_reward", occurrenceId, TS)
      .run();

    await call("DELETE", `/api/tasks/${created.id}`);

    const occ = await env.DB.prepare(
      "SELECT status, reward_snapshot_coins FROM occurrence WHERE id = ?",
    )
      .bind(occurrenceId)
      .first<{ status: string; reward_snapshot_coins: number }>();
    expect(occ).toEqual({ status: "done", reward_snapshot_coins: 15 });

    const bal = await env.DB.prepare(
      "SELECT COALESCE(SUM(amount_coins),0) AS b FROM ledger WHERE user_id = ?",
    )
      .bind(userId)
      .first<{ b: number }>();
    expect(bal?.b).toBe(15); // the ledger is append-only; deleting a task cannot refund
  });

  it("404s an unknown or already-deleted task", async () => {
    const created = await createRoutine();
    await call("DELETE", `/api/tasks/${created.id}`);
    expect((await call("DELETE", `/api/tasks/${created.id}`)).status).toBe(404);
    expect((await call("DELETE", `/api/tasks/${crypto.randomUUID()}`)).status).toBe(404);
  });
});

describe("bulk operations", () => {
  it("soft-deletes many at once, and only your own", async () => {
    const a = await createRoutine({ title: "A" });
    const b = await createRoutine({ title: "B" });

    const other = await makeUser();
    const saved = token;
    token = other.token;
    const theirs = await createRoutine({ title: "Theirs" });
    token = saved;

    const res = await call("POST", "/api/tasks/bulk-delete", {
      ids: [a.id, b.id, theirs.id],
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: 2 }); // not theirs

    expect(((await (await call("GET", "/api/tasks")).json()) as unknown[]).length).toBe(0);
  });

  it("duplicates definitions with new ids and no occurrences", async () => {
    const created = await createRoutine({ title: "Stretch", startsOn: "2026-08-01" });
    await env.DB.prepare(
      "INSERT INTO occurrence (id,task_id,scheduled_on,status,completed_at,reward_snapshot_coins) VALUES (?,?,?,?,?,?)",
    )
      .bind(crypto.randomUUID(), created.id, "2026-06-01", "done", TS, 15)
      .run();

    const res = await call("POST", "/api/tasks/bulk-duplicate", { ids: [created.id] });
    expect(res.status).toBe(201);
    const { created: copies } = (await res.json()) as {
      created: Array<Record<string, unknown>>;
    };

    expect(copies).toHaveLength(1);
    const copy = copies[0];
    if (!copy) throw new Error("expected a copy");
    expect(copy.id).not.toBe(created.id);
    expect(copy.title).toBe("Stretch"); // verbatim, no "(copy)" suffix
    expect(copy.weekdays).toBe(WEEKDAYS_MASK_WEEKDAYS);
    expect(copy.startsOn).toBe("2026-08-01");
    expect(copy.deletedAt).toBeNull();

    const occ = await env.DB.prepare("SELECT COUNT(*) AS n FROM occurrence WHERE task_id = ?")
      .bind(copy.id as string)
      .first<{ n: number }>();
    expect(occ?.n).toBe(0); // history is not copied
  });

  it("rejects an empty id list", async () => {
    expect((await call("POST", "/api/tasks/bulk-delete", { ids: [] })).status).toBe(400);
  });
});

describe("idempotency", () => {
  it("the same key twice creates one task", async () => {
    const key = crypto.randomUUID();
    const make = () =>
      app.fetch(
        new Request("http://localhost/api/tasks", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            Authorization: `Bearer ${token}`,
            "Idempotency-Key": key,
          },
          body: JSON.stringify(ROUTINE),
        }),
        env,
      );

    const r1 = await make();
    const r2 = await make();
    const first = (await r1.json()) as { id?: string };
    const second = (await r2.json()) as { id?: string };

    // Assert the status first: `second.id === first.id` also holds when both
    // are undefined, which is how a 409 from a double-registered middleware
    // hid behind a green-looking assertion.
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(first.id).toBeTypeOf("string");
    expect(second.id).toBe(first.id); // replayed, not re-run
    expect(((await (await call("GET", "/api/tasks")).json()) as unknown[]).length).toBe(1);
  });
});

describe("lastCompletedOn", () => {
  it("is null until the task is closed, then names the day", async () => {
    // Daily, for the same reason as the test below: "today" is the real
    // current date, and the default Mon–Fri mask refuses to be completed on a
    // Saturday. The test used to pass five days a week.
    const created = await createRoutine({ weekdays: 0b1111111 });
    const list = async () =>
      (await (await call("GET", "/api/tasks")).json()) as Array<{
        id: string;
        lastCompletedOn: string | null;
      }>;

    expect((await list())[0]?.lastCompletedOn).toBeNull();

    const today = todayIn("America/Sao_Paulo");
    await call("POST", "/api/occurrences/complete", {
      taskId: created.id,
      scheduledOn: today,
    });

    expect((await list())[0]?.lastCompletedOn).toBe(today);
    const single = (await (await call("GET", `/api/tasks/${created.id}`)).json()) as {
      lastCompletedOn: string | null;
    };
    expect(single.lastCompletedOn).toBe(today);
  });

  it("reports the latest day, not the first", async () => {
    // Daily: these offsets are relative to the real current date, so a weekday
    // mask would refuse whichever of them lands on a weekend.
    const created = await createRoutine({ weekdays: 0b1111111 });
    // A routine is not scheduled before it existed, so a task created a second
    // ago has no earlier days to complete.
    await env.DB.prepare("UPDATE task SET created_at = ? WHERE id = ?")
      .bind("2026-01-01T00:00:00Z", created.id)
      .run();

    const today = todayIn("America/Sao_Paulo");
    for (const day of [addDays(today, -3), addDays(today, -1)]) {
      await call("POST", "/api/occurrences/complete", { taskId: created.id, scheduledOn: day });
    }
    const list = (await (await call("GET", "/api/tasks")).json()) as Array<{
      lastCompletedOn: string | null;
    }>;
    expect(list[0]?.lastCompletedOn).toBe(addDays(today, -1));
  });

  it("goes back to null when the only completion is reversed", async () => {
    const created = await createRoutine();
    const today = todayIn("America/Sao_Paulo");
    await call("POST", "/api/occurrences/complete", { taskId: created.id, scheduledOn: today });
    await call("POST", "/api/occurrences/uncomplete", { taskId: created.id, scheduledOn: today });

    const list = (await (await call("GET", "/api/tasks")).json()) as Array<{
      lastCompletedOn: string | null;
    }>;
    expect(list[0]?.lastCompletedOn).toBeNull();
  });
});

describe("when a routine runs — its slots", () => {
  const slot = (weekday: number, startMin: number, endMin: number) => ({
    weekday,
    startMin,
    endMin,
  });

  const rowsFor = (taskId: string) =>
    env.DB.prepare(
      "SELECT weekday, start_min, end_min FROM routine_slot WHERE task_id = ? ORDER BY weekday",
    )
      .bind(taskId)
      .all();

  it("stores what it was given and reads it back in weekday order", async () => {
    const created = await createRoutine({
      weekdays: WEEKDAYS_MASK_WEEKDAYS,
      // Deliberately out of order: the read model sorts, so neither the agenda
      // nor the form has to.
      slots: [slot(3, 600, 720), slot(0, 720, 840)],
    });

    expect(created.slots).toEqual([slot(0, 720, 840), slot(3, 600, 720)]);

    const read = (await (await call("GET", `/api/tasks/${created.id}`)).json()) as {
      slots: unknown[];
    };
    expect(read.slots).toEqual([slot(0, 720, 840), slot(3, 600, 720)]);
  });

  it("creates a routine with no slots at all — which is every routine that already exists", async () => {
    const created = await createRoutine();

    expect(created.slots).toEqual([]);
    expect((await rowsFor(created.id)).results).toHaveLength(0);
  });

  it("refuses a slot on a day the mask does not include", async () => {
    // The mask is authoritative. Two sources of truth for "does this run on
    // Saturday" would let the agenda and the home screen disagree.
    const res = await call("POST", "/api/tasks", {
      type: "routine",
      title: "Gym",
      effortMinutes: 60,
      weekdays: WEEKDAYS_MASK_WEEKDAYS,
      slots: [slot(5, 600, 720)],
    });

    expect(res.status).toBe(400);
  });

  it("refuses two slots on the same weekday", async () => {
    const res = await call("POST", "/api/tasks", {
      type: "routine",
      title: "Gym",
      effortMinutes: 60,
      weekdays: WEEKDAYS_MASK_WEEKDAYS,
      slots: [slot(0, 420, 480), slot(0, 1140, 1200)],
    });

    expect(res.status).toBe(400);
  });

  it("refuses slots on a one-off, which has no weekdays to hang them on", async () => {
    const res = await call("POST", "/api/tasks", {
      type: "oneoff",
      title: "Passport",
      effortMinutes: 30,
      slots: [slot(0, 600, 720)],
    });

    expect(res.status).toBe(400);
  });

  it("accepts a slot that shares another routine's hour", async () => {
    // Refused with a 409 until the agenda could draw two blocks side by side.
    // The reasoning then held — both landed in one cell and the later covered
    // the earlier — but `laneOut` splits the column now, so a shared hour is
    // simply a busy hour and the Worker has nothing to say about it.
    await createRoutine({ title: "Gym", weekdays: 1, slots: [slot(0, 600, 660)] });

    const res = await call("POST", "/api/tasks", {
      ...ROUTINE,
      title: "Piano",
      weekdays: 1,
      slots: [slot(0, 630, 690)],
    });

    expect(res.status).toBe(201);
  });

  it("keeps both, with the times each was given", async () => {
    // The point of allowing it: two routines in one hour, both real, both
    // readable. Losing either would be the old bug in a new place.
    await createRoutine({ title: "Gym", weekdays: 1, slots: [slot(0, 600, 660)] });
    await call("POST", "/api/tasks", {
      ...ROUTINE,
      title: "Piano",
      weekdays: 1,
      slots: [slot(0, 630, 690)],
    });

    const list = (await (await call("GET", "/api/tasks")).json()) as {
      title: string;
      slots: unknown[];
    }[];
    expect(list.find((t) => t.title === "Gym")?.slots).toEqual([slot(0, 600, 660)]);
    expect(list.find((t) => t.title === "Piano")?.slots).toEqual([slot(0, 630, 690)]);
  });

  it("takes three routines in the same hour, not merely two", async () => {
    await createRoutine({ title: "Gym", weekdays: 1, slots: [slot(0, 600, 660)] });
    await createRoutine({ title: "Piano", weekdays: 1, slots: [slot(0, 600, 660)] });

    const res = await call("POST", "/api/tasks", {
      ...ROUTINE,
      title: "Reading",
      weekdays: 1,
      slots: [slot(0, 600, 660)],
    });

    expect(res.status).toBe(201);
  });

  it("allows back-to-back slots, which are not an overlap", async () => {
    await createRoutine({ title: "Gym", weekdays: 1, slots: [slot(0, 600, 660)] });

    const res = await call("POST", "/api/tasks", {
      ...ROUTINE,
      title: "Shower",
      weekdays: 1,
      slots: [slot(0, 660, 700)],
    });

    expect(res.status).toBe(201);
  });

  it("allows the same hour on a different day", async () => {
    await createRoutine({ title: "Gym", weekdays: 1, slots: [slot(0, 600, 660)] });

    const res = await call("POST", "/api/tasks", {
      ...ROUTINE,
      title: "Piano",
      weekdays: 2,
      slots: [slot(1, 600, 660)],
    });

    expect(res.status).toBe(201);
  });

  it("lets a patch move a routine onto another one", async () => {
    await createRoutine({ title: "Gym", weekdays: 1, slots: [slot(0, 600, 660)] });
    const piano = await createRoutine({ title: "Piano", weekdays: 1, slots: [slot(0, 900, 960)] });

    const res = await call("PATCH", `/api/tasks/${piano.id}`, { slots: [slot(0, 630, 690)] });

    expect(res.status).toBe(200);
  });

  it("writes the moved slot, rather than quietly keeping the old one", async () => {
    await createRoutine({ title: "Gym", weekdays: 1, slots: [slot(0, 600, 660)] });
    const piano = await createRoutine({ title: "Piano", weekdays: 1, slots: [slot(0, 900, 960)] });

    await call("PATCH", `/api/tasks/${piano.id}`, { title: "Renamed", slots: [slot(0, 630, 690)] });

    const read = (await (await call("GET", `/api/tasks/${piano.id}`)).json()) as {
      title: string;
      slots: unknown[];
    };
    expect(read.title).toBe("Renamed");
    expect(read.slots).toEqual([slot(0, 630, 690)]);
  });

  it("does not report a routine against itself", async () => {
    // Re-saving a routine without moving it is the commonest patch there is.
    const gym = await createRoutine({ title: "Gym", weekdays: 1, slots: [slot(0, 600, 660)] });

    const res = await call("PATCH", `/api/tasks/${gym.id}`, { slots: [slot(0, 600, 660)] });

    expect(res.status).toBe(200);
  });

  it("ignores a deleted routine's slots", async () => {
    // A soft-deleted routine is off the agenda, so its hour is free again.
    const gym = await createRoutine({ title: "Gym", weekdays: 1, slots: [slot(0, 600, 660)] });
    await call("DELETE", `/api/tasks/${gym.id}`);

    const res = await call("POST", "/api/tasks", {
      ...ROUTINE,
      title: "Piano",
      weekdays: 1,
      slots: [slot(0, 600, 660)],
    });

    expect(res.status).toBe(201);
  });

  it("replaces the whole set on a patch", async () => {
    // `slots` is the set, not a delta: partial editing of one weekday would
    // need a second endpoint to say which one.
    const created = await createRoutine({
      weekdays: WEEKDAYS_MASK_WEEKDAYS,
      slots: [slot(0, 600, 660), slot(1, 600, 660)],
    });

    const res = await call("PATCH", `/api/tasks/${created.id}`, {
      slots: [slot(2, 900, 960)],
    });

    expect(res.status).toBe(200);
    expect((await res.json()) as { slots: unknown[] }).toMatchObject({
      slots: [slot(2, 900, 960)],
    });
    expect((await rowsFor(created.id)).results).toHaveLength(1);
  });

  it("clears them with an empty array", async () => {
    const created = await createRoutine({
      weekdays: WEEKDAYS_MASK_WEEKDAYS,
      slots: [slot(0, 600, 660)],
    });

    await call("PATCH", `/api/tasks/${created.id}`, { slots: [] });

    expect((await rowsFor(created.id)).results).toHaveLength(0);
    const read = (await (await call("GET", `/api/tasks/${created.id}`)).json()) as {
      slots: unknown[];
    };
    expect(read.slots).toEqual([]);
  });

  it("leaves them alone when a patch does not mention them", async () => {
    // Renaming a routine must not wipe its agenda.
    const created = await createRoutine({
      weekdays: WEEKDAYS_MASK_WEEKDAYS,
      slots: [slot(0, 600, 660)],
    });

    await call("PATCH", `/api/tasks/${created.id}`, { title: "Renamed" });

    expect((await rowsFor(created.id)).results).toHaveLength(1);
  });

  it("carries them on the list endpoint too", async () => {
    await createRoutine({ weekdays: WEEKDAYS_MASK_WEEKDAYS, slots: [slot(4, 480, 540)] });

    const listed = (await (await call("GET", "/api/tasks")).json()) as Array<{
      slots: unknown[];
    }>;

    expect(listed[0]?.slots).toEqual([slot(4, 480, 540)]);
  });
});

describe("subtasks", () => {
  type Step = { id: string; title: string; position: number; doneOn: string | null };
  const stepsOf = (task: unknown) => (task as { subtasks: Step[] }).subtasks;

  it("stores the steps a create carries, in the order they were typed", async () => {
    const created = await createRoutine({ subtasks: ["Fill the can", "Water", "Prune"] });

    expect(stepsOf(created).map((s) => s.title)).toEqual(["Fill the can", "Water", "Prune"]);
    // Position is the array index, not something the client sends: the author
    // orders steps by typing them in that order.
    expect(stepsOf(created).map((s) => s.position)).toEqual([0, 1, 2]);
    expect(stepsOf(created).every((s) => s.doneOn === null)).toBe(true);
  });

  it("gives a task with none an empty list rather than leaving the field out", async () => {
    expect(stepsOf(await createRoutine())).toEqual([]);
  });

  it("returns them on the listing too, not only from the create", async () => {
    await createRoutine({ subtasks: ["One", "Two"] });

    const list = (await (await call("GET", "/api/tasks")).json()) as unknown[];
    expect(stepsOf(list[0]).map((s) => s.title)).toEqual(["One", "Two"]);
  });

  it("refuses more than a single batch can hold", async () => {
    const res = await call("POST", "/api/tasks", {
      ...ROUTINE,
      subtasks: Array.from({ length: 51 }, (_, i) => `Step ${i}`),
    });
    expect(res.status).toBe(400);
  });

  it("refuses a blank step rather than storing one", async () => {
    const res = await call("POST", "/api/tasks", { ...ROUTINE, subtasks: ["Fine", "   "] });
    expect(res.status).toBe(400);
  });
});

describe("ticking a subtask", () => {
  type Step = { id: string; title: string; position: number; doneOn: string | null };
  const stepsOf = (task: unknown) => (task as { subtasks: Step[] }).subtasks;

  const withSteps = async (over: Record<string, unknown> = {}) => {
    const created = await createRoutine({ subtasks: ["One", "Two"], ...over });
    return { id: created.id as string, steps: stepsOf(created) };
  };

  it("stamps the user's own today, not a date the client chose", async () => {
    // The user is America/Sao_Paulo; the server resolves the day from
    // `user.timezone`, which is the only place any local day comes from.
    const { id, steps } = await withSteps();

    const res = await call("PATCH", `/api/tasks/${id}/subtasks/${steps[0]?.id}`, { done: true });
    expect(res.status).toBe(200);

    const body = (await res.json()) as { subtasks: Step[] };
    expect(body.subtasks[0]?.doneOn).toBe(todayIn("America/Sao_Paulo"));
    expect(body.subtasks[1]?.doneOn).toBeNull();
  });

  it("clears the date when it is unticked", async () => {
    const { id, steps } = await withSteps();
    await call("PATCH", `/api/tasks/${id}/subtasks/${steps[0]?.id}`, { done: true });

    const res = await call("PATCH", `/api/tasks/${id}/subtasks/${steps[0]?.id}`, { done: false });
    const body = (await res.json()) as { subtasks: Step[] };
    expect(body.subtasks[0]?.doneOn).toBeNull();
  });

  it("refuses a step belonging to somebody else's task", async () => {
    // `subtask` carries no user id, so ownership can only come from the task it
    // hangs off. Without the join anyone could tick anyone's checklist.
    const { id, steps } = await withSteps();
    const other = await makeUser();
    token = other.token;

    const res = await call("PATCH", `/api/tasks/${id}/subtasks/${steps[0]?.id}`, { done: true });
    expect(res.status).toBe(404);
  });

  it("404s on a step that is not on that task", async () => {
    const { id } = await withSteps();
    const res = await call("PATCH", `/api/tasks/${id}/subtasks/${crypto.randomUUID()}`, {
      done: true,
    });
    expect(res.status).toBe(404);
  });
});

describe("editing the steps", () => {
  type Step = { id: string; title: string; position: number; doneOn: string | null };
  const stepsOf = (task: unknown) => (task as { subtasks: Step[] }).subtasks;

  it("replaces the whole list", async () => {
    const created = await createRoutine({ subtasks: ["One", "Two"] });

    const res = await call("PATCH", `/api/tasks/${created.id}`, { subtasks: ["Only this"] });
    expect(res.status).toBe(200);
    expect(stepsOf(await res.json()).map((s) => s.title)).toEqual(["Only this"]);
  });

  it("removes them all when the list is emptied", async () => {
    const created = await createRoutine({ subtasks: ["One"] });

    const res = await call("PATCH", `/api/tasks/${created.id}`, { subtasks: [] });
    expect(stepsOf(await res.json())).toEqual([]);
  });

  describe("keeping the ticks", () => {
    // Reported from the device: editing the steps unticked every one already
    // done. A step sent back with its id is the same step, and keeps its tick.
    const tick = (taskId: string, stepId: string | undefined) =>
      call("PATCH", `/api/tasks/${taskId}/subtasks/${stepId}`, { done: true });

    const ticked = async () => {
      const created = await createRoutine({ subtasks: ["One", "Two"] });
      const steps = stepsOf(created);
      await tick(created.id, steps[0]?.id);
      return { id: created.id as string, steps };
    };

    it("keeps a ticked step ticked when another step is added", async () => {
      const { id, steps } = await ticked();
      const [one, two] = steps;

      const res = await call("PATCH", `/api/tasks/${id}`, {
        subtasks: [{ id: one?.id, title: "One" }, { id: two?.id, title: "Two" }, "Three"],
      });

      const after = stepsOf(await res.json());
      expect(after.map((s) => s.title)).toEqual(["One", "Two", "Three"]);
      expect(after[0]?.doneOn).toBe(todayIn("America/Sao_Paulo"));
      expect(after[0]?.id).toBe(one?.id);
      expect(after[1]?.doneOn).toBeNull();
      expect(after[2]?.doneOn).toBeNull();
    });

    it("keeps the tick through a rename and a move — it is still that step", async () => {
      const { id, steps } = await ticked();
      const [one, two] = steps;

      const res = await call("PATCH", `/api/tasks/${id}`, {
        subtasks: [
          { id: two?.id, title: "Two" },
          { id: one?.id, title: "One, renamed" },
        ],
      });

      const after = stepsOf(await res.json());
      expect(after.map((s) => [s.title, s.doneOn !== null])).toEqual([
        ["Two", false],
        ["One, renamed", true],
      ]);
    });

    it("drops a removed step, tick and all", async () => {
      const { id, steps } = await ticked();

      const res = await call("PATCH", `/api/tasks/${id}`, {
        subtasks: [{ id: steps[1]?.id, title: "Two" }],
      });

      expect(stepsOf(await res.json()).map((s) => [s.title, s.doneOn])).toEqual([["Two", null]]);
    });

    it("reads a bare title as a new, unticked step, even one matching a ticked title", async () => {
      // No guessing by text: without the id it is not the same step.
      const { id } = await ticked();

      const res = await call("PATCH", `/api/tasks/${id}`, { subtasks: ["One", "Two"] });

      expect(stepsOf(await res.json()).every((s) => s.doneOn === null)).toBe(true);
    });

    it("treats another task's step id as a new step and leaves that task alone", async () => {
      const other = await ticked();
      const mine = await createRoutine({ subtasks: ["Mine"] });

      const res = await call("PATCH", `/api/tasks/${mine.id}`, {
        subtasks: [{ id: other.steps[0]?.id, title: "Borrowed" }],
      });

      const after = stepsOf(await res.json());
      expect(after[0]?.id).not.toBe(other.steps[0]?.id);
      expect(after[0]?.doneOn).toBeNull();
      const theirs = await call("GET", "/api/tasks");
      const list = (await theirs.json()) as { id: string; subtasks: Step[] }[];
      expect(list.find((t) => t.id === other.id)?.subtasks[0]?.doneOn).not.toBeNull();
    });

    it("keeps one row per id when a list names the same step twice", async () => {
      const { id, steps } = await ticked();

      const res = await call("PATCH", `/api/tasks/${id}`, {
        subtasks: [
          { id: steps[0]?.id, title: "One" },
          { id: steps[0]?.id, title: "One again" },
        ],
      });

      expect(res.status).toBe(200);
      const after = stepsOf(await res.json());
      expect(after).toHaveLength(2);
      expect(after[0]?.doneOn).not.toBeNull();
      expect(after[1]?.doneOn).toBeNull();
      expect(after[1]?.id).not.toBe(after[0]?.id);
    });
  });

  it("leaves them alone when the patch does not mention them", async () => {
    // A rename must not throw away a checklist — or the ticks on it.
    const created = await createRoutine({ subtasks: ["One", "Two"] });

    const res = await call("PATCH", `/api/tasks/${created.id}`, { title: "Stretch more" });
    expect(stepsOf(await res.json()).map((s) => s.title)).toEqual(["One", "Two"]);
  });
});
