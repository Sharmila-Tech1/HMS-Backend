const { runSp } = require("../../utils/sp");
const { ApiError } = require("../../middleware/error.middleware");
const config = require("../../config/env");
const availability = require("../doctor-availability/doctor-availability.service");
const doctorProfiles = require("../doctor-profiles/doctor-profile.service");

// The HIMS procedures, used as they are, keyed by the signed-in patient's user id:
//   sp_BookAppointment @UserId, @DoctorId, @AppointmentDateTime, @AppointmentType, @Reason
//   sp_GetPatientAppointments @UserId
//   sp_CancelAppointment @UserId, @AppointmentId
const first = async (promise) => (await promise)[0];

// The booking procedures require @DepartmentId. When the screen doesn't send one, use the chosen doctor's own department
// (read from the doctor list as askerId, a staff user). If it can't be found it stays null and the procedure says so.
async function departmentFor(doctorId, departmentId, askerId) {
  if (departmentId || !askerId) return departmentId ?? null;
  try {
    const doctor = (await doctorProfiles.list(askerId)).find((d) => String(doctorProfiles.patientView(d).DoctorId) === String(doctorId));
    return (doctor && doctorProfiles.patientView(doctor).DepartmentId) ?? null;
  } catch {
    return null;
  }
}

// Same rule as the landing page: the time must be a free slot in the doctor's schedule (DoctorAvailability).
// 404 if the doctor doesn't work that day; 409 if the time isn't on a slot boundary or is already booked.
async function assertSlotAvailable(doctorId, appointmentDateTime, messages = {}) {
  const [date, time] = [appointmentDateTime.slice(0, 10), appointmentDateTime.slice(11, 16)];
  const notSlot = messages.notSlot || "That time is not a bookable slot for this doctor. Pick one from the slots list.";
  let slots;
  try {
    slots = await availability.slots(doctorId, date);
  } catch (e) {
    // The slots procedure answers 404 when the doctor doesn't work that day; callers that want a 409 for it pass messages.notSlot.
    if (e.status === 404 && messages.notSlot) throw new ApiError(409, notSlot);
    throw e;
  }
  const slot = slots.find((s) => s.SlotTime === time);
  if (!slot) throw new ApiError(409, notSlot);
  if (slot.SlotStatus !== "Available") throw new ApiError(409, messages.booked || "That slot is already booked. Pick another slot.");
}

async function book(userId, { doctorId, appointmentDateTime, appointmentType, reason, departmentId = null }, askerId = config.serviceUserId) {
  departmentId = await departmentFor(doctorId, departmentId, askerId);
  await assertSlotAvailable(doctorId, appointmentDateTime);
  return first(runSp(
    "EXEC dbo.sp_BookAppointment @UserId = :userId, @DoctorId = :doctorId, @AppointmentDateTime = :appointmentDateTime, @AppointmentType = :appointmentType, @Reason = :reason, @DepartmentId = :departmentId",
    { userId, doctorId, appointmentDateTime, appointmentType, reason, departmentId }
  ));
}

function list(userId) {
  return runSp("EXEC dbo.sp_GetPatientAppointments @UserId = :userId", { userId });
}

function cancel(userId, appointmentId) {
  return first(runSp("EXEC dbo.sp_CancelAppointment @UserId = :userId, @AppointmentId = :appointmentId", { userId, appointmentId }));
}

// Public booking from the landing page: no account needed. The procedure finds the patient by email, or phone + date of birth, or creates one, and checks the doctor's working days and OPD hours.
async function bookFromLandingPage({ fullName, email, phone, dateOfBirth, gender, doctorId, appointmentDateTime, reason, departmentId = null }) {
  departmentId = await departmentFor(doctorId, departmentId, config.serviceUserId);
  return first(runSp(
    "EXEC dbo.sp_BookAppointmentFromLandingPage @FullName = :fullName, @Email = :email, @Phone = :phone, @DateOfBirth = :dateOfBirth, @Gender = :gender, @DoctorId = :doctorId, @AppointmentDateTime = :appointmentDateTime, @Reason = :reason, @DepartmentId = :departmentId",
    { fullName, email, phone, dateOfBirth, gender, doctorId, appointmentDateTime, reason, departmentId }
  ));
}

// sp_GetPatientAppointments may not return DoctorId; fall back to matching the appointment's DoctorName against the doctor list.
// ponytail: name match (ignores a leading "Dr."), so two doctors with the same name would be ambiguous; ask the DB team to return DoctorId.
async function doctorIdOf(appt) {
  if (appt.DoctorId != null) return appt.DoctorId;
  const norm = (n) => String(n || "").replace(/^dr\.?\s+/i, "").replace(/\s+/g, " ").trim().toLowerCase();
  const target = norm(appt.DoctorName);
  const doctors = (await doctorProfiles.list(config.serviceUserId)).map(doctorProfiles.patientView);
  const hit = doctors.find((d) => norm(`${d.FirstName} ${d.LastName ?? ""}`) === target);
  if (!hit?.DoctorId) throw new ApiError(500, "Could not work out which doctor this appointment is with.");
  return hit.DoctorId;
}

// Patient moves their OWN appointment (same doctor). The procedure has no patient/ownership rule, so ownership, status, past-time
// and slot checks happen here first; messages follow the Patient Reschedule API sheet.
const RESCHEDULABLE = ["Scheduled", "Rescheduled"];
async function reschedule(userId, appointmentId, newAppointmentDateTime) {
  const mine = (await list(userId)).find((a) => String(a.AppointmentId) === String(appointmentId));
  if (!mine) throw new ApiError(404, "Appointment not found.");
  if (!RESCHEDULABLE.includes(mine.Status)) {
    throw new ApiError(409, `This appointment is already ${mine.Status} and cannot be rescheduled.`);
  }
  if (new Date(newAppointmentDateTime) <= new Date()) throw new ApiError(400, "Appointment must be in the future.");
  await assertSlotAvailable(await doctorIdOf(mine), newAppointmentDateTime, {
    notSlot: "The doctor is not available at this time. Pick one of the doctor's slots for that day.",
    booked: "This slot is already booked. Please pick another time.",
  });
  const row = await first(runSp(
    "EXEC dbo.sp_RescheduleAppointment @LoggedInUserId = :actor, @AppointmentId = :appointmentId, @NewAppointmentDateTime = :newAppointmentDateTime",
    { actor: config.rescheduleServiceUserId ?? userId, appointmentId, newAppointmentDateTime }
  ));
  const message = row?.Message || "Appointment rescheduled successfully.";
  return { AppointmentId: Number(appointmentId), AppointmentDateTime: newAppointmentDateTime, Status: "Rescheduled", Message: message };
}

// Public landing-page list: only id, name and department of active doctors, newest first. usp_Doctor_GetAllDoctors needs a staff
// user, so it runs as SERVICE_USER_ID; nothing else (email, phone, fees, login) is ever copied out.
async function landingDoctors(departmentId) {
  if (!config.serviceUserId) throw new ApiError(500, "Set SERVICE_USER_ID in .env (an Admin user id) to serve the landing-page doctor list.");
  const rows = await doctorProfiles.byDepartment(config.serviceUserId, departmentId);
  return rows
    .map((r) => {
      const v = doctorProfiles.patientView(r);
      const name = r.fullName ?? r.DoctorName ?? [v.FirstName, v.LastName].filter(Boolean).join(" ");
      return { DoctorId: Number(v.DoctorId), DoctorName: String(name).trim(), DepartmentId: v.DepartmentId ?? null, DepartmentName: v.DepartmentName };
    })
    .sort((a, b) => b.DoctorId - a.DoctorId);
}

module.exports = { departmentFor, reschedule, landingDoctors, assertSlotAvailable, book, list, cancel, bookFromLandingPage };
