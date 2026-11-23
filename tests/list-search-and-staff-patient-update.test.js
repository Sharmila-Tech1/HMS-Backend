const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const app = require("../src/app");

const token = (sub, roleName) => `Bearer ${signToken({ sub, roleName })}`;
const admin = token(2, "Admin");
const superAdmin = token(1, "SuperAdmin");
const doctor = token(3, "Doctor");
const patientTok = token(50, "Patient");

// 25 patients, ids 1..25 (newest first = 25..1). Patient 3 is the only Raghu, deep on page 3 when listed newest-first.
const groups = ["A+", "B+", "O+", "AB-"];
const patients = Array.from({ length: 25 }, (_, i) => {
  const id = i + 1;
  return {
    StatusCode: 200, PatientId: String(id), UserId: String(100 + id), PatientMRN: `MRN-2026-${String(id).padStart(4, "0")}`,
    FirstName: id === 3 ? "Raghu" : `Pat${id}`, LastName: id === 3 ? "Ram" : "Kumar", Phone: id === 3 ? "+919876500003" : `90000000${String(id).padStart(2, "0")}`,
    BloodGroup: groups[i % 4], Gender: id % 2 ? "Male" : "Female", Department: id === 7 ? "Cardiology" : "General Medicine",
    DateOfBirth: new Date(id === 3 ? "1990-01-05T00:00:00Z" : "1980-06-15T00:00:00Z"), PasswordHash: "secrethashvalue",
  };
});
const doctors = [
  { id: 1, DoctorCode: "LH-DOC-01", Specialization: "Cardiology", Phone: "9876543212", Email: "radha@gmail.com", DutyStatus: "On Duty" },
  { id: 2, DoctorCode: "LH-DOC-02", Specialization: "Neurology & Neurosurgery", Phone: "7689765789", Email: "sowmya@gmail.com", DutyStatus: "Off Duty" },
  { id: 3, DoctorCode: "LH-DOC-03", Specialization: "Cardiology", Phone: "8989898989", Email: "ganesh@gmail.com", DutyStatus: "On Duty" },
].map((r) => ({ StatusCode: 200, StartTime: null, EndTime: null, ...r }));

describe("server-side search, filters and paging", () => {
  let query;
  beforeEach(() => {
    query = jest.spyOn(sequelize, "query").mockImplementation(async (sql, { replacements }) => {
      if (sql.includes("sp_AdminViewPatientProfile")) {
        return replacements.id ? patients.filter((p) => p.PatientId === String(replacements.id)) : patients;
      }
      if (sql.includes("usp_DoctorAvailability_AdminView")) return doctors;
      if (sql.includes("sp_Doctor_GetAllDoctors")) return doctors.map(({ id, ...d }) => ({ DoctorId: String(id), ...d }));
      if (sql.includes("sp_GetPatientProfile")) {
        const p = patients.find((x) => x.UserId === String(replacements.userId));
        return [{ StatusCode: 200, UserId: p.UserId, FirstName: p.FirstName, LastName: p.LastName, RelativeName: p.PatientId === "9" ? "Venkat Rao" : "R", Allergies: p.PatientId === "11" ? "penicillin" : null }];
      }
      if (sql.includes("sp_UpdatePatientProfile")) return [{ StatusCode: 200, Message: "Patient profile updated successfully." }];
      return [];
    });
  });
  afterEach(() => jest.restoreAllMocks());
  const get = (url, as = admin) => request(app).get(`/api/v1${url}`).set("Authorization", as);

  describe("GET /admin-profile/patients", () => {
    it("search looks at the WHOLE list, not just the page, and reports totals", async () => {
      const res = await get("/admin-profile/patients?search=raghu&page=1&pageSize=10");
      expect(res.status).toBe(200);
      expect(res.body.data.map((p) => p.PatientId)).toEqual(["3"]);
      expect(res.body.meta).toEqual({ total: 1, page: 1, pageSize: 10, totalPages: 1, overallTotal: 25 });
    });

    it("Admin search and filters include complete-profile fields", async () => {
      const res = await get("/admin-profile/patients?filter[Allergies]=penicillin");
      expect(res.status).toBe(200);
      expect(res.body.data.map((p) => p.PatientId)).toEqual(["11"]);
      expect(res.body.data[0].Allergies).toBe("penicillin");
    });

    it.each([
      ["first name", "raghu", ["3"]],
      ["case-insensitive", "RAGHU", ["3"]],
      ["first + last name together", "raghu ram", ["3"]],
      ["last name, any order", "ram raghu", ["3"]],
      ["MRN", "MRN-2026-0003", ["3"]],
      ["phone with +91", "+919876500003", ["3"]],
      ["phone without +91", "9876500003", ["3"]],
      ["phone typed with spaces", "+91 98765 00003", ["3"]],
      ["date of birth", "1990-01-05", ["3"]],
      ["department", "cardiology", ["7"]],
      ["nothing matches", "zzzz", []],
    ])("search by %s", async (_, search, ids) => {
      const res = await get(`/admin-profile/patients?search=${encodeURIComponent(search)}`);
      expect(res.body.data.map((p) => p.PatientId)).toEqual(ids);
      expect(res.body.meta.total).toBe(ids.length);
    });

    it("never searches password/hash columns", async () => {
      expect((await get("/admin-profile/patients?search=secrethashvalue")).body.meta.total).toBe(0);
    });

    it("filter[BloodGroup]=B+ (sent as %2B) is exact, case-insensitive on the column name, and pages after filtering", async () => {
      const all = await get(`/admin-profile/patients?filter[BloodGroup]=${encodeURIComponent("B+")}`);
      expect(all.body.meta.total).toBe(6); // ids 2,6,10,14,18,22
      expect(all.body.data.every((p) => p.BloodGroup === "B+")).toBe(true);
      const p2 = await get(`/admin-profile/patients?filter[bloodgroup]=${encodeURIComponent("b+")}&page=2&pageSize=4`);
      expect(p2.body.data.map((p) => p.PatientId)).toEqual(["6", "2"]); // newest first, page 2 of 2
      expect(p2.body.meta).toEqual({ total: 6, page: 2, pageSize: 4, totalPages: 2, overallTotal: 25 });
    });

    it("search + filters + paging combine; an empty filter means All", async () => {
      const res = await get(`/admin-profile/patients?search=kumar&filter[Gender]=Female&filter[BloodGroup]=&page=1&pageSize=5`);
      expect(res.body.data).toHaveLength(5);
      expect(res.body.data.every((p) => p.Gender === "Female")).toBe(true);
      expect(res.body.meta.total).toBe(12);
      expect(res.body.meta.totalPages).toBe(3);
    });

    it("an unknown filter column is a 400 that lists the real columns (and hides the hash column)", async () => {
      const res = await get("/admin-profile/patients?filter[Bloodgrp]=A%2B");
      expect(res.status).toBe(400);
      expect(res.body.message).toContain("Available columns:");
      expect(res.body.message).toContain("BloodGroup");
      expect(res.body.message).not.toContain("PasswordHash");
    });

    it("without any params: 10 per page (page 1, newest first), like the SuperAdmin lists", async () => {
      const res = await get("/admin-profile/patients");
      expect(res.body.data).toHaveLength(10);
      expect(res.body.data[0].PatientId).toBe("25");
      expect(res.body.meta).toEqual({ total: 25, page: 1, pageSize: 10, totalPages: 3, overallTotal: 25 });
      expect((await get("/admin-profile/doctors")).body.meta).toMatchObject({ page: 1, pageSize: 10 });
    });

    it("search without page params still looks at ALL patients, not just the first 10", async () => {
      const res = await get("/admin-profile/patients?search=raghu"); // patient 3 is the 23rd newest: page 3 without search
      expect(res.body.data.map((p) => p.PatientId)).toEqual(["3"]);
      expect(res.body.meta).toMatchObject({ total: 1, page: 1, pageSize: 10, totalPages: 1, overallTotal: 25 });
    });

    it("rejects bad query input", async () => {
      for (const bad of [`search=${"x".repeat(101)}`, "filter[a][b]=1", "page=0", "pageSize=101"]) {
        expect([bad.slice(0, 20), (await get(`/admin-profile/patients?${bad}`)).status]).toEqual([bad.slice(0, 20), 422]);
      }
    });
  });

  describe("doctor lists", () => {
    it("GET /admin-profile/doctors: search + specialty filter + paging", async () => {
      const s = await get("/admin-profile/doctors?search=sowmya");
      expect(s.body.data.map((d) => d.id)).toEqual([2]);
      const f = await get("/admin-profile/doctors?filter[Specialization]=Cardiology&filter[DutyStatus]=On%20Duty&page=1&pageSize=1");
      expect(f.body.data.map((d) => d.id)).toEqual([3]); // newest cardiologist first
      expect(f.body.meta).toEqual({ total: 2, page: 1, pageSize: 1, totalPages: 2, overallTotal: 3 });
      expect((await get("/admin-profile/doctors?search=9876543212")).body.data.map((d) => d.id)).toEqual([1]);
      expect((await get("/admin-profile/doctors?search=neuro")).body.data.map((d) => d.id)).toEqual([2]);
    });

    it("GET /doctor-profiles (Admin and SuperAdmin) searches too", async () => {
      const res = await get("/doctor-profiles?search=LH-DOC-03&page=1&pageSize=10", superAdmin);
      expect(res.body.data.map((d) => d.DoctorId)).toEqual(["3"]);
      expect(res.body.meta).toEqual({ total: 1, page: 1, pageSize: 10, totalPages: 1, overallTotal: 3 });
      const adminRes = await get("/doctor-profiles?search=LH-DOC-03&page=1&pageSize=10", admin);
      expect(adminRes.status).toBe(200);
      expect(adminRes.body.data.map((d) => d.DoctorId)).toEqual(["3"]);
    });
  });

  describe("GET /superadmin/patients (complete profile, now Admin too)", () => {
    const profileCalls = () => query.mock.calls.filter(([sql]) => sql.includes("sp_GetPatientProfile")).length;

    it("without search only the page is enriched with the full profile", async () => {
      const res = await get("/superadmin/patients?page=1&pageSize=5", admin);
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(5);
      expect(res.body.data[0].RelativeName).toBe("R");
      expect(profileCalls()).toBe(5);
    });

    it("search sees full-profile fields (relative name, allergies) across every patient", async () => {
      const a = await get("/superadmin/patients?search=venkat", admin);
      expect(a.body.data.map((p) => p.PatientId)).toEqual(["9"]);
      expect(a.body.meta).toMatchObject({ total: 1, overallTotal: 25 });
      expect(profileCalls()).toBe(25); // every patient had to be enriched for the search to see these fields
      const b = await get("/superadmin/patients?search=penicillin", superAdmin);
      expect(b.body.data.map((p) => p.PatientId)).toEqual(["11"]);
    });

    it("Doctor and Patient tokens are still refused", async () => {
      expect((await get("/superadmin/patients", doctor)).status).toBe(403);
      expect((await get("/superadmin/patients", patientTok)).status).toBe(403);
    });
  });

  describe("PUT /admin-profile/patients/:key (staff edit a patient)", () => {
    const form = {
      firstName: "Raghu", lastName: "Ram Kumar", phone: "9876500003", email: "RAGHU@gmail.com", gender: "Male", dateOfBirth: "1990-01-05",
      bloodGroup: "O+", address: "12 MG Road, Hyderabad", height: 172, weight: 70, allergies: null,
      relativeName: "Sita", relativeRelationship: "Spouse", relativePhone: "9876511111",
    };
    const put = (key, body, as = admin) => request(app).put(`/api/v1/admin-profile/patients/${key}`).set("Authorization", as).send(body);

    it.each([["Admin", admin, 2], ["SuperAdmin", superAdmin, 1]])("%s updates the PATIENT's profile (their UserId, not the caller's)", async (_, as, callerId) => {
      const res = await put("3", form, as);
      expect(res.status).toBe(200);
      expect(res.body.message).toBe("Patient profile updated successfully.");
      const [lookup, update] = query.mock.calls;
      expect(lookup[0]).toContain("sp_AdminViewPatientProfile");
      expect(lookup[1].replacements).toEqual({ adminUserId: callerId, id: 3 });
      expect(update[0]).toContain("EXEC dbo.sp_UpdatePatientProfile @UserId = :userId");
      expect(update[1].replacements).toMatchObject({
        userId: "103", firstName: "Raghu", lastName: "Ram Kumar", email: "raghu@gmail.com", dateOfBirth: "1990-01-05",
        bloodGroup: "O+", relativeName: "Sita", relativePhone: "9876511111", allergies: null,
      });
      expect(query).toHaveBeenCalledTimes(2);
    });

    it("a guest patient (no login account) can't be edited", async () => {
      query.mockImplementation(async (sql) => (sql.includes("sp_AdminViewPatientProfile") ? [{ StatusCode: 200, PatientId: "40", UserId: null }] : []));
      const res = await put("40", form);
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/no login account/);
      expect(query).toHaveBeenCalledTimes(1); // lookup only, no update
    });

    it("unknown patient -> 404; the procedure's own error passes through (e.g. email taken)", async () => {
      expect((await put("999", form)).status).toBe(404);
      query.mockImplementation(async (sql) => (sql.includes("sp_AdminViewPatientProfile") ? [patients[2]] : [{ StatusCode: 409, Message: "Email already in use." }]));
      const dup = await put("3", form);
      expect([dup.status, dup.body.message]).toEqual([409, "Email already in use."]);
    });

    it("validates the form before touching the database", async () => {
      const { firstName, gender, ...rest } = form;
      const res = await put("3", { ...rest, bloodGroup: "Z+" });
      expect(res.status).toBe(422);
      expect(res.body.errors.map((e) => e.field).sort()).toEqual(["bloodGroup", "firstName", "gender"]);
      expect((await put("ab", form)).status).toBe(422); // bad :key
      expect(query).not.toHaveBeenCalled();
    });

    it("only Admin and SuperAdmin; username works as the :key", async () => {
      expect((await request(app).put("/api/v1/admin-profile/patients/3").send(form)).status).toBe(401);
      expect((await put("3", form, doctor)).status).toBe(403);
      expect((await put("3", form, patientTok)).status).toBe(403);
      expect(query).not.toHaveBeenCalled();
      query.mockImplementation(async (sql) => (sql.includes("sp_AdminViewPatientProfile") ? [{ ...patients[2], Username: "raghu01" }] : [{ StatusCode: 200, Message: "ok" }]));
      expect((await put("raghu01", form)).status).toBe(200);
    });
  });

  it("Admin can still register a patient (POST /patient-auth/register accepts an Admin token)", async () => {
    query.mockResolvedValue([{ StatusCode: 201, UserId: "60", PatientId: "30", Message: "Patient registered successfully." }]);
    const res = await request(app).post("/api/v1/patient-auth/register").set("Authorization", admin).send({
      username: "newpat", password: "Newpat@123", email: "n@x.com", firstName: "New", lastName: "Pat", gender: "Male", dateOfBirth: "2000-01-01",
      phone: "9999999999", address: "Somewhere 1", relativeName: "A", relativeRelationship: "Friend", relativePhone: "8888888888",
    });
    expect(res.status).toBe(201);
  });
});
