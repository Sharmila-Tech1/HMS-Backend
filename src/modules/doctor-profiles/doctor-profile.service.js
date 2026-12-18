const fs = require("fs/promises");
const path = require("path");
const { runSp } = require("../../utils/sp");
const { ApiError } = require("../../middleware/error.middleware");
const { groupDoctors, hhmm } = require("../doctor-availability/doctor-availability.service");

// usp_RegisterDoctor, usp_Doctor_UpdateProfile and usp_Doctor_UpdateOwnProfile all take these
// (the first two also take @DoctorCode, passed separately). The API field qualificationDegree is sent as @Qualification.
const PROFILE_PARAMS = `@FirstName = :firstName, @LastName = :lastName, @Gender = :gender, @Phone = :phone,
  @Email = :email, @Qualification = :qualification, @DepartmentId = :departmentId,
  @YearsOfExperience = :yearsOfExperience, @ConsultationFee = :consultationFee, @AvailableDays = :availableDays,
  @OpdStartTime = :opdStartTime, @OpdEndTime = :opdEndTime, @OpdCabin = :opdCabin, @DutyStatus = :dutyStatus,
  @RegistrationNumber = :registrationNumber`;
// usp_Doctor_CreateProfile and usp_Doctor_UpdateProfile also take the joining / last working dates.
const STAFF_DATES = "@DateOfJoining = :dateOfJoining, @EndOfWorkingDate = :endOfWorkingDate";

const pick = (row, ...keys) => keys.map((k) => row?.[k]).find((v) => v !== undefined && v !== null);

// Every doctor row the APIs return carries ProfileImageUrl ("/uploads/doctors/7-1797248494395.png", or null).
// The procedures name the column differently (ProfileImage, profileImage, profile_image...), so any spelling is read.
const PHOTO_KEYS = ["ProfileImageUrl", "ProfileImage", "profileImageUrl", "profileImage", "profile_image_url", "profile_image"];
const photoOf = (row) => pick(row, ...PHOTO_KEYS) ?? null;
const withPhotoUrl = (row) => (row ? { ...row, ProfileImageUrl: photoOf(row) } : row);


// usp_Doctor_GetAllDoctors takes @LoggedInUserId (Admin and SuperAdmin can list doctors). Each doctor comes back once,
// with their slots under "availability" (see groupDoctors). Newest doctor first (highest id), before paging.
// ponytail: sorted here; drop the sort once the procedure has ORDER BY id DESC.
const ID_KEYS = ["DoctorId", "doctorId", "Id", "id"];
const doctorId = (row) => Number(pick(row, ...ID_KEYS));
async function list(loggedInUserId, options = {}) {
  const rows = (await runSp("EXEC dbo.usp_Doctor_GetAllDoctors @LoggedInUserId = :loggedInUserId", { loggedInUserId }, options)).map(withPhotoUrl);
  return groupDoctors(rows).sort((a, b) => doctorId(b) - doctorId(a));
}

// :key is a DoctorId or a username. No procedure looks a doctor up by username, so a username is matched against
// the doctor list: by the Username column when the list has one, otherwise through users.username -> the doctor's UserId.
// ponytail: O(n) scan of active doctors; ask the DB team for an @Username param if the list grows large.
async function resolveDoctorId(loggedInUserId, { id, username }) {
  if (id) return id;
  const doctors = await list(loggedInUserId);
  const hasUsername = doctors.some((d) => pick(d, "Username", "UserName", "username") !== undefined);
  let match;
  if (hasUsername) {
    match = doctors.find((d) => String(pick(d, "Username", "UserName", "username") || "").toLowerCase() === username.toLowerCase());
  } else {
    const userId = await require("../accounts/accounts.service").userIdByUsername(username);
    match = userId && doctors.find((d) => String(pick(d, "UserId", "userId", "user_id")) === String(userId));
  }
  if (!match) throw new ApiError(404, "Doctor not found.");
  return pick(match, ...ID_KEYS);
}

async function profileRow(loggedInUserId, doctorId) {
  const [profile] = await runSp(
    "EXEC dbo.usp_Doctor_GetProfile @LoggedInUserId = :loggedInUserId, @DoctorId = :doctorId",
    { loggedInUserId, doctorId }
  );
  if (!profile) throw new ApiError(404, "Doctor not found.");
  return withPhotoUrl(profile);
}

const getOne = async (loggedInUserId, lookup) => profileRow(loggedInUserId, await resolveDoctorId(loggedInUserId, lookup));

// usp_Doctor_UpdateProfile needs @DoctorCode. Use the one sent in the body, else keep the doctor's current code
// (read from their profile first) so an update never blanks it.
async function update(loggedInUserId, lookup, profile) {
  const doctorId = await resolveDoctorId(loggedInUserId, lookup);
  // The procedure raises "Doctor not found." for an unknown id. The profile is read only to keep the current code.
  const doctorCode = profile.doctorCode ?? pick(await profileRow(loggedInUserId, doctorId), "DoctorCode", "doctorCode", "doctor_code") ?? null;
  const [row] = await runSp(
    `EXEC dbo.usp_Doctor_UpdateProfile @LoggedInUserId = :loggedInUserId, @DoctorId = :doctorId, @DoctorCode = :doctorCode, ${PROFILE_PARAMS}, ${STAFF_DATES}`,
    { ...profile, loggedInUserId, doctorId, doctorCode }
  );
  return row;
}

// usp_Doctor_CreateProfile: a profile for an EXISTING user that already has the Doctor role (userId or username).
// For a brand-new doctor (account + profile together) use POST /doctor-auth/register.
const newDoctorCode = () => `DOC${Date.now().toString(36).toUpperCase()}`;
async function create(loggedInUserId, { userId, username, ...profile }) {
  const id = userId ?? (await require("../accounts/accounts.service").userIdByUsername(username));
  if (!id) throw new ApiError(404, "User not found.");
  const [row] = await runSp(
    `EXEC dbo.usp_Doctor_CreateProfile @LoggedInUserId = :loggedInUserId, @UserId = :userId, @DoctorCode = :doctorCode, ${PROFILE_PARAMS}, ${STAFF_DATES}`,
    { ...profile, loggedInUserId, userId: id, doctorCode: profile.doctorCode ?? newDoctorCode() }
  );
  return row;
}

async function remove(loggedInUserId, lookup) {
  const doctorId = await resolveDoctorId(loggedInUserId, lookup);
  const [row] = await runSp(
    "EXEC dbo.usp_Doctor_DeleteProfile @LoggedInUserId = :loggedInUserId, @DoctorId = :doctorId",
    { loggedInUserId, doctorId }
  );
  return row;
}

// Department dropdowns for the registration / booking forms, built from usp_Doctor_GetAllDoctors (no extra procedure).
// ponytail: reads the whole doctor list per call; fine for a hospital's doctor count. Ask the DB team for a
// departments list procedure / a department filter if this ever gets slow.
const DEPT_NAME_KEYS = ["departmentName", "DepartmentName", "department_name", "Department"];
const DEPT_ID_KEYS = ["departmentId", "DepartmentId", "department_id"];
const departmentNameOf = (row) => String(pick(row, ...DEPT_NAME_KEYS) ?? "").trim();
const departmentIdOf = (row) => pick(row, ...DEPT_ID_KEYS);

// usp_Doctor_GetPublicDoctors: no login, no role check, active doctors only (name, department, fee, schedule; no contact details).
// One row per doctor + slot, folded into one object per doctor with "availability", newest first.
async function publicDoctors() {
  const rows = await runSp("EXEC dbo.usp_Doctor_GetPublicDoctors");
  const doctors = new Map();
  for (const r of rows) {
    if (!doctors.has(r.DoctorId)) {
      const { DoctorId, FirstName, LastName, DepartmentId, DepartmentName, ConsultationFee } = r;
      const { ProfileImageUrl } = withPhotoUrl(r);
      const YearsOfExperience = ci(r, "YearsOfExperience") ?? ci(r, "years_of_experience") ?? null;
      const Qualification = ci(r, "Qualification") ?? null;
      doctors.set(r.DoctorId, {
        DoctorId, FirstName, LastName, DepartmentId, DepartmentName, ConsultationFee, YearsOfExperience, Qualification, ProfileImageUrl, availability: [],
      });
    }
    if (r.AvailableDay) {
      doctors.get(r.DoctorId).availability.push({
        DayOfWeek: r.AvailableDay, StartTime: hhmm(r.SlotStartTime), EndTime: hhmm(r.SlotEndTime), SlotMinutes: r.SlotDurationMinutes,
        ConsultationFee: r.ConsultationFee, EffectiveFromDate: r.EffectiveFromDate, EffectiveToDate: r.EffectiveToDate,
      });
    }
  }
  return [...doctors.values()].sort((a, b) => b.DoctorId - a.DoctorId);
}

// loggedInUserId null = the public list (patients and the landing page); a staff id = the full staff list.
async function allDoctors(loggedInUserId) {
  const doctors = loggedInUserId == null ? await publicDoctors() : await list(loggedInUserId);
  // Only a missing column is an error; a doctor whose department is NULL (not assigned yet) just has no department.
  if (doctors.length && doctors.every((d) => !DEPT_ID_KEYS.some((k) => k in d))) {
    throw new ApiError(500, "usp_Doctor_GetAllDoctors returns no departmentId column; ask the DB team to add it.");
  }
  return doctors;
}

// Departments with their ids: [{ DepartmentId, DepartmentName }], A to Z.
// ponytail: only departments that already have a doctor; ask the DB team for a departments list procedure for empty ones.
async function departments(loggedInUserId) {
  const unique = new Map();
  for (const d of await allDoctors(loggedInUserId)) {
    const id = departmentIdOf(d);
    if (id !== undefined && !unique.has(Number(id))) unique.set(Number(id), { DepartmentId: Number(id), DepartmentName: departmentNameOf(d) });
  }
  return [...unique.values()].sort((a, b) => a.DepartmentName.localeCompare(b.DepartmentName));
}

// Doctors of one department, newest first like the main list. No departmentId = every doctor.
async function byDepartment(loggedInUserId, departmentId) {
  const doctors = await allDoctors(loggedInUserId);
  return departmentId ? doctors.filter((d) => Number(departmentIdOf(d)) === Number(departmentId)) : doctors;
}

// What a patient (or the public) may see of a doctor: no email, phone, username, user id or registration number.
// Column names are matched ignoring case (the procedure returns camelCase), and sent out as PascalCase.
const PATIENT_FIELDS = ["DoctorId", "DoctorCode", "ProfileImageUrl", "FirstName", "LastName", "Gender", "Qualification", "DepartmentId", "YearsOfExperience",
  "ConsultationFee", "AvailableDays", "OpdStartTime", "OpdEndTime", "OpdCabin", "DutyStatus", "availability"];
const ci = (row, name) => row[Object.keys(row).find((k) => k.toLowerCase() === name.toLowerCase())];
function patientView(doctor) {
  const out = {};
  for (const f of PATIENT_FIELDS) {
    const v = ci(doctor, f === "DoctorId" ? "doctorId" : f);
    if (v !== undefined) out[f] = v;
  }
  if (out.DoctorId === undefined) out.DoctorId = pick(doctor, ...ID_KEYS);
  out.DepartmentName = departmentNameOf(doctor) || null;
  return out;
}

// ---- Profile picture -------------------------------------------------------------------------------------------
// The image is saved on disk under <project>/uploads/doctors (gitignored), served by app.js at /uploads/doctors.
// The database keeps its URL path ("/uploads/doctors/7-1797248494395.png") through usp_Doctor_SetProfileImage.
// ponytail: local disk, single server. Move to blob storage (or the database) if the API runs on more than one machine.
const UPLOAD_ROOT = path.resolve(__dirname, "../../../uploads");
const PHOTO_URL_PREFIX = "/uploads/doctors/";
const fileOf = (url) => (typeof url === "string" && url.startsWith(PHOTO_URL_PREFIX) && !url.includes("..")
  ? path.join(UPLOAD_ROOT, "doctors", path.basename(url)) : null);

// Whose picture may this user change? SuperAdmin and Admin: any doctor. Doctor: only their own profile,
// matched through the token's user id (usp_Doctor_GetProfileByUserId). Returns the DoctorId and the current picture.
async function photoTarget({ id: userId, roleName }, lookup) {
  if (roleName === "Admin") {
    // usp_Doctor_GetProfile answers "Access denied." to Admin (single-profile reads are SuperAdmin-only); the list is open to Admin and carries the picture too.
    const id = await resolveDoctorId(userId, lookup);
    const row = (await list(userId)).find((d) => Number(pick(d, ...ID_KEYS)) === Number(id));
    if (!row) throw new ApiError(404, "Doctor not found.");
    return { doctorId: Number(id), previous: photoOf(row) };
  }
  if (roleName !== "Doctor") {
    const doctorId = await resolveDoctorId(userId, lookup);
    return { doctorId, previous: (await profileRow(userId, doctorId)).ProfileImageUrl };
  }
  const own = await require("../doctor-registration/doctor-registration.service").getOwn(userId);
  const doctorId = Number(pick(own, ...ID_KEYS));
  const isOwn = lookup.id
    ? Number(lookup.id) === doctorId
    : String(await require("../accounts/accounts.service").userIdByUsername(lookup.username)) === String(userId);
  if (!isOwn) throw new ApiError(403, "You can change only your own profile picture.");
  return { doctorId, previous: photoOf(own) };
}

// file = multer's in-memory upload ({ buffer }), already checked to be a JPEG, PNG or WebP by the controller.
async function setPhoto(user, lookup, { buffer }, ext) {
  const { doctorId, previous } = await photoTarget(user, lookup);
  const url = `${PHOTO_URL_PREFIX}${doctorId}-${Date.now()}.${ext}`; // a new name each time, so browsers never show a cached old picture
  const absPath = fileOf(url);
  await fs.mkdir(path.dirname(absPath), { recursive: true });
  await fs.writeFile(absPath, buffer);

  let row;
  try {
    [row] = await runSp(
      "EXEC dbo.usp_Doctor_SetProfileImage @LoggedInUserId = :loggedInUserId, @DoctorId = :doctorId, @ProfileImage = :profileImage",
      { loggedInUserId: user.id, doctorId, profileImage: url }
    );
  } catch (err) {
    await fs.rm(absPath, { force: true }); // the database refused it: don't leave an orphan file
    throw err;
  }
  const oldFile = previous !== url && fileOf(previous); // replaced: remove the old file (only ever one saved here)
  if (oldFile) await fs.rm(oldFile, { force: true });
  return { message: row?.Message, data: { DoctorId: doctorId, ProfileImageUrl: url } };
}

module.exports = {
  STAFF_DATES, publicDoctors, patientView, departments, byDepartment, list, getOne, create, update, remove, pick, PROFILE_PARAMS,
  withPhotoUrl, photoOf, setPhoto,
};
