const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const app = require("../src/app");

const superAdmin = `Bearer ${signToken({ sub: 1, roleName: "SuperAdmin" })}`;
const admin = `Bearer ${signToken({ sub: 2, roleName: "Admin" })}`;
const many = (n, make) => Array.from({ length: n }, (_, i) => ({ StatusCode: 200, ...make(i + 1) }));

// Each procedure returns 25 rows; the "Ravi" row is #23, i.e. on page 3 of its own list.
const bySp = {
  sp_SuperAdmin_GetUsers: many(25, (i) => ({ UserId: i, Username: i === 23 ? "ravi.k" : `user${i}`, Email: `u${i}@x.com` })),
  sp_AdminViewPatientProfile: many(25, (i) => ({ PatientId: i, FullName: i === 23 ? "Ravi Kumar" : `Patient ${i}`, PhoneNumber: `90000${i}` })),
  sp_Doctor_GetAllDoctors: many(25, (i) => ({ DoctorId: i, FullName: `Doctor ${i}` })),
  sp_SuperAdmin_GetPharmacists: many(25, (i) => ({ PharmacistId: i, FullName: `Pharma ${i}` })),
  sp_SuperAdmin_GetAppointments: many(25, (i) => ({ AppointmentId: i, PatientName: i === 23 ? "Ravi Kumar" : `Patient ${i}`, DoctorName: `Doctor ${i}` })),
};

describe("GET /api/v1/superadmin/search", () => {
  beforeEach(() => {
    jest.spyOn(sequelize, "query").mockImplementation(async (sql) => {
      const sp = Object.keys(bySp).find((name) => sql.includes(name));
      if (!sp) throw new Error(`unexpected query: ${sql}`);
      return bySp[sp];
    });
  });
  afterEach(() => jest.restoreAllMocks());

  it("searches every list in one call, over all rows, each paged on its own", async () => {
    const res = await request(app).get("/api/v1/superadmin/search?search=ravi&page=1&pageSize=10").set("Authorization", superAdmin);
    expect(res.status).toBe(200);
    const { users, patients, doctors, pharmacists, appointments } = res.body.data;
    expect(users.data.map((r) => r.UserId)).toEqual([23]);
    expect(patients.data.map((r) => r.PatientId)).toEqual([23]);
    expect(appointments.data.map((r) => r.AppointmentId)).toEqual([23]);
    expect(doctors.data).toEqual([]);
    expect(pharmacists.data).toEqual([]);
    expect(users.meta).toMatchObject({ total: 1, page: 1, totalPages: 1, overallTotal: 25 });
    expect(res.body.message).toBe("3 result(s) found.");
  });

  it("without search returns page 1 of each list", async () => {
    const res = await request(app).get("/api/v1/superadmin/search?pageSize=5").set("Authorization", superAdmin);
    expect(res.status).toBe(200);
    for (const section of Object.values(res.body.data)) {
      expect(section.data).toHaveLength(5);
      expect(section.meta).toMatchObject({ total: 25, totalPages: 5 });
    }
  });

  it("is SuperAdmin only", async () => {
    expect((await request(app).get("/api/v1/superadmin/search?search=ravi").set("Authorization", admin)).status).toBe(403);
    expect((await request(app).get("/api/v1/superadmin/search?search=ravi")).status).toBe(401);
  });
});
