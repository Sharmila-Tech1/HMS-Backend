const fs = require("fs");
const path = require("path");
const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const app = require("../src/app");

const token = (sub, roleName) => `Bearer ${signToken({ sub, roleName })}`;
const superAdmin = token(1, "SuperAdmin");
const admin = token(2, "Admin");
const doctor = token(70, "Doctor");
const patient = token(40, "Patient");
const DIR = path.resolve(__dirname, "../uploads/doctors");
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32)]);
const thrown = (number, message) => Object.assign(new Error(message), { original: { number, message } });
const upload = (buffer, { auth = superAdmin, field = "photo", name = "me.png", key = 7 } = {}) =>
  request(app).put(`/api/v1/doctor-profiles/${key}/photo`).set("Authorization", auth).attach(field, buffer, name);
const files = () => (fs.existsSync(DIR) ? fs.readdirSync(DIR) : []);

describe("doctor profile picture", () => {
  let query;
  let current;
  beforeEach(() => {
    fs.rmSync(DIR, { recursive: true, force: true });
    current = null;
    query = jest.spyOn(sequelize, "query").mockImplementation(async (sql, opts) => {
      if (/usp_Doctor_GetAllDoctors/.test(sql)) return [{ DoctorId: 7, FirstName: "Ravi", ProfileImage: current }];
      // the real usp_Doctor_GetProfile refuses Admin ("Access denied."), so an Admin upload must never call it
      if (/usp_Doctor_GetProfile\b/.test(sql) && opts?.replacements?.loggedInUserId === 2) throw thrown(56010, "Access denied.");
      return /usp_Doctor_GetProfile/.test(sql) ? [{ DoctorId: 7, UserId: 70, FirstName: "Ravi", ProfileImage: current }] : [{ StatusCode: 200 }];
    });
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(() => fs.rmSync(DIR, { recursive: true, force: true }));
  const setCall = () => query.mock.calls.find(([sql]) => /usp_Doctor_SetProfileImage/.test(sql));

  it("saves the picture and answers with DoctorId + ProfileImageUrl", async () => {
    const res = await upload(png);
    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Profile picture saved.");
    expect(res.body.data).toEqual({ DoctorId: 7, ProfileImageUrl: expect.stringMatching(/^\/uploads\/doctors\/7-\d+\.png$/) });
    expect(files()).toEqual([path.basename(res.body.data.ProfileImageUrl)]);
    expect(setCall()[1].replacements).toEqual({ loggedInUserId: 1, doctorId: 7, profileImage: res.body.data.ProfileImageUrl });

    const img = await request(app).get(res.body.data.ProfileImageUrl);
    expect(img.status).toBe(200);
    expect(img.headers["cross-origin-resource-policy"]).toBe("cross-origin");
  });

  it("replacing the picture removes the old file", async () => {
    current = (await upload(png)).body.data.ProfileImageUrl;
    await new Promise((r) => setTimeout(r, 5)); // a new millisecond = a new file name
    const res = await upload(jpg, { name: "new.jpg" });
    expect(res.status).toBe(200);
    expect(files()).toEqual([path.basename(res.body.data.ProfileImageUrl)]);
    expect(res.body.data.ProfileImageUrl).toMatch(/\.jpg$/);
  });

  it("Admin: any doctor. Doctor: only their own DoctorId", async () => {
    const byAdmin = await upload(png, { auth: admin });
    expect([byAdmin.status, byAdmin.body.data.ProfileImageUrl]).toEqual([200, expect.stringMatching(/^\/uploads\/doctors\/7-\d+\.png$/)]);
    expect(setCall()[1].replacements).toMatchObject({ loggedInUserId: 2, doctorId: 7 });
    expect((await upload(png, { auth: admin, key: 999 })).status).toBe(404); // not in the list
    query.mockClear();
    const own = await upload(png, { auth: doctor, key: 7 });
    expect(own.status).toBe(200);
    expect(query.mock.calls[0][0]).toContain("usp_Doctor_GetProfileByUserId");
    expect(setCall()[1].replacements).toMatchObject({ loggedInUserId: 70, doctorId: 7 });
    query.mockClear();
    const other = await upload(png, { auth: doctor, key: 8 });
    expect([other.status, other.body.message]).toEqual([403, "You can change only your own profile picture."]);
    expect(setCall()).toBeUndefined();
  });

  it("keeps no file when the database refuses it", async () => {
    query.mockImplementation(async (sql) => {
      if (/usp_Doctor_GetProfile/.test(sql)) return [{ DoctorId: 7, ProfileImage: null }];
      throw thrown(56010, "Access denied.");
    });
    expect((await upload(png)).status).toBe(403);
    expect(files()).toEqual([]);
  });

  it("errors match the shared contract", async () => {
    expect((await upload(Buffer.from("plain text pretending to be a picture"), { name: "x.png" })).status).toBe(400); // not an image
    expect((await upload(png, { field: "image" })).status).toBe(400); // wrong field name
    expect((await request(app).put("/api/v1/doctor-profiles/7/photo").set("Authorization", superAdmin)).status).toBe(400); // no file
    expect((await upload(Buffer.concat([png, Buffer.alloc(5 * 1024 * 1024)]))).status).toBe(413);
    expect((await upload(png, { auth: patient })).status).toBe(403);
    expect((await request(app).put("/api/v1/doctor-profiles/7/photo").attach("photo", png, "a.png")).status).toBe(401);
    expect(query).not.toHaveBeenCalled();
    query.mockResolvedValue([]); // unknown doctor
    expect((await upload(png, { key: 999 })).status).toBe(404);
    expect(files()).toEqual([]);
  });

  it("accepts pictures up to 5 MB", async () => {
    expect((await upload(Buffer.concat([png, Buffer.alloc(4 * 1024 * 1024)]))).status).toBe(200);
  });

  it("GET APIs return ProfileImageUrl (null without a picture)", async () => {
    query.mockResolvedValue([{ DoctorId: 7, FirstName: "Ravi", ProfileImage: "/uploads/doctors/7-1.png" }]);
    const one = await request(app).get("/api/v1/doctor-profiles/7").set("Authorization", superAdmin);
    expect(one.body.data.ProfileImageUrl).toBe("/uploads/doctors/7-1.png");
    query.mockResolvedValue([{ doctorId: "7", firstName: "Ravi", profileImage: "/uploads/doctors/7-2.png" }]); // camelCase procedure
    expect((await request(app).get("/api/v1/doctor-profiles").set("Authorization", superAdmin)).body.data[0].ProfileImageUrl).toBe("/uploads/doctors/7-2.png");
    query.mockResolvedValue([{ DoctorId: 7, FirstName: "Ravi" }]);
    const own = await request(app).get("/api/v1/doctor-profile").set("Authorization", doctor);
    expect(own.body.data.ProfileImageUrl).toBeNull();
  });

  it("landing page doctors include experience, qualification and picture", async () => {
    query.mockResolvedValue([{ DoctorId: 55, FirstName: "Koushik", LastName: "Maddi", DepartmentId: 7, DepartmentName: "General Medicine",
      ConsultationFee: 700, YearsOfExperience: 12, Qualification: "MD", ProfileImage: "/uploads/doctors/55-1.jpg" }]);
    const res = await request(app).get("/api/v1/patient-appointments/landing-doctors");
    expect(res.status).toBe(200);
    expect(res.body.data[0]).toMatchObject({ DoctorId: 55, YearsOfExperience: 12, Qualification: "MD", ProfileImageUrl: "/uploads/doctors/55-1.jpg" });
  });

  it("serves nothing else from uploads", async () => {
    expect((await request(app).get("/uploads/patients/1/x.pdf")).status).toBe(404);
    expect([403, 404]).toContain((await request(app).get("/uploads/doctors/../../.env")).status);
  });
});
