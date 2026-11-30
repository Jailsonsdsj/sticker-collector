import type { Task } from "@sticker-collector/shared";
import {
  WEEKDAYS_MASK_ALL,
  WEEKDAYS_MASK_WEEKDAYS,
  type Weekday,
  weekdayOf,
} from "@sticker-collector/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CompletionQueueProvider } from "../lib/completionQueue";
import { today } from "../lib/timezone";
import { Week } from "./Week";

/**
 * The Week tab is the agenda. Ticking a run from a block's sheet still goes
 * through the undo queue, like the home screen.
 */

const ROUTINES: Task[] = [
  {
    id: "t1",
    epicId: null,
    title: "Stretch",
    description: null,
    url: null,
    effortMinutes: 15,
    rewardCoins: 15,
    priority: "medium",
    type: "routine",
    weekdays: WEEKDAYS_MASK_WEEKDAYS,
    startsOn: null,
    endsOn: null,
    dueAt: null,
    pinnedOn: null,
    startedAt: null,
    refining: false,
    slots: [],
    subtasks: [],
    blockUntilSteps: false,
    createdAt: "2026-07-01T00:00:00Z",
    deletedAt: null,
    lastCompletedOn: null,
  },
  {
    id: "t2",
    epicId: null,
    title: "Buy milk",
    description: null,
    url: null,
    effortMinutes: 30,
    rewardCoins: 30,
    priority: "medium",
    type: "oneoff",
    weekdays: null,
    startsOn: null,
    endsOn: null,
    dueAt: null,
    pinnedOn: null,
    startedAt: null,
    refining: false,
    slots: [],
    subtasks: [],
    blockUntilSteps: false,
    createdAt: "2026-07-01T00:00:00Z",
    deletedAt: null,
    lastCompletedOn: null,
  },
];

let fetchMock: ReturnType<typeof vi.fn>;
let onCommit: ReturnType<
  typeof vi.fn<(ref: { taskId: string; scheduledOn: string }) => Promise<unknown>>
>;
let queryClient: QueryClient;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/week"]}>
        <CompletionQueueProvider onCommit={onCommit}>{children}</CompletionQueueProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  localStorage.clear();
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  onCommit = vi.fn().mockResolvedValue(undefined);
  fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
    const read = (init?.method ?? "GET") === "GET";
    if (read && url.startsWith("/api/tasks")) return json(ROUTINES);
    if (read && url.startsWith("/api/occurrences")) return json([]);
    if (read && url.startsWith("/api/epics")) return json([]);
    return json({ ok: true });
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const renderScreen = () => render(<Week />, { wrapper });

describe("the screen", () => {
  it("is the agenda, with no views to switch between", async () => {
    // Tick off and Schedule were removed: unused, and a routine's weekdays live
    // in its own form.
    renderScreen();

    expect(await screen.findByText(/tap a block to open it/i)).toBeInTheDocument();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });
});

describe("opening a block on the agenda", () => {
  // A routine with a time, because the agenda shows nothing else — and the
  // day is derived from the app's own clock, not UTC, so the fixture and the
  // screen cannot disagree about which day "today" is (TD-39's class).
  const timed = (): Task[] => [
    {
      ...(ROUTINES[0] as Task),
      id: "t1",
      title: "Stretch",
      weekdays: WEEKDAYS_MASK_ALL,
      slots: [{ weekday: weekdayOf(today()), startMin: 600, endMin: 660 }],
    },
  ];

  const openBlock = async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const read = (init?.method ?? "GET") === "GET";
      if (read && url.startsWith("/api/tasks")) return json(timed());
      if (read && url.startsWith("/api/occurrences")) return json([]);
      if (read && url.startsWith("/api/epics")) return json([]);
      return json({ ok: true });
    });
    const user = userEvent.setup();
    render(<Week />, { wrapper });
    const block = await screen.findByRole("button", { name: /^Stretch, 10:00–11:00/ });
    await user.click(block);
    return user;
  };

  it("reads the task rather than ticking it", async () => {
    // Tapping to complete made the commonest gesture on the screen the
    // destructive one, and left no way to reach the task's own words.
    await openBlock();

    expect(screen.getByRole("heading", { name: "Stretch" })).toBeInTheDocument();
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("offers the whole set of actions, which is the point of the change", async () => {
    await openBlock();

    for (const name of ["Done", "Start", "Edit"]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
    expect(screen.getByRole("button", { name: /delete/i })).toBeInTheDocument();
  });

  it("completes for the day the block sits on, through the undo queue", async () => {
    const user = await openBlock();

    await user.click(screen.getByRole("button", { name: "Done" }));

    // Deferred, like everywhere else — nothing is sent until the window closes.
    expect(onCommit).not.toHaveBeenCalled();
    await waitFor(
      () => expect(onCommit).toHaveBeenCalledWith({ taskId: "t1", scheduledOn: today() }),
      { timeout: 5000 },
    );
  });

  it("withholds Done on a day that has not arrived, but still opens it", async () => {
    // T-05 refuses a completion before its day, so the sheet offers everything
    // except the one action the API would 400. W8-05 is where that changes.
    //
    // The clock is PINNED to a Wednesday. Deriving "tomorrow" from the real one
    // was `(weekdayOf(today()) + 1) % 7`, which on a Sunday wraps to Monday —
    // and Monday's date in the visible week is in the PAST, so Done was offered
    // and the test failed on Sundays only. Fifth of the TD-30/33/36/39 family,
    // and the first where the calendar wrapped rather than merely moved.
    // `toFake: ["Date"]` so userEvent's own timers keep running.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-08-19T12:00:00Z"));

    const ahead = (): Task[] => [
      {
        ...(ROUTINES[0] as Task),
        id: "t1",
        title: "Stretch",
        weekdays: WEEKDAYS_MASK_ALL,
        // Thursday, which is genuinely later in the week than Wednesday.
        slots: [{ weekday: ((weekdayOf(today()) + 1) % 7) as Weekday, startMin: 600, endMin: 660 }],
      },
    ];
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const read = (init?.method ?? "GET") === "GET";
      if (read && url.startsWith("/api/tasks")) return json(ahead());
      if (read && url.startsWith("/api/occurrences")) return json([]);
      if (read && url.startsWith("/api/epics")) return json([]);
      return json({ ok: true });
    });
    // The wide layout, because the phone one shows the selected day only and
    // the block under test is on another one. jsdom answers no to every media
    // query unless told otherwise.
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("min-width"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      onchange: null,
      dispatchEvent: () => false,
    }));
    const user = userEvent.setup();
    render(<Week />, { wrapper });

    const block = await screen.findByRole("button", { name: /^Stretch, 10:00–11:00/ });
    await user.click(block);

    expect(screen.getByRole("heading", { name: "Stretch" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Done" })).not.toBeInTheDocument();
    // Nor Start: *In progress* takes a routine through today's occurrence
    // alone, so starting tomorrow's block would move nothing.
    expect(screen.queryByRole("button", { name: "Start" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit" })).toBeInTheDocument();
  });

  it("deletes the task the block belongs to, after asking", async () => {
    const user = await openBlock();

    await user.click(screen.getByRole("button", { name: /delete task/i }));
    await user.click(screen.getByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) => url === "/api/tasks/t1" && init?.method === "DELETE",
        ),
      ).toBe(true),
    );
  });

  it("goes back to the task once the edit is saved, rather than to the week", async () => {
    // Requested from the device: finishing an edit used to drop you on the
    // grid, one tap away from checking what you had just changed.
    const user = await openBlock();
    await user.click(screen.getByRole("button", { name: "Edit" }));

    await user.type(screen.getByDisplayValue("Stretch"), " more");
    await user.click(screen.getByRole("button", { name: "Save" }));

    // The task's own sheet again — its Edit button is what only the view has.
    expect(await screen.findByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    expect(document.querySelectorAll("dialog[open]")).toHaveLength(1);
  });

  it("hands over to the editor, one sheet at a time", async () => {
    const user = await openBlock();

    await user.click(screen.getByRole("button", { name: "Edit" }));

    expect(document.querySelectorAll("dialog[open]")).toHaveLength(1);
    expect(screen.getByDisplayValue("Stretch")).toBeInTheDocument();
  });
});

describe("the steps on the week's task sheet", () => {
  // Reported from the device: the sheet on this tab showed no steps at all.
  // It is the same `TaskView` the tasks tab uses, and this route was opening
  // it without the day it is about — so the list never rendered, and neither
  // did the Done gate that depends on it.
  const withSteps = (over: Partial<Task> = {}): Task[] => [
    {
      ...(ROUTINES[0] as Task),
      id: "t1",
      title: "Stretch",
      weekdays: WEEKDAYS_MASK_ALL,
      slots: [{ weekday: weekdayOf(today()), startMin: 600, endMin: 660 }],
      subtasks: [
        { id: "a", title: "Roll the mat", position: 0, doneOn: null },
        { id: "b", title: "Put it away", position: 1, doneOn: null },
      ],
      ...over,
    },
  ];

  const openToday = async (tasks: Task[]) => {
    // The toggle WRITES, so the mock has to write. Answering the refetch with
    // the unchanged list would overwrite the tick a moment after it appeared —
    // and would have hidden the bug this suite exists for: the sheet held a
    // snapshot, so the count never moved however the request went.
    let current = tasks;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const read = (init?.method ?? "GET") === "GET";
      if (read && url.startsWith("/api/tasks")) return json(current);
      if (read && url.startsWith("/api/occurrences")) return json([]);
      if (read && url.startsWith("/api/epics")) return json([]);

      const step = /\/api\/tasks\/([^/]+)\/subtasks\/([^/]+)$/.exec(url);
      if (step) {
        const { done } = JSON.parse(init?.body as string) as { done: boolean };
        current = current.map((row) =>
          row.id === step[1]
            ? {
                ...row,
                subtasks: row.subtasks.map((sub) =>
                  sub.id === step[2] ? { ...sub, doneOn: done ? today() : null } : sub,
                ),
              }
            : row,
        );
        return json({ subtasks: current.find((r) => r.id === step[1])?.subtasks ?? [] });
      }
      return json({ ok: true });
    });
    const user = userEvent.setup();
    render(<Week />, { wrapper });
    await user.click(await screen.findByRole("button", { name: /^Stretch, 10:00–11:00/ }));
    return user;
  };

  it("shows them", async () => {
    await openToday(withSteps());

    expect(screen.getByText("Roll the mat")).toBeInTheDocument();
    expect(screen.getByText("Put it away")).toBeInTheDocument();
  });

  it("lets them be ticked on today's block", async () => {
    const user = await openToday(withSteps());

    await user.click(screen.getByText("Roll the mat"));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/tasks/t1/subtasks/a",
        expect.objectContaining({ method: "PATCH" }),
      ),
    );
  });

  it("ticks it ON SCREEN, not merely on the wire", async () => {
    /**
     * The bug the request-only assertion above sailed past: the PATCH went, the
     * cache updated, and the sheet — holding the block as it was when tapped —
     * stayed at 0/2. "It sent something" is not "it worked".
     */
    const user = await openToday(withSteps());
    expect(screen.getByText("0/2")).toBeInTheDocument();

    await user.click(screen.getByText("Roll the mat"));

    await waitFor(() => expect(screen.getByText("1/2")).toBeInTheDocument());
  });

  it("moves the ticked step to the bottom, as it does everywhere else", async () => {
    const user = await openToday(withSteps());

    await user.click(screen.getByText("Roll the mat"));

    await waitFor(() =>
      expect(screen.getAllByRole("checkbox").map((b) => b.getAttribute("aria-label"))).toEqual([
        "Put it away",
        "Roll the mat",
      ]),
    );
  });

  it("gates Done here too, not only on the tasks tab", async () => {
    // The other half of the same bug: without a day the sheet could not tell
    // it was blocked, so this tab offered a Done the server would refuse.
    await openToday(withSteps({ blockUntilSteps: true }));

    expect(screen.getByRole("status")).toHaveTextContent(/2 of 2 left/);
    expect(screen.getByRole("button", { name: "Done" })).toBeDisabled();
  });
});

describe("a missed day's steps, on that day's block", () => {
  /**
   * Reported from the device: a routine missed on an earlier day of the week
   * showed its steps read-only, and with "Block Done until finishing steps" on,
   * its Done could never unlock. The day was still completable and paid in full,
   * and nothing could close it — the Worker judges a run against its own day's
   * steps, and the sheet could only ever tick today's.
   *
   * The clock is pinned to a Wednesday so there is always a day behind and a day
   * ahead inside the visible week; on a real Monday there is no past block on
   * screen to open. `Date` alone, so the queries and the clicks keep real timers.
   */
  const WEDNESDAY_NOON = new Date("2026-09-16T12:00:00Z");
  const TUESDAY = "2026-09-15";
  const THURSDAY = "2026-09-17";

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(WEDNESDAY_NOON);
  });

  const blockOn = (day: string, over: Partial<Task> = {}): Task[] => [
    {
      ...(ROUTINES[0] as Task),
      id: "t1",
      title: "Stretch",
      weekdays: WEEKDAYS_MASK_ALL,
      slots: [{ weekday: weekdayOf(day), startMin: 600, endMin: 660 }],
      subtasks: [
        { id: "a", title: "Roll the mat", position: 0, doneOn: null },
        { id: "b", title: "Put it away", position: 1, doneOn: null },
      ],
      ...over,
    },
  ];

  let sent: { done: boolean; on?: string }[];

  // jsdom has no layout, so the agenda renders its phone layout: one day at a
  // time, opening on today. The day is picked first, as it is on a phone.
  const open = async (tasks: Task[], day: "TU" | "TH") => {
    sent = [];
    let current = tasks;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const read = (init?.method ?? "GET") === "GET";
      if (read && url.startsWith("/api/tasks")) return json(current);
      if (read && url.startsWith("/api/occurrences")) return json([]);
      if (read && url.startsWith("/api/epics")) return json([]);

      const step = /\/api\/tasks\/([^/]+)\/subtasks\/([^/]+)$/.exec(url);
      if (step) {
        const body = JSON.parse(init?.body as string) as { done: boolean; on?: string };
        sent.push(body);
        // Stamped the way the Worker stamps it — the day named, else today — so
        // a sheet that forgot to name its day stays at 0/2 here, exactly as it
        // did on the device.
        current = current.map((row) =>
          row.id === step[1]
            ? {
                ...row,
                subtasks: row.subtasks.map((sub) =>
                  sub.id === step[2]
                    ? { ...sub, doneOn: body.done ? (body.on ?? today()) : null }
                    : sub,
                ),
              }
            : row,
        );
        return json({ subtasks: current.find((r) => r.id === step[1])?.subtasks ?? [] });
      }
      return json({ ok: true });
    });
    const user = userEvent.setup();
    render(<Week />, { wrapper });
    await user.click(await screen.findByRole("button", { name: day }));
    await user.click(await screen.findByRole("button", { name: /^Stretch, 10:00–11:00/ }));
    return user;
  };

  it("lets them be ticked, for that day and not for today", async () => {
    const user = await open(blockOn(TUESDAY), "TU");
    expect(screen.getByText("0/2")).toBeInTheDocument();

    await user.click(screen.getByText("Roll the mat"));

    await waitFor(() => expect(screen.getByText("1/2")).toBeInTheDocument());
    expect(sent).toEqual([{ done: true, on: TUESDAY }]);
  });

  it("unlocks Done once they are done for that day", async () => {
    // The whole report in one test: tick the missed run's steps, close the run.
    const user = await open(blockOn(TUESDAY, { blockUntilSteps: true }), "TU");
    expect(screen.getByRole("button", { name: "Done" })).toBeDisabled();

    await user.click(screen.getByText("Roll the mat"));
    await waitFor(() => expect(screen.getByText("1/2")).toBeInTheDocument());
    await user.click(screen.getByText("Put it away"));

    await waitFor(() => expect(screen.getByRole("button", { name: "Done" })).toBeEnabled());
  });

  it("does not offer ticking on a day still to come", async () => {
    // Its Done is withheld for the same reason: that run has not happened.
    const user = await open(blockOn(THURSDAY), "TH");

    for (const box of screen.getAllByRole("checkbox")) expect(box).toBeDisabled();
    await user.click(screen.getByText("Roll the mat"));

    expect(sent).toEqual([]);
  });
});
