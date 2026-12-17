const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const app = require("../src/app");

const admin = `Bearer ${signToken({ sub: 2, roleName: "Admin" })}`;
const get = (qs = "") => request(app).get(`/api/v1/admin/appointments${qs}`).set("Authorization", admin);

// 2,500 appointments arriving in a scrambled order. The creation time is NOT in id order, and groups of 5 share the same minute (ties).
const rows = Array.from({ length: 2500 }, (_, i) => {
  const id = ((i * 7) % 2500) + 1;
  return { AppointmentId: id, CreatedAt: new Date(Date.UTC(2026, 0, 1) + Math.floor(((id * 13) % 2500) / 5) * 60000) };
});
const newestFirst = [...rows].sort((a, b) => b.CreatedAt - a.CreatedAt || b.AppointmentId - a.AppointmentId).map((r) => r.AppointmentId);
const ids = (res) => res.body.data.map((r) => r.AppointmentId);

describe("GET /api/v1/admin/appointments sorting", () => {
  beforeEach(() => jest.spyOn(sequelize, "query").mockResolvedValue(rows));
  afterEach(() => jest.restoreAllMocks());

  it("newest booking first, sorted before paging, ties by AppointmentId descending", async () => {
    const first = await get("?sortBy=createdAt&sortOrder=desc&page=1&pageSize=10");
    expect(first.status).toBe(200);
    expect(ids(first)).toEqual(newestFirst.slice(0, 10));
    expect(first.body.meta).toMatchObject({ total: 2500, totalPages: 250, sortedBy: "CreatedAt" });
    expect(ids(await get("?sortBy=createdAt&sortOrder=desc&page=137&pageSize=10"))).toEqual(newestFirst.slice(1360, 1370));
    expect(ids(await get("?sortBy=createdAt&sortOrder=desc&page=250&pageSize=10"))).toEqual(newestFirst.slice(2490));
  });

  it("sortOrder=asc reverses it, and desc is the default once sortBy is given", async () => {
    expect(ids(await get("?sortBy=createdAt&sortOrder=asc&pageSize=10"))).toEqual([...newestFirst].reverse().slice(0, 10));
    expect(ids(await get("?sortBy=createdAt&pageSize=10"))).toEqual(newestFirst.slice(0, 10));
  });

  it("keeps the procedure's order when no sortBy is sent", async () => {
    expect(ids(await get("?pageSize=10"))).toEqual(rows.slice(0, 10).map((r) => r.AppointmentId));
  });

  it("falls back to AppointmentId when the procedure returns no creation time", async () => {
    sequelize.query.mockResolvedValue(rows.map(({ AppointmentId }) => ({ AppointmentId })));
    const res = await get("?sortBy=createdAt&sortOrder=desc&pageSize=5");
    expect(ids(res)).toEqual([2500, 2499, 2498, 2497, 2496]);
    expect(res.body.meta.sortedBy).toBe("AppointmentId");
  });

  it("rejects an unknown sortBy or sortOrder", async () => {
    expect((await get("?sortBy=password")).status).toBe(422);
    expect((await get("?sortBy=createdAt&sortOrder=sideways")).status).toBe(422);
  });
});

describe("BUG_003: filtered appointments stay in appointment date/time order", () => {
  // the procedure applies the date/doctor/status filters; here it returns that filtered set in a scrambled order, with some same-time bookings
  const filtered = Array.from({ length: 95 }, (_, i) => {
    const id = ((i * 37) % 95) + 1;
    return { AppointmentId: id, AppointmentDateTime: new Date(Date.UTC(2026, 11, 20, 9) + Math.floor(((id * 11) % 95) / 3) * 15 * 60000) };
  });
  const oldestFirst = [...filtered].sort((a, b) => a.AppointmentDateTime - b.AppointmentDateTime || a.AppointmentId - b.AppointmentId).map((r) => r.AppointmentId);
  beforeEach(() => jest.spyOn(sequelize, "query").mockResolvedValue(filtered));
  afterEach(() => jest.restoreAllMocks());

  it("keeps ascending order across every page boundary", async () => {
    const qs = "?fromDate=2026-12-20&toDate=2026-12-20&doctorId=1&status=Scheduled&sortBy=appointmentDateTime&sortOrder=asc&pageSize=10";
    const all = [];
    for (let page = 1; page <= 10; page++) {
      const res = await get(`${qs}&page=${page}`);
      expect(res.status).toBe(200);
      all.push(...ids(res));
      if (page === 1) expect(res.body.meta.sortedBy).toBe("AppointmentDateTime");
    }
    expect(all).toEqual(oldestFirst);
  });
});
