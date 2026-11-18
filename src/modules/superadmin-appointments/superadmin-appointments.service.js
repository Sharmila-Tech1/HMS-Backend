const { runSp } = require("../../utils/sp");
const { ApiError } = require("../../middleware/error.middleware");
const { assertSlotAvailable, departmentFor, doctorIdOf } = require("../patient-appointments/patient-appointments.service");

// The DB team's appointment procedures. @LoggedInUserId is the signed-in SuperAdmin; the procedures do their own role check.
const first = async (promise) => (await promise)[0];

// Every filter is optional: null = no filter. The procedure compares against DATETIME2 (<= @ToDate), so a date-only toDate
// is moved to the end of that day, otherwise appointments later on toDate itself would be left out.
function list(loggedInUserId, { fromDate = null, toDate = null, doctorId = null, patientId = null, status = null }) {
  return runSp(
    `EXEC dbo.sp_SuperAdmin_GetAppointments @LoggedInUserId = :loggedInUserId, @FromDate = :fromDate, @ToDate = :toDate,
      @DoctorId = :doctorId, @PatientId = :patientId, @Status = :status`,
    { loggedInUserId, fromDate, toDate: toDate && `${toDate}T23:59:59`, doctorId, patientId, status }
  );
}

async function getOne(loggedInUserId, appointmentId) {
  const row = await first(runSp(
    "EXEC dbo.sp_SuperAdmin_GetAppointmentById @LoggedInUserId = :loggedInUserId, @AppointmentId = :appointmentId",
    { loggedInUserId, appointmentId }
  ));
  if (!row) throw new ApiError(404, "Appointment not found.");
  return row;
}

async function book(loggedInUserId, { doctorId, patientId, appointmentDateTime, appointmentType, reason, departmentId = null }) {
  await assertSlotAvailable(doctorId, appointmentDateTime);
  departmentId = await departmentFor(doctorId, departmentId);
  return first(runSp(
    `EXEC dbo.sp_SuperAdmin_BookAppointment @LoggedInUserId = :loggedInUserId, @DoctorId = :doctorId, @PatientId = :patientId, @DepartmentId = :departmentId,
      @AppointmentDateTime = :appointmentDateTime, @AppointmentType = :appointmentType, @Reason = :reason`,
    { loggedInUserId, doctorId, patientId, departmentId, appointmentDateTime, appointmentType, reason }
  ));
}

function setStatus(loggedInUserId, appointmentId, status) {
  return first(runSp(
    "EXEC dbo.sp_UpdateAppointmentStatus @LoggedInUserId = :loggedInUserId, @AppointmentId = :appointmentId, @Status = :status",
    { loggedInUserId, appointmentId, status }
  ));
}

// SuperAdmin / Admin moves any appointment (same doctor). sp_RescheduleAppointment does the role check, the status rule and the
// conflict check. The doctor's slot rule runs first. The doctor comes from the appointment row's DoctorId, else from its DoctorName
// (doctorIdOf). Only a 403 on the read (an Admin the read procedure doesn't allow yet) skips that extra check.
async function reschedule(loggedInUserId, appointmentId, newAppointmentDateTime) {
  if (new Date(newAppointmentDateTime) <= new Date()) throw new ApiError(400, "Appointment must be in the future.");
  const appt = await getOne(loggedInUserId, appointmentId).catch((e) => { if (e.status === 403) return null; throw e; });
  if (appt) {
    await assertSlotAvailable(await doctorIdOf(appt), newAppointmentDateTime, {
      notSlot: "The doctor is not available at this time. Pick one of the doctor's slots for that day.",
      booked: "This slot is already booked. Please pick another time.",
    });
  }
  const row = await first(runSp(
    "EXEC dbo.sp_RescheduleAppointment @LoggedInUserId = :loggedInUserId, @AppointmentId = :appointmentId, @NewAppointmentDateTime = :newAppointmentDateTime",
    { loggedInUserId, appointmentId, newAppointmentDateTime }
  ));
  return { AppointmentId: Number(appointmentId), AppointmentDateTime: newAppointmentDateTime, Status: "Rescheduled", Message: row?.Message || "Appointment rescheduled successfully." };
}

module.exports = { list, getOne, book, setStatus, reschedule };
