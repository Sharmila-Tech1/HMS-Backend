const fs = require("fs");
const request = require("supertest");
const { sequelize } = require("../src/config/database");
const { signToken } = require("../src/utils/jwt");
const app = require("../src/app");

const patientToken = `Bearer ${signToken({ sub: 8, roleName: "Patient" })}`;
const doctorToken = `Bearer ${signToken({ sub: 3, roleName: "Doctor" })}`;

let query;
beforeEach(() => { query = jest.spyOn(sequelize, "query"); });
afterEach(() => jest.restoreAllMocks());

// Booking checks the doctor's slots first (usp_DoctorAvailability_GetSlots), then books.
const SLOTS = [{ SlotTime: "10:30", SlotStatus: "Available" }, { SlotTime: "10:45", SlotStatus: "Booked" }];
const withSlots = (query, bookingRows) => query.mockImplementation(async (sql) => (sql.includes("GetSlots") ? SLOTS : bookingRows));

describe("/api/v1/patient-appointments", () => {
  const booking = { doctorId: 1, appointmentDateTime: "2027-03-16T10:30", reason: "Fever", departmentId: 1 }; // departmentId sent: no doctor-list lookup

  it("books for the token's patient, ignoring any userId in the body", async () => {
    withSlots(query, [{ StatusCode: 201, AppointmentId: "7", Message: "Appointment booked successfully." }]);
    const res = await request(app).post("/api/v1/patient-appointments").set("Authorization", patientToken).send({ ...booking, userId: 99 });
    expect(res.status).toBe(201);
    expect(res.body.data.AppointmentId).toBe("7");
    expect(query.mock.calls[0][0]).toContain("GetSlots");
    expect(query.mock.calls[1][0]).toContain("EXEC dbo.sp_BookAppointment @UserId = :userId");
    expect(query.mock.calls[1][1].replacements).toEqual({ userId: 8, doctorId: 1, appointmentDateTime: "2027-03-16T10:30:00", appointmentType: "OPD", reason: "Fever", departmentId: 1 });
  });

  it("sends the chosen appointmentType and rejects one the table does not allow", async () => {
    withSlots(query, [{ StatusCode: 201, AppointmentId: "8" }]);
    const ok = await request(app).post("/api/v1/patient-appointments").set("Authorization", patientToken).send({ ...booking, appointmentType: "Follow Up" });
    expect(ok.status).toBe(201);
    expect(query.mock.calls[1][1].replacements.appointmentType).toBe("Follow Up");
    const bad = await request(app).post("/api/v1/patient-appointments").set("Authorization", patientToken).send({ ...booking, appointmentType: "Surgery" });
    expect(bad.status).toBe(422);
  });

  it("passes the SP's 409 (slot taken) through", async () => {
    withSlots(query, [{ StatusCode: 409, Message: "This time slot is already booked. Please choose another." }]);
    const res = await request(app).post("/api/v1/patient-appointments").set("Authorization", patientToken).send(booking);
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/already booked/);
  });

  it("refuses a booked slot or a time that is not a slot, without calling the booking SP", async () => {
    withSlots(query, [{ StatusCode: 201 }]);
    const taken = await request(app).post("/api/v1/patient-appointments").set("Authorization", patientToken).send({ ...booking, appointmentDateTime: "2027-03-16T10:45" });
    const off = await request(app).post("/api/v1/patient-appointments").set("Authorization", patientToken).send({ ...booking, appointmentDateTime: "2027-03-16T10:40" });
    expect([taken.status, off.status]).toEqual([409, 409]);
    expect(query.mock.calls.every(([sql]) => sql.includes("GetSlots"))).toBe(true);
  });

  it("rejects a malformed date-time before calling the database", async () => {
    const res = await request(app).post("/api/v1/patient-appointments").set("Authorization", patientToken).send({ ...booking, appointmentDateTime: "15-01-2030 10:30" });
    expect(res.status).toBe(422);
    expect(query).not.toHaveBeenCalled();
  });

  it("lists the patient's appointments, empty list is 200", async () => {
    query.mockResolvedValue([]);
    const res = await request(app).get("/api/v1/patient-appointments").set("Authorization", patientToken);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([]);
    expect(query.mock.calls[0][1].replacements).toEqual({ userId: 8 });
  });

  it("cancels by id", async () => {
    query.mockResolvedValue([{ StatusCode: 200, AppointmentId: 7, Status: "Cancelled", Message: "Appointment cancelled successfully." }]);
    const res = await request(app).patch("/api/v1/patient-appointments/7/cancel").set("Authorization", patientToken).send();
    expect(res.status).toBe(200);
    expect(query.mock.calls[0][1].replacements).toEqual({ userId: 8, appointmentId: 7 });
  });

  it("rejects non-patient tokens", async () => {
    const res = await request(app).get("/api/v1/patient-appointments").set("Authorization", doctorToken);
    expect(res.status).toBe(403);
  });
});

describe("/api/v1/patient-documents", () => {
  const pdf = Buffer.from("%PDF-1.4 test");
  const upload = (fileName = "cbc report.pdf", content = pdf) => request(app).post("/api/v1/patient-documents").set("Authorization", patientToken)
    .field("documentName", "CBC report").field("documentType", "Report").attach("file", content, fileName);

  it("saves the file, stores its path via the SP, and the download returns the same bytes", async () => {
    query.mockResolvedValueOnce([{ StatusCode: 201, DocumentId: "4", Message: "Document uploaded successfully." }]);
    const res = await upload();
    expect(res.status).toBe(201);

    const { filePath, fileName, fileType, documentSource, documentName } = query.mock.calls[0][1].replacements;
    expect(query.mock.calls[0][0]).toContain("@DocumentName = :documentName, @DocumentSource = :documentSource");
    expect({ fileName, fileType, documentSource, documentName }).toEqual({ fileName: "cbc_report.pdf", fileType: "application/pdf", documentSource: "Present", documentName: "CBC report" });
    expect(filePath).toMatch(/^patients\/8\/\d+-\w+-cbc_report\.pdf$/);

    query.mockResolvedValueOnce([{ StatusCode: 200, DocumentId: "4", FileName: fileName, FilePath: filePath }]);
    const dl = await request(app).get("/api/v1/patient-documents/4/download").set("Authorization", patientToken).buffer();
    expect(dl.status).toBe(200);
    expect(dl.headers["content-disposition"]).toContain("attachment");
    expect(Buffer.from(dl.body).equals(pdf)).toBe(true);

    fs.rmSync(require("path").resolve(__dirname, "../uploads", filePath));
  });

  it("deletes the saved file when the SP refuses the upload", async () => {
    query.mockResolvedValue([{ StatusCode: 404, Message: "Patient profile not found. Create your profile first." }]);
    const res = await upload();
    expect(res.status).toBe(404);
    expect(fs.existsSync(require("path").resolve(__dirname, "../uploads", query.mock.calls[0][1].replacements.filePath))).toBe(false);
  });

  it("rejects a disallowed type, a missing file and an oversized file before touching disk or database", async () => {
    expect((await upload("evil.html")).status).toBe(422);
    const noFile = await request(app).post("/api/v1/patient-documents").set("Authorization", patientToken)
      .field("documentName", "x").field("documentType", "Report");
    expect(noFile.status).toBe(422);
    expect(noFile.body.message).toMatch(/field named "file"/);
    expect((await upload("big.pdf", Buffer.alloc(5 * 1024 * 1024 + 1))).status).toBe(413);
    const badType = await request(app).post("/api/v1/patient-documents").set("Authorization", patientToken)
      .field("documentName", "x").field("documentType", "Lab Report").attach("file", pdf, "a.pdf");
    expect(badType.status).toBe(422);
    expect(badType.body.errors[0].message).toContain("Clinical, Surgical, Prescription, Report");
    expect(query).not.toHaveBeenCalled();
  });

  it("hides the server file path in the list", async () => {
    query.mockResolvedValue([{ StatusCode: 200, DocumentId: "4", FileName: "a.pdf", FilePath: "patients/8/a.pdf" }]);
    const res = await request(app).get("/api/v1/patient-documents").set("Authorization", patientToken);
    expect(res.body.data).toEqual([{ DocumentId: "4", FileName: "a.pdf" }]);
  });

  it("hides the server file path in metadata, 404s someone else's document", async () => {
    query.mockResolvedValueOnce([{ StatusCode: 200, DocumentId: "4", FileName: "a.pdf", FilePath: "patients/8/a.pdf" }]);
    const res = await request(app).get("/api/v1/patient-documents/4").set("Authorization", patientToken);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ DocumentId: "4", FileName: "a.pdf" });

    query.mockResolvedValueOnce([{ StatusCode: 404, Message: "Document not found." }]);
    expect((await request(app).get("/api/v1/patient-documents/99").set("Authorization", patientToken)).status).toBe(404);
  });

  it("refuses a stored path that escapes the uploads folder", async () => {
    query.mockResolvedValue([{ StatusCode: 200, DocumentId: "4", FileName: "x", FilePath: "../.env" }]);
    const res = await request(app).get("/api/v1/patient-documents/4/download").set("Authorization", patientToken);
    expect(res.status).toBe(404);
  });
});

describe("POST /api/v1/patient-appointments/book-from-landing (public)", () => {
  const url = "/api/v1/patient-appointments/book-from-landing";
  const form = {
    fullName: "Daniel Kumar", email: "Daniel@Gmail.com", phone: "8989898989", dateOfBirth: "1990-01-01",
    gender: "Male", doctorId: 4, appointmentDateTime: "2027-03-16T10:30", reason: "Headache", departmentId: 3,
  };

  it("books without a token, sending every SP parameter", async () => {
    query.mockResolvedValue([{ StatusCode: 201, AppointmentId: "12", Message: "Appointment booked successfully." }]);
    const res = await request(app).post(url).send({ ...form, userId: 99 });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ success: true, message: "Appointment booked successfully.", data: { AppointmentId: "12" } });
    const [sql, { replacements }] = query.mock.calls[0];
    expect(sql).toMatch(/^EXEC dbo\.sp_BookAppointmentFromLandingPage /);
    expect([...sql.matchAll(/@(\w+)\s*=/g)].map((m) => m[1]))
      .toEqual(["FullName", "Email", "Phone", "DateOfBirth", "Gender", "DoctorId", "AppointmentDateTime", "Reason", "DepartmentId"]);
    expect(replacements).toEqual({ ...form, email: "daniel@gmail.com", appointmentDateTime: "2027-03-16T10:30:00" });
  });


  it("email is optional (sent as null)", async () => {
    query.mockResolvedValue([{ StatusCode: 201, AppointmentId: "14" }]);
    const { email, ...noEmail } = form;
    expect((await request(app).post(url).send(noEmail)).status).toBe(201);
    expect(query.mock.calls[0][1].replacements.email).toBeNull();
  });

  it("reason is optional (sent as null)", async () => {
    query.mockResolvedValue([{ StatusCode: 201, AppointmentId: "13" }]);
    const { reason, ...noReason } = form;
    expect((await request(app).post(url).send(noReason)).status).toBe(201);
    expect(query.mock.calls[0][1].replacements.reason).toBeNull();
  });

  it("passes the procedure's errors through (slot taken, unknown doctor)", async () => {
    query.mockResolvedValueOnce([{ StatusCode: 409, Message: "This time slot is already booked." }]);
    expect((await request(app).post(url).send(form)).status).toBe(409);
    query.mockRejectedValueOnce(Object.assign(new Error("x"), { original: { number: 50000, message: "Doctor not found." } }));
    const res = await request(app).post(url).send(form);
    expect(res.status).toBe(404);
    expect(res.body.message).toBe("Doctor not found.");
  });

  it("validates every field before touching the database", async () => {
    const res = await request(app).post(url).send({ email: "not-an-email", gender: "M", dateOfBirth: "2999-01-01", appointmentDateTime: "15-01-2030" });
    expect(res.status).toBe(422);
    expect(res.body.errors.map((e) => e.field).sort())
      .toEqual(["appointmentDateTime", "dateOfBirth", "doctorId", "email", "fullName", "gender", "phone"]);
    expect(query).not.toHaveBeenCalled();
  });

  it("does not open the other patient routes to the public", async () => {
    expect((await request(app).get("/api/v1/patient-appointments")).status).toBe(401);
    expect((await request(app).post("/api/v1/patient-appointments").send(form)).status).toBe(401);
  });
});
