const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const { paginate } = require("../src/utils/paginate");
const app = require("../src/app");

const superAdmin = `Bearer ${signToken({ sub: 1, roleName: "SuperAdmin" })}`;
const patient = `Bearer ${signToken({ sub: 8, roleName: "Patient" })}`;
const rows = (n, make) => Array.from({ length: n }, (_, i) => ({ StatusCode: 200, ...make(i + 1) }));

describe("paginate()", () => {
  const list = [1, 2, 3, 4, 5];
  it("no params: everything, as before", () => {
    expect(paginate(list)).toEqual({ data: list, meta: { total: 5, page: 1, pageSize: 5, totalPages: 1 } });
    expect(paginate([])).toEqual({ data: [], meta: { total: 0, page: 1, pageSize: 0, totalPages: 0 } });
  });
  it("slices pages, last page partial, past the end empty", () => {
    expect(paginate(list, { page: 1, pageSize: 2 })).toEqual({ data: [1, 2], meta: { total: 5, page: 1, pageSize: 2, totalPages: 3 } });
    expect(paginate(list, { page: 3, pageSize: 2 }).data).toEqual([5]);
    expect(paginate(list, { page: 4, pageSize: 2 }).data).toEqual([]);
    expect(paginate(list, { page: 2 }).meta).toEqual({ total: 5, page: 2, pageSize: 10, totalPages: 1 });
    expect(paginate(Array.from({ length: 25 }, (_, i) => i), { page: 3 })).toEqual({ data: [20, 21, 22, 23, 24], meta: { total: 25, page: 3, pageSize: 10, totalPages: 3 } });
    expect(paginate(list, { pageSize: 3 }).data).toEqual([1, 2, 3]);
  });
});

describe("paginated endpoints", () => {
  let query;
  beforeEach(() => { query = jest.spyOn(sequelize, "query"); });
  afterEach(() => jest.restoreAllMocks());

  it("filters still reach the procedure; page params don't", async () => {
    query.mockResolvedValue(rows(45, (i) => ({ UserId: String(i) })));
    const res = await request(app).get("/api/v1/superadmin/users?roleName=Doctor&page=3&pageSize=20").set("Authorization", superAdmin);
    expect(res.status).toBe(200);
    expect(res.body.data.map((u) => u.UserId)).toEqual(["41", "42", "43", "44", "45"]);
    expect(res.body.meta).toEqual({ total: 45, page: 3, pageSize: 20, totalPages: 3, overallTotal: 45 });
    expect(res.body.message).toBe("45 user(s) found.");
    expect(query.mock.calls[0][1].replacements).not.toHaveProperty("page");
  });

  it("superadmin patients: only the patients on the page get the full-profile lookup", async () => {
    query.mockImplementation(async (sql, { replacements }) =>
      (sql.includes("sp_AdminViewPatientProfile")
        ? rows(30, (i) => ({ PatientId: String(i), UserId: String(100 + i) }))
        : [{ StatusCode: 200, UserId: replacements.userId, FirstName: "p", RelativeName: "R" }]));
    const res = await request(app).get("/api/v1/superadmin/patients?page=2&pageSize=10").set("Authorization", superAdmin);
    expect(res.status).toBe(200);
    expect(res.body.data.map((p) => p.PatientId)).toEqual(["20", "19", "18", "17", "16", "15", "14", "13", "12", "11"]);
    expect(res.body.data[0].RelativeName).toBe("R");
    expect(res.body.meta).toEqual({ total: 30, page: 2, pageSize: 10, totalPages: 3, overallTotal: 30 });
    expect(query).toHaveBeenCalledTimes(11); // 1 list + 10 profiles, not 30
  });

  it.each(["/api/v1/superadmin/patients", "/api/v1/admin-profile/patients"])("%s lists the newest patient first, across pages", async (url) => {
    query.mockImplementation(async (sql) =>
      (sql.includes("sp_AdminViewPatientProfile")
        ? ["2", "10", "1", "41", "9"].map((PatientId) => ({ StatusCode: 200, PatientId, UserId: null }))
        : []));
    const page1 = await request(app).get(`${url}?page=1&pageSize=3`).set("Authorization", superAdmin);
    expect(page1.body.data.map((p) => p.PatientId)).toEqual(["41", "10", "9"]);
    const page2 = await request(app).get(`${url}?page=2&pageSize=3`).set("Authorization", superAdmin);
    expect(page2.body.data.map((p) => p.PatientId)).toEqual(["2", "1"]);
    const all = await request(app).get(url).set("Authorization", superAdmin);
    expect(all.body.data.map((p) => p.PatientId)).toEqual(["41", "10", "9", "2", "1"]);
  });

  it("GET /doctor-profiles lists the newest doctor first, across pages", async () => {
    query.mockResolvedValue(["3", "12", "1", "40", "7"].map((DoctorId) => ({ StatusCode: 200, DoctorId })));
    const page1 = await request(app).get("/api/v1/doctor-profiles?page=1&pageSize=3").set("Authorization", superAdmin);
    expect(page1.body.data.map((d) => d.DoctorId)).toEqual(["40", "12", "7"]);
    const page2 = await request(app).get("/api/v1/doctor-profiles?page=2&pageSize=3").set("Authorization", superAdmin);
    expect(page2.body.data.map((d) => d.DoctorId)).toEqual(["3", "1"]);
  });

  it("GET /superadmin/pharmacists lists the newest pharmacist first, across pages", async () => {
    query.mockResolvedValue(["4", "15", "2", "30", "8"].map((PharmacistId) => ({ StatusCode: 200, PharmacistId })));
    const page1 = await request(app).get("/api/v1/superadmin/pharmacists?page=1&pageSize=3").set("Authorization", superAdmin);
    expect(page1.body.data.map((p) => p.PharmacistId)).toEqual(["30", "15", "8"]);
    const page2 = await request(app).get("/api/v1/superadmin/pharmacists?page=2&pageSize=3").set("Authorization", superAdmin);
    expect(page2.body.data.map((p) => p.PharmacistId)).toEqual(["4", "2"]);
  });

  it("GET /admin-profile/doctors lists the newest doctor first, keeping each doctor's slots together in order", async () => {
    query.mockResolvedValue([
      { StatusCode: 200, id: 2, Day: "Mon" }, { StatusCode: 200, id: 9, Day: "Mon" },
      { StatusCode: 200, id: 2, Day: "Tue" }, { StatusCode: 200, id: 9, Day: "Wed" }, { StatusCode: 200, id: 5, Day: "Fri" },
    ].map((r) => ({ ...r, StartTime: null, EndTime: null })));
    const res = await request(app).get("/api/v1/admin-profile/doctors").set("Authorization", superAdmin);
    expect(res.body.data.map((d) => `${d.id}-${d.Day}`)).toEqual(["9-Mon", "9-Wed", "5-Fri", "2-Mon", "2-Tue"]);
  });

  it.each([
    ["/api/v1/superadmin/users", superAdmin],
    ["/api/v1/superadmin/patients", superAdmin],
    ["/api/v1/admin-profile/patients", superAdmin],
    ["/api/v1/admin-profile/doctors", superAdmin],
    ["/api/v1/doctor-profiles", superAdmin],
    ["/api/v1/superadmin/pharmacists", superAdmin],
    ["/api/v1/superadmin/appointments", superAdmin],
    ["/api/v1/patient-appointments", patient],
    ["/api/v1/patient-documents", patient],
  ])("%s pages and rejects bad page params", async (url, token) => {
    query.mockResolvedValue(rows(3, (i) => ({ id: i, PatientId: String(i), UserId: null, StartTime: null, EndTime: null })));
    const res = await request(app).get(`${url}?page=2&pageSize=2`).set("Authorization", token);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.meta).toMatchObject({ total: 3, page: 2, pageSize: 2, totalPages: 2 });

    for (const bad of ["page=0", "pageSize=101", "page=abc"]) {
      const r = await request(app).get(`${url}?${bad}`).set("Authorization", token);
      expect(r.status).toBe(422);
    }
  });
});

describe("super admin lists search the whole list, not just the current page", () => {
  afterEach(() => jest.restoreAllMocks());
  it.each([
    ["/api/v1/superadmin/users", (i) => ({ UserId: i, Username: `user${i}`, PhoneNumber: `90000${String(i).padStart(5, "0")}` })],
    ["/api/v1/superadmin/pharmacists", (i) => ({ PharmacistId: i, FullName: `Pharma ${i}`, PhoneNumber: `90000${String(i).padStart(5, "0")}` })],
    ["/api/v1/superadmin/appointments", (i) => ({ AppointmentId: i, PatientName: `Patient ${i}`, PatientPhone: `90000${String(i).padStart(5, "0")}` })],
  ])("%s?search= finds a row that sits on page 3", async (url, make) => {
    jest.spyOn(sequelize, "query").mockResolvedValue(rows(25, make));
    const res = await request(app).get(`${url}?search=9000000023&page=1&pageSize=10`).set("Authorization", superAdmin);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.meta).toMatchObject({ total: 1, totalPages: 1, overallTotal: 25 });
  });
});
