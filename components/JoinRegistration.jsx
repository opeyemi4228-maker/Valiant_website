"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { BadgeCheck, Check, Eye, EyeOff, Fingerprint, Lock, UserRound } from "lucide-react";
import clsx from "clsx";
import { stateNames } from "@/lib/geography";
import { useGeography } from "@/lib/useGeography";
import { site } from "@/lib/site";
import StoreBadges from "@/components/StoreBadges";
import { Field, Honeypot, Input, postJson, Select, SubmitButton } from "@/components/form";
import { WhatsappIcon } from "@/components/ui";

const EASE = [0.16, 1, 0.3, 1];

const MODES = [
  {
    id: "details",
    Icon: UserRound,
    title: "Enter my details",
    body: "Name, phone, date of birth, occupation and where you vote.",
  },
  {
    id: "nin",
    Icon: Fingerprint,
    title: "Use my NIN",
    body: "Your NIN and phone number bring up your details. Approved at once.",
    badge: "Fastest",
  },
];

const EMPTY = {
  name: "",
  phone: "",
  birthDay: "",
  birthMonth: "",
  birthYear: "",
  occupation: "",
  nin: "",
  ninTicket: "",
  state: "",
  lga: "",
  ward: "",
  pollingUnitCode: "",
  password: "",
  company: "",
};

function ninProblem(nin) {
  if (nin.length !== 11) return "Your NIN is the 11 digits on your NIN slip or card.";
  if (/^(\d)\1{10}$/.test(nin)) return "That doesn't look like a real NIN.";
  return undefined;
}

function phoneProblem(phone) {
  return phone.replace(/[^\d]/g, "").length < 10 ? "Enter a valid phone number, e.g. 0803 123 4567." : undefined;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Days in a month; February has 29 until the year says otherwise. */
const daysIn = (month, year) => (month ? new Date(Date.UTC(Number(year) || 2000, Number(month), 0)).getUTCDate() : 31);

/** "1990-07-14" once day, month and year are all chosen. */
const dateOf = ({ birthDay, birthMonth, birthYear }) =>
  birthDay && birthMonth && birthYear ? `${birthYear}-${birthMonth.padStart(2, "0")}-${birthDay.padStart(2, "0")}` : "";

/** Whole years from a "YYYY-MM-DD" birthday to today. */
function ageFrom(date) {
  const [y, m, d] = date.split("-").map(Number);
  const now = new Date();
  const before = now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d);
  return now.getFullYear() - y - (before ? 1 : 0);
}

function validate(mode, v, unitsAvailable) {
  const e = {};
  if (v.name.trim().split(/\s+/).length < 2) e.name = "Enter your first and last name.";
  if (mode === "nin") {
    const bad = ninProblem(v.nin);
    if (bad) e.nin = bad;
  } else {
    const born = dateOf(v);
    if (!born) e.dateOfBirth = "Choose the day, month and year you were born.";
    else if (ageFrom(born) < 18) e.dateOfBirth = "Members must be 18 or older.";
  }
  const badPhone = phoneProblem(v.phone);
  if (badPhone) e.phone = badPhone;
  if (!v.occupation.trim()) e.occupation = "Enter your occupation.";
  if (v.password.length < 8) e.password = "Use at least 8 characters.";
  else if (!/[A-Za-z]/.test(v.password) || !/\d/.test(v.password)) e.password = "Use letters and at least one number.";
  if (!v.state) e.state = "Select your state.";
  if (!v.lga) e.lga = "Select your LGA.";
  if (!v.ward) e.ward = "Select your ward.";
  if (unitsAvailable && !v.pollingUnitCode) e.pollingUnitCode = "Select your polling unit.";
  return e;
}

/**
 * Date of birth as three dropdowns, quicker than a calendar for a date decades
 * back. The day list follows the month (and leap years), and once all three are
 * chosen the member sees the age it gives.
 */
function DateOfBirth({ values, error, onChange, className }) {
  const thisYear = new Date().getFullYear();
  const years = useMemo(() => Array.from({ length: 83 }, (_, i) => String(thisYear - 18 - i)), [thisYear]);
  const days = Array.from({ length: daysIn(values.birthMonth, values.birthYear) }, (_, i) => String(i + 1));
  const born = dateOf(values);
  const age = born ? ageFrom(born) : null;
  return (
    <Field
      label="Date of birth"
      error={error}
      className={className}
      hint={age !== null && age >= 18 ? `You are ${age}.` : "Members must be 18 or older."}
    >
      {(a) => (
        <div className="grid grid-cols-[minmax(0,0.8fr)_minmax(0,1.4fr)_minmax(0,1fr)] gap-2">
          <Select
            {...a}
            aria-label="Day you were born"
            value={values.birthDay}
            onChange={(e) => onChange("birthDay", e.target.value)}
            error={error}
            placeholder="Day"
            options={days}
            autoComplete="bday-day"
          />
          <Select
            aria-label="Month you were born"
            aria-describedby={a["aria-describedby"]}
            aria-invalid={a["aria-invalid"]}
            value={values.birthMonth}
            onChange={(e) => onChange("birthMonth", e.target.value)}
            error={error}
            placeholder="Month"
            options={MONTHS.map((label, i) => ({ value: String(i + 1), label }))}
            autoComplete="bday-month"
          />
          <Select
            aria-label="Year you were born"
            aria-describedby={a["aria-describedby"]}
            aria-invalid={a["aria-invalid"]}
            value={values.birthYear}
            onChange={(e) => onChange("birthYear", e.target.value)}
            error={error}
            placeholder="Year"
            options={years}
            autoComplete="bday-year"
          />
        </div>
      )}
    </Field>
  );
}

/** Eleven segments that fill as the NIN is typed. */
function NinMeter({ length }) {
  return (
    <div className="mt-3 flex items-center gap-3" aria-hidden>
      <div className="grid flex-1 grid-cols-11 gap-1">
        {Array.from({ length: 11 }, (_, i) => (
          <span
            key={i}
            className={clsx(
              "h-1.5 rounded-full transition-colors duration-200",
              i < length ? (length === 11 ? "bg-emerald-500" : "bg-ember") : "bg-sand"
            )}
          />
        ))}
      </div>
      <span className={clsx("w-16 text-right text-xs font-bold tabular-nums", length === 11 ? "text-emerald-600" : "text-stone")}>
        {length === 11 ? "Complete" : `${length} of 11`}
      </span>
    </div>
  );
}

/** The two ways in, as a pair of large tappable cards. */
function ModeSwitch({ mode, onChange }) {
  return (
    <fieldset>
      <legend className="sr-only">How would you like to register?</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        {MODES.map(({ id, Icon, title, body, badge }) => {
          const on = mode === id;
          return (
            <label
              key={id}
              className={clsx(
                "relative flex cursor-pointer items-start gap-4 rounded-3xl p-4 transition-[background-color,box-shadow] duration-300 sm:p-5",
                "has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-ember/30",
                on ? "bg-white shadow-[0_20px_50px_-28px_rgba(63,13,0,0.45)] ring-2 ring-ember" : "bg-sand/50 ring-1 ring-line hover:bg-white"
              )}
            >
              <input type="radio" name="join-mode" value={id} checked={on} onChange={() => onChange(id)} className="sr-only" />
              <span className={clsx("grid size-11 shrink-0 place-items-center rounded-2xl transition-colors", on ? "bg-ember text-ink" : "bg-white text-rust")}>
                <Icon className="size-5" />
              </span>
              <span className="min-w-0 flex-1 pr-6">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-extrabold">{title}</span>
                  {badge && (
                    <span className="rounded-full bg-ink px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] text-ember">{badge}</span>
                  )}
                </span>
                <span className="mt-1 block text-sm leading-snug text-stone">{body}</span>
              </span>
              <span
                aria-hidden
                className={clsx(
                  "absolute right-4 top-4 grid size-5 place-items-center rounded-full transition-all",
                  on ? "bg-ember text-ink" : "ring-2 ring-line"
                )}
              >
                {on && <Check className="size-3" strokeWidth={3.5} />}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/**
 * Joining, on one screen, two ways. Members either type their details, or give
 * their NIN and the phone number linked to it: that brings up their name and
 * age, they add where they vote, and a match approves them at once. If the
 * lookup can't be used (a new line, or NIMC is down) they type their name.
 * Each place list fills the moment the one above it is chosen.
 *
 * The choice lives in the URL (?type=nin), so a chapter can share a link that
 * opens straight on NIN registration.
 */
/** `phoneCodes`: the app texts sign-in codes (PHONE_CODES=on), so the welcome can say so. */
export default function JoinRegistration({ phoneCodes = false }) {
  const [mode, setMode] = useState("details");
  const [values, setValues] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const [showNin, setShowNin] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  // What the NIN lookup found, and whether the member is typing their name instead.
  const [found, setFound] = useState(null);
  const [byHand, setByHand] = useState(false);
  const [finding, setFinding] = useState(false);
  const [invite, setInvite] = useState("");
  const top = useRef(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("type") === "nin") setMode("nin");
    // Invite links (/register?ref=VM-7QK4PH) credit the member who shared them.
    const ref = (params.get("ref") || "").toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 24);
    if (ref) setInvite(ref);
  }, []);

  const choose = (id) => {
    setMode(id);
    if (found) startOver();
    setErrors({});
    setFormError("");
    const url = new URL(window.location.href);
    if (id === "nin") url.searchParams.set("type", "nin");
    else url.searchParams.delete("type");
    window.history.replaceState(null, "", url);
  };

  const geo = useGeography(values.state, values.lga, values.ward);
  const unit = useMemo(() => geo.units.find((u) => u.value === values.pollingUnitCode), [geo.units, values.pollingUnitCode]);
  // INEC lists no polling units for a handful of wards; only then may the member skip it.
  const unitsAvailable = !(values.ward && !geo.unitsLoading && !geo.units.length);

  const set = (key) => (value) => {
    setErrors((e) => (e[key] ? { ...e, [key]: undefined } : e));
    setValues((v) => {
      const next = { ...v, [key]: value };
      if (key === "state") Object.assign(next, { lga: "", ward: "", pollingUnitCode: "" });
      if (key === "lga") Object.assign(next, { ward: "", pollingUnitCode: "" });
      if (key === "ward") next.pollingUnitCode = "";
      // 31 is gone once April is chosen, and 29 February needs a leap year.
      if ((key === "birthMonth" || key === "birthYear") && Number(next.birthDay) > daysIn(next.birthMonth, next.birthYear)) next.birthDay = "";
      // A lookup is only good for the NIN and phone it was made with.
      if (key === "nin" || key === "phone") next.ninTicket = "";
      return next;
    });
  };
  const bind = (key) => ({ value: values[key], onChange: (e) => set(key)(e.target.value), error: errors[key] });

  const askNin = mode === "nin" && !found && !byHand;

  const startOver = () => {
    setFound(null);
    setByHand(false);
    setErrors({});
    setFormError("");
    setValues((v) => ({ ...v, name: "", ninTicket: "", state: "", lga: "", ward: "", pollingUnitCode: "" }));
  };

  const typeName = (message = "") => {
    setByHand(true);
    setErrors({});
    setFormError(message);
  };

  const find = async () => {
    const nin = ninProblem(values.nin);
    const phone = phoneProblem(values.phone);
    setErrors({ nin, phone });
    setFormError("");
    if (nin || phone) return;
    setFinding(true);
    const { ok, data } = await postJson("/api/join/nin", { nin: values.nin, phone: values.phone, ninConsent: true });
    setFinding(false);
    if (ok) {
      setFound(data);
      setValues((v) => ({
        ...v,
        name: data.name,
        ninTicket: data.ticket,
        occupation: v.occupation || data.occupation || "",
        ...(!v.state && data.state ? { state: data.state, lga: data.lga || "", ward: "", pollingUnitCode: "" } : {}),
      }));
      return;
    }
    // Nothing the member can correct: carry straight on with their name.
    if (data.code === "type_name" && !data.errors?.phone) return typeName(data.error);
    setFormError(data.error || "Something went wrong. Please try again.");
    setErrors(data.errors ?? {});
  };

  const submit = async (event) => {
    event.preventDefault();
    if (askNin) return find();
    const e = validate(mode, values, unitsAvailable);
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    setFormError("");
    const { name, nin, ninTicket, birthDay, birthMonth, birthYear, ...rest } = values;
    const { ok, data } = await postJson("/api/join", {
      ...rest,
      name,
      ...(mode === "nin" ? { nin, ninConsent: true, ...(found && { ninTicket }) } : { dateOfBirth: dateOf(values) }),
      mode,
      wardCode: geo.wardCode ?? "",
      pollingUnit: unit?.label ?? "",
      unitsAvailable,
      ...(invite && { referredBy: invite }),
    });
    setBusy(false);
    if (ok) {
      setDone(data);
      setValues((v) => ({ ...v, password: "" }));
      top.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    setFormError(data.error || "Something went wrong. Please try again.");
    // The lookup has expired, or the NIN or phone must change: back to them.
    if (found && (data.errors?.nin || data.errors?.phone)) {
      setFound(null);
      setValues((v) => ({ ...v, ninTicket: "" }));
    }
    if (data.errors) setErrors(data.errors);
  };

  if (done) {
    return (
      <div ref={top} className="scroll-mt-28 rounded-[2rem] bg-ink p-8 text-white sm:p-12">
        <span className="grid size-16 place-items-center rounded-full bg-ember text-ink">
          <Check className="size-8" strokeWidth={3} />
        </span>
        <h2 className="display mt-8 text-[clamp(2.22rem,5.18vw,4.07rem)]">
          {done.firstName ? `Welcome, ${done.firstName}.` : "Welcome."}
          <br />
          <span className="text-ember">You are a Valiant.</span>
        </h2>
        {mode === "nin" && (
          <p className="mt-6 inline-flex items-center gap-2 rounded-full bg-emerald-500/15 px-4 py-2 text-sm font-bold text-emerald-300">
            <BadgeCheck className="size-4" /> {done.approved ? "NIN confirmed, membership approved" : done.ninVerified ? "NIN confirmed" : "NIN received. A coordinator will confirm you"}
          </p>
        )}
        <p className="mt-6 max-w-lg text-lg text-white/75">
          Your reference is <strong className="font-mono text-ember">{done.reference}</strong>. Your chapter in {values.lga} will call you on{" "}
          {values.phone} for orientation.
        </p>

        <div className="mt-10 rounded-[1.5rem] bg-white/[0.06] p-6 ring-1 ring-white/10 sm:p-8">
          <p className="eyebrow text-ember">Next: get the Valiant App</p>
          <p className="mt-3 max-w-xl text-white/75">
            Download it and sign in with <strong className="text-white">{values.phone}</strong>{phoneCodes ? ": we text a code to that number, or use the password you chose" : " and the password you chose"}. You land straight in your
            polling unit, ward, LGA and state communities, with your member card.
          </p>
          <StoreBadges tone="light" className="mt-6" />
        </div>

        <div className="mt-8 flex flex-wrap gap-3">
          <a
            href={site.links.whatsapp}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2.5 rounded-full bg-[#25D366] px-7 py-4 font-extrabold text-ink transition-transform hover:-translate-y-0.5"
          >
            <WhatsappIcon className="size-5" /> Join the WhatsApp community
          </a>
          <Link href="/pledge" className="inline-flex items-center gap-2 rounded-full px-7 py-4 font-bold ring-1 ring-white/25 hover:bg-white/10">
            Read the Declaration
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div ref={top} className="scroll-mt-28">
      <ModeSwitch mode={mode} onChange={choose} />

      <form
        onSubmit={submit}
        noValidate
        className="relative mt-4 rounded-[2rem] bg-white p-6 shadow-[0_40px_120px_-50px_rgba(63,13,0,0.35)] ring-1 ring-line sm:p-10"
      >
        <Honeypot value={values.company} onChange={set("company")} />

        {formError && (
          <p role="alert" className="mb-6 rounded-2xl bg-flame/10 px-5 py-4 font-semibold text-flame">
            {formError}
          </p>
        )}

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={mode}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.3, ease: EASE }}
            className="grid gap-5 sm:grid-cols-2"
          >
            {mode === "nin" && found ? (
              <div className="rounded-3xl bg-cream p-5 ring-1 ring-ember/30 sm:col-span-2 sm:p-6" role="status">
                <p className="flex items-center gap-2 text-sm font-bold text-emerald-700">
                  <BadgeCheck className="size-5" /> We found you
                </p>
                <p className="mt-3 text-2xl font-extrabold">{found.name}</p>
                <p className="mt-1 text-stone">
                  Age {found.age} · {values.phone} · NIN ending {values.nin.slice(-4)}
                </p>
                <button type="button" onClick={startOver} className="mt-4 text-sm font-bold underline decoration-ember underline-offset-4">
                  Not you? Start again
                </button>
              </div>
            ) : mode === "nin" ? (
              <div className="rounded-3xl bg-cream p-5 ring-1 ring-ember/30 sm:col-span-2 sm:p-6">
                {byHand && (
                  <Field label="Full name, as on your NIN slip" error={errors.name} className="mb-5">
                    {(a) => <Input {...a} {...bind("name")} placeholder="Chinedu Okafor" autoComplete="name" autoCapitalize="words" />}
                  </Field>
                )}
                <Field label="National Identification Number (NIN)" error={errors.nin}>
                  {(a) => (
                    <div>
                      <div className="relative">
                        <Fingerprint className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-rust" />
                        <Input
                          {...a}
                          value={values.nin}
                          onChange={(e) => set("nin")(e.target.value.replace(/\D/g, "").slice(0, 11))}
                          error={errors.nin}
                          type={showNin ? "text" : "password"}
                          inputMode="numeric"
                          autoComplete="off"
                          spellCheck={false}
                          placeholder="11 digits"
                          className="py-4 pl-12 pr-14 text-xl font-bold tracking-[0.3em] placeholder:text-base placeholder:font-normal placeholder:tracking-normal"
                        />
                        <button
                          type="button"
                          onClick={() => setShowNin((v) => !v)}
                          aria-label={showNin ? "Hide NIN" : "Show NIN"}
                          aria-pressed={showNin}
                          className="absolute right-2 top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-xl text-stone transition-colors hover:bg-sand hover:text-ink"
                        >
                          {showNin ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
                        </button>
                      </div>
                      <NinMeter length={values.nin.length} />
                    </div>
                  )}
                </Field>
                <div className="mt-4 grid gap-2 text-sm text-stone sm:grid-cols-2">
                  <p>
                    Can&apos;t find it? Dial <strong className="text-ink">*346#</strong> from the phone linked to your NIN.
                  </p>
                  <p className="flex items-start gap-2">
                    <Lock className="mt-0.5 size-4 shrink-0 text-rust" />
                    Never stored as typed: we keep a secure fingerprint and the last four digits.
                  </p>
                </div>
              </div>
            ) : (
              <>
                <Field label="Full name" error={errors.name} className="sm:col-span-2">
                  {(a) => <Input {...a} {...bind("name")} placeholder="Chinedu Okafor" autoComplete="name" autoCapitalize="words" />}
                </Field>
                <DateOfBirth
                  className="sm:col-span-2"
                  values={values}
                  error={errors.dateOfBirth}
                  onChange={(key, value) => {
                    setErrors((e) => (e.dateOfBirth ? { ...e, dateOfBirth: undefined } : e));
                    set(key)(value);
                  }}
                />
              </>
            )}
          </motion.div>
        </AnimatePresence>

        {!(mode === "nin" && found) && (
          <div className="mt-5 grid gap-5 sm:grid-cols-2">
            <Field
              label={askNin ? "Phone number linked to your NIN" : "Phone number"}
              error={errors.phone}
              // Full width, except beside the "type my name" switch of the NIN way.
              className={mode === "nin" && !askNin ? undefined : "sm:col-span-2"}
            >
              {(a) => <Input {...a} {...bind("phone")} type="tel" inputMode="tel" placeholder="0803 123 4567" autoComplete="tel" />}
            </Field>
            {mode === "nin" && (
              <button
                type="button"
                onClick={() => (byHand ? startOver() : typeName())}
                className="justify-self-start text-sm font-bold underline decoration-ember underline-offset-4 sm:col-span-2"
              >
                {byHand ? "Find my details with my NIN instead" : "My number has changed, let me type my name"}
              </button>
            )}
          </div>
        )}

        {!askNin && (
        <div className="mt-5 grid gap-5 sm:grid-cols-2">
          <Field label="Occupation" error={errors.occupation} className="sm:col-span-2">
            {(a) => <Input {...a} {...bind("occupation")} placeholder="e.g. Teacher" autoComplete="organization-title" />}
          </Field>

          <Field label="Create a password for the Valiant App" error={errors.password} hint="At least 8 characters, with letters and a number." className="sm:col-span-2">
            {(a) => (
              <div className="relative">
                <Input
                  {...a}
                  {...bind("password")}
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  className="pr-14"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                  className="absolute right-2 top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-xl text-stone transition-colors hover:bg-sand hover:text-ink"
                >
                  {showPassword ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
                </button>
              </div>
            )}
          </Field>

          <div className="mt-2 flex items-center gap-4 sm:col-span-2">
            <span className="eyebrow text-rust">Where you vote</span>
            <span className="h-px flex-1 bg-line" />
          </div>

          <Field label="State" error={errors.state}>
            {(a) => <Select {...a} {...bind("state")} options={stateNames} placeholder="Select state" />}
          </Field>
          <Field
            label="LGA"
            error={errors.lga || (geo.error ? "Couldn't load LGAs. Check your connection and reselect the state." : undefined)}
          >
            {(a) => (
              <Select
                {...a}
                {...bind("lga")}
                options={geo.lgas}
                placeholder={values.state ? "Select LGA" : "Choose a state first"}
                disabled={!values.state || geo.loading}
                loading={geo.loading}
              />
            )}
          </Field>
          <Field label="Ward" error={errors.ward}>
            {(a) => (
              <Select {...a} {...bind("ward")} options={geo.wards} placeholder={values.lga ? "Select ward" : "Choose an LGA first"} disabled={!values.lga} />
            )}
          </Field>
          <Field
            label="Polling unit"
            optional={!unitsAvailable}
            error={errors.pollingUnitCode}
            hint={!unitsAvailable ? "INEC lists no polling units for this ward. Your chapter will add yours." : undefined}
          >
            {(a) => (
              <Select
                {...a}
                value={values.pollingUnitCode}
                onChange={(e) => set("pollingUnitCode")(e.target.value)}
                error={errors.pollingUnitCode}
                options={geo.units}
                placeholder={values.ward ? "Select polling unit" : "Choose a ward first"}
                disabled={!values.ward || geo.unitsLoading || !unitsAvailable}
                loading={Boolean(values.ward) && geo.unitsLoading}
              />
            )}
          </Field>
        </div>
        )}

        {invite && (
          <p className="mt-8 rounded-2xl bg-sand px-5 py-4 text-stone">
            Invited with code <span className="font-bold tracking-wider text-ink">{invite}</span>. Whoever shared it is credited when you join.
          </p>
        )}

        <SubmitButton busy={busy || finding} className="mt-8 w-full py-5 text-lg">
          {finding ? "Finding you…" : askNin ? "Find my details" : busy ? "Joining…" : mode === "nin" ? "Join with my NIN" : "Join the Movement"}
        </SubmitButton>
        <p className="mt-4 text-center text-sm text-stone">
          {askNin ? "By continuing" : "By joining"} you affirm the{" "}
          <Link href="/pledge" target="_blank" className="font-bold text-ink underline decoration-ember underline-offset-2">
            Valiant Pledge
          </Link>
          {mode === "nin" && " and agree to the Movement looking up your NIN with NIMC, through Prembly"}.
        </p>
      </form>
    </div>
  );
}
