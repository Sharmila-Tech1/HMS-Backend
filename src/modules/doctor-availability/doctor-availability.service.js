const { runSp } = require("../../utils/sp");

// The DB team's doctor availability procedures (usp_DoctorAvailability_*). Delete is a soft delete (IsActive = 0).
// Slot length is fixed (15 min) inside the procedure, so the API has no slotMinutes.
const PARAMS = "@DayOfWeek = :dayOfWeek, @StartTime = :startTime, @EndTime = :endTime, @ConsultationFee = :consultationFee";
const DAY_ORDER = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

// SQL TIME arrives as a Date on 1970-01-01 (UTC); the API returns plain "HH:mm".
const hhmm = (t) => (t instanceof Date ? t.toISOString().slice(11, 16) : t);

const first = async (promise) => (await promise)[0];

const withHhmm = (r) => ({ ...r, StartTime: hhmm(r.StartTime), EndTime: hhmm(r.EndTime) });

// One doctor's active slots, already ordered Monday..Sunday then by start time by the procedure.
async function list(doctorId) {
  const rows = await runSp("EXEC dbo.usp_DoctorAvailability_GetByDoctor @DoctorId = :doctorId", { doctorId });
  return rows.map(withHhmm);
}

// Free/booked 15-minute slots for one doctor on one date: [{ SlotTime: "09:00", SlotStatus: "Available" | "Booked" }].
// 404 if the doctor doesn't exist or doesn't work that weekday.
function slots(doctorId, appointmentDate) {
  return runSp("EXEC dbo.usp_DoctorAvailability_GetSlots @DoctorId = :doctorId, @AppointmentDate = :appointmentDate", { doctorId, appointmentDate });
}

// usp_Doctor_GetAllDoctors returns one row per doctor + slot (a doctor with no slots gets one row with AvailabilityId
// null). Fold those rows into ONE object per doctor: { ...doctorFields, availability: [slots] }, so a doctor is never
// repeated and pagination counts doctors, not slots. Rows without a doctor id, or without slot columns, are only de-duplicated.
const SLOT_KEYS = ["AvailabilityId", "DayOfWeek", "StartTime", "EndTime", "SlotMinutes", "AvailabilityConsultationFee", "AvailabilityActive"];
const bySlot = (a, b) => DAY_ORDER.indexOf(a.DayOfWeek) - DAY_ORDER.indexOf(b.DayOfWeek) || a.StartTime.localeCompare(b.StartTime);
const idOf = (r) => r.DoctorId ?? r.doctorId ?? r.Id ?? r.id;

function groupDoctors(rows) {
  if (!rows.some((r) => idOf(r) != null)) return rows;
  const hasSlots = rows.some((r) => "AvailabilityId" in r);
  const doctors = new Map();
  for (const row of rows) {
    const key = String(idOf(row));
    if (!doctors.has(key)) {
      const doctor = hasSlots ? Object.fromEntries(Object.entries(row).filter(([k]) => !SLOT_KEYS.includes(k))) : { ...row };
      doctors.set(key, hasSlots ? { ...doctor, availability: [] } : doctor);
    }
    if (hasSlots && row.AvailabilityId != null) {
      const { AvailabilityId, DayOfWeek, StartTime, EndTime, SlotMinutes, AvailabilityConsultationFee: ConsultationFee } = withHhmm(row);
      doctors.get(key).availability.push({ AvailabilityId, DayOfWeek, StartTime, EndTime, SlotMinutes, ConsultationFee });
    }
  }
  if (hasSlots) for (const d of doctors.values()) d.availability.sort(bySlot);
  return [...doctors.values()];
}

// First-time setup for a doctor: ONE call creates a row per day, all with the same hours and fee. days omitted = Monday..Saturday
// (the procedure's default). Once a doctor has availability, Create answers 409; change a day with update().
function create(loggedInUserId, { doctorId, days, dayOfWeek, startTime, endTime, consultationFee }) {
  if (dayOfWeek) days = [dayOfWeek];
  return first(runSp(
    `EXEC dbo.usp_DoctorAvailability_Create @LoggedInUserId = :loggedInUserId, @DoctorId = :doctorId, @AvailableDays = :availableDays,
      @StartTime = :startTime, @EndTime = :endTime, @ConsultationFee = :consultationFee`,
    { loggedInUserId, doctorId, availableDays: days?.length ? days.join(",") : null, startTime, endTime, consultationFee }
  ));
}

function update(loggedInUserId, availabilityId, slot) {
  return first(runSp(
    `EXEC dbo.usp_DoctorAvailability_Update @LoggedInUserId = :loggedInUserId, @AvailabilityId = :availabilityId, ${PARAMS}`,
    { ...slot, loggedInUserId, availabilityId }
  ));
}

function remove(loggedInUserId, availabilityId) {
  return first(runSp(
    "EXEC dbo.usp_DoctorAvailability_Delete @LoggedInUserId = :loggedInUserId, @AvailabilityId = :availabilityId",
    { loggedInUserId, availabilityId }
  ));
}

module.exports = { list, slots, groupDoctors, create, update, remove, DAY_ORDER, hhmm };
