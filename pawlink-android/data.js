// =====================================================================
// PawLink owner app: data layer
// Talks to the SAME cloud database as the vet portal (PawLink Vet Portal v18).
// The database is a Firebase Realtime Database used through plain HTTPS (REST),
// so no extra packages are needed.
// =====================================================================

// 1) Paste your Firebase Realtime Database URL here (no trailing slash), e.g.
//    'https://pawlink-demo-default-rtdb.firebaseio.com'
//    You can also set it later inside the app: Profile > Clinic connection.
//    Leave it empty to run the offline demo (nothing is sent to a clinic).
export const CONFIG = { DB_URL: '' };

// The app and the clinic portal must use the same cloud layout. The portal shows the version it finds.
export const LAYOUT = 2;
export const APP_VERSION = '23';

// Demo owner for the offline demo and the "Use demo owner" button.
export const DEMO_PHONE = '0918 432 1199';
export const DEMO_NAME = 'Marie Santos';

// "Today" is the real date on the phone. The vet portal uses the date of the computer it runs on.
export const getToday = () => {
  const n = new Date();
  return new Date(n.getFullYear(), n.getMonth(), n.getDate());
};
const isoOf = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const fmt = (iso) => {
  if (!iso) return '—';
  const [y, m, d] = iso.split('-');
  return `${MONTHS[+m - 1]} ${+d}, ${y}`;
};
export const daysUntil = (iso) =>
  Math.round((new Date(iso + 'T00:00:00') - getToday()) / 86400000);

// 'Mar 3, 2027' or '2027-03-03' -> '2027-03-03' (null if it cannot be read)
export function toIso(s) {
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = String(s).match(/^([A-Za-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})/);
  if (!m) return null;
  const i = MONTHS.indexOf(m[1]);
  if (i < 0) return null;
  return `${m[3]}-${String(i + 1).padStart(2, '0')}-${String(+m[2]).padStart(2, '0')}`;
}

// Phone number -> matching key. Owners are matched to patients by phone number.
// The vet portal uses the identical rule, so "+63 917 123 4567" and "0917 123 4567" match.
export function pkey(p) {
  let d = String(p || '').replace(/\D/g, '');
  if (d.startsWith('63') && d.length === 12) d = '0' + d.slice(2);
  else if (d.length === 10 && d[0] === '9') d = '0' + d;
  return d.length >= 10 && !/^0+$/.test(d) ? d : '';
}

// SHA-256 (public-domain implementation) used to store a salted password hash instead of the password.
const utf8 = (s) => { let o = ''; for (const ch of s) { const c = ch.codePointAt(0); if (c < 128) o += String.fromCharCode(c); else if (c < 2048) o += String.fromCharCode(192 | (c >> 6), 128 | (c & 63)); else if (c < 65536) o += String.fromCharCode(224 | (c >> 12), 128 | ((c >> 6) & 63), 128 | (c & 63)); else o += String.fromCharCode(240 | (c >> 18), 128 | ((c >> 12) & 63), 128 | ((c >> 6) & 63), 128 | (c & 63)); } return o; };
export function sha256(str) {
  const rr = (v, a) => (v >>> a) | (v << (32 - a)); const mw = Math.pow(2, 32); let ascii = utf8(str); const bl = ascii.length * 8;
  let hash = [], k = [], pc = 0; const comp = {}; const words = []; let result = '';
  for (let c = 2; pc < 64; c++) { if (!comp[c]) { for (let i = 0; i < 313; i += c) comp[i] = c; hash[pc] = (Math.pow(c, 0.5) * mw) | 0; k[pc++] = (Math.pow(c, 1 / 3) * mw) | 0; } }
  ascii += '\x80'; while (ascii.length % 64 - 56) ascii += '\x00';
  for (let i = 0; i < ascii.length; i++) words[i >> 2] |= ascii.charCodeAt(i) << ((3 - i) % 4) * 8;
  words[words.length] = (bl / mw) | 0; words[words.length] = bl;
  for (let j = 0; j < words.length;) {
    const w = words.slice(j, j += 16); const old = hash; hash = hash.slice(0, 8);
    for (let i = 0; i < 64; i++) {
      const w15 = w[i - 15], w2 = w[i - 2], a = hash[0], e = hash[4];
      const t1 = hash[7] + (rr(e, 6) ^ rr(e, 11) ^ rr(e, 25)) + ((e & hash[5]) ^ (~e & hash[6])) + k[i] + (w[i] = i < 16 ? w[i] : (w[i - 16] + (rr(w15, 7) ^ rr(w15, 18) ^ (w15 >>> 3)) + w[i - 7] + (rr(w2, 17) ^ rr(w2, 19) ^ (w2 >>> 10))) | 0);
      const t2 = (rr(a, 2) ^ rr(a, 13) ^ rr(a, 22)) + ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
      hash = [(t1 + t2) | 0].concat(hash); hash[4] = (hash[4] + t1) | 0;
    }
    for (let i = 0; i < 8; i++) hash[i] = (hash[i] + old[i]) | 0;
  }
  for (let i = 0; i < 8; i++) for (let j = 3; j + 1; j--) { const b = (hash[i] >> (j * 8)) & 255; result += (b < 16 ? 0 : '') + b.toString(16); }
  return result;
}
export const hashPw = (salt, pw) => sha256(`${salt}:${pw}`);
export const makeAccount = ({ name, phone, email, pw }) => {
  const salt = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  return { key: pkey(phone), name, phone, email: email || '', salt, h: hashPw(salt, pw), created: new Date().toISOString() };
};
export const checkPw = (acc, pw) => !!acc && !!acc.salt && acc.h === hashPw(acc.salt, pw);
export const DEMO_PASSWORD = 'Pawlink2026';

export const uid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// ---------- cloud client (Firebase Realtime Database over REST) ----------
export const normUrl = (u) =>
  String(u || '').trim().replace(/\.json$/i, '').replace(/\/+$/, '');

export async function dbReq(url, path, method = 'GET', body) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 9000);
  try {
    const res = await fetch(`${normUrl(url)}/pawlink${path}.json`, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`Clinic server replied ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

const arr = (v) => (Array.isArray(v) ? v.filter(Boolean) : v ? Object.values(v) : []);
export const normalizeRecords = (raw) =>
  Object.values(raw || {})
    .filter((r) => r && r.name)
    .map((r) => ({
      ...r,
      vx: arr(r.vx).map(arr),
      tl: arr(r.tl).map(arr),
      rx: arr(r.rx).map(arr),
      labs: arr(r.labs).map(arr),
      last: arr(r.last),
      next: arr(r.next),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

// Reminders come from the clinic's records: vaccination due dates + next visit.
export function buildReminders(records) {
  const out = [];
  records.forEach((r) => {
    r.vx.forEach(([name, , next]) => {
      const due = toIso(next);
      if (due) out.push({ id: `${r.id}-${name}`, pet: r.name, title: `Vaccination: ${name}`, due, icon: 'medkit-outline' });
    });
    const nd = toIso(r.next[0]);
    const dup = out.some((o) => o.pet === r.name && o.due === nd) && /^vaccination/i.test(r.next[1] || '');
    if (nd && r.next[1] && r.next[1] !== '—' && !dup)
      out.push({ id: `${r.id}-next`, pet: r.name, title: r.next[1], due: nd, icon: 'calendar-outline' });
  });
  return out.sort((a, b) => a.due.localeCompare(b.due));
}

// ---------- PawPharmacy: prescriptions and dose schedule ----------
// The clinic stores each prescription as [drug, dose, frequency, duration] (an optional 5th item is a start date).
// Like the Records tab, a prescription without its own date starts on the pet's last visit.
const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); return isoOf(d); };
const dayDiff = (a, b) => Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000);

// '14 days' -> 14, '2 weeks' -> 14, '1 month' -> 30, 'Ongoing' -> null (no end date)
export function durationDays(s) {
  const t = String(s || '').toLowerCase();
  const n = parseFloat(t);
  if (!n || /ongoing|continu|as needed|prn|lifelong|maintenance/.test(t)) return null;
  if (/week|wk/.test(t)) return Math.round(n * 7);
  if (/month|mo\b/.test(t)) return Math.round(n * 30);
  return Math.round(n);
}

// Frequency text -> default dose times and how many days apart the doses are. The owner can change the times.
export function doseScheduleFor(freq) {
  const f = String(freq || '').toLowerCase();
  if (/as needed|prn|when needed/.test(f)) return { times: [], every: 1 };
  if (/week/.test(f)) return { times: ['8:00 PM'], every: 7 };
  if (/other day|every 2 days|alternate/.test(f)) return { times: ['8:00 PM'], every: 2 };
  if (/every\s*4\s*h/.test(f)) return { times: ['6:00 AM', '10:00 AM', '2:00 PM', '6:00 PM', '10:00 PM'], every: 1 };
  if (/every\s*6\s*h|four times|4x|qid/.test(f)) return { times: ['7:00 AM', '1:00 PM', '7:00 PM', '11:00 PM'], every: 1 };
  if (/every\s*8\s*h/.test(f)) return { times: ['6:00 AM', '2:00 PM', '10:00 PM'], every: 1 };
  if (/three times|thrice|3x|tid/.test(f)) return { times: ['8:00 AM', '2:00 PM', '8:00 PM'], every: 1 };
  if (/every\s*12\s*h|twice|2x|bid/.test(f)) return { times: ['8:00 AM', '8:00 PM'], every: 1 };
  return { times: ['8:00 PM'], every: 1 }; // once daily (or not stated)
}

export function buildPrescriptions(records) {
  const today = isoOf(getToday());
  const out = [];
  records.forEach((r) => {
    (r.rx || []).forEach((x, i) => {
      const [drug, dose, freq, dur, startRaw] = x;
      if (!drug) return;
      const start = toIso(startRaw) || toIso(r.last && r.last[0]) || toIso(String(r.txd || '').replace(/^started\s+/i, '')) || today;
      const days = durationDays(dur);
      const end = days ? addDays(start, days - 1) : null;
      const status = today < start ? 'Upcoming' : end && today > end ? 'Completed' : 'Active';
      const { times, every } = doseScheduleFor(freq);
      out.push({
        id: `${r.id}-rx${i}-${String(drug).toLowerCase().replace(/[^a-z0-9]+/g, '')}`,
        petId: r.id, pet: r.name, sp: r.sp, condition: r.dx || '', drug, dose: dose || '', freq: freq || '', dur: dur || '',
        start, end, status, times, every, daysLeft: end ? dayDiff(today, end) + 1 : null,
      });
    });
  });
  const rank = { Active: 0, Upcoming: 1, Completed: 2 };
  return out.sort((a, b) => rank[a.status] - rank[b.status] || a.pet.localeCompare(b.pet));
}

// Is a dose of this prescription due on this date?
export const rxOnDay = (rx, iso) =>
  iso >= rx.start && (!rx.end || iso <= rx.end) && dayDiff(rx.start, iso) % (rx.every || 1) === 0;
export { addDays };

// ---------- offline demo data ----------
// Fixed dates (1 Nov – 31 Dec 2026). They never move with today's date. They match the vet portal's sample data
// for the demo owner, so the app looks the same offline and connected.
export const demoRecords = () => [
  {
    id: 'PT-02848', name: 'Biscuit', sp: 'Dog', breed: 'Shih Tzu', ownerName: DEMO_NAME,
    sex: '♂', age: '2 years', wt: '7.8 kg', bt: '', alg: 'Chicken', chip: 'PHL982000284655', donor: false,
    dx: 'Ear infection', sev: 'Mild', dxd: 'Nov 2, 2026',
    tx: 'Ongoing treatment as prescribed', txd: 'Started Nov 2, 2026',
    last: ['Nov 12, 2026', 'Ear recheck'], next: ['Dec 3, 2026', 'Vaccination (DHPPL booster)'],
    vx: [['DHPPL', 'Dec 3, 2025', 'Dec 3, 2026'], ['Rabies', 'Dec 3, 2025', 'Dec 3, 2026']],
    tl: [['Nov 12, 2026', 'Consultation', 'ok', 'Ear recheck.'], ['Aug 14, 2026', 'Vaccination', 'ok', 'Booster vaccination and weight check.']],
    rx: [], labs: [],
  },
  {
    id: 'PT-02846', name: 'Luna', sp: 'Cat', breed: 'Domestic Shorthair', ownerName: DEMO_NAME,
    sex: '♀', age: '5 years', wt: '4.1 kg', bt: 'Type A', alg: '', chip: 'PHL982000284601', donor: false,
    dx: 'Atopic dermatitis', sev: 'Mild', dxd: 'Oct 20, 2026',
    tx: 'Medicated shampoo + antihistamine', txd: 'Started Oct 20, 2026 • 21 days',
    last: ['Nov 18, 2026', 'Dermatitis Follow-up'], next: ['Dec 9, 2026', 'Recheck'],
    vx: [['FVRCP', 'Dec 15, 2025', 'Dec 15, 2026'], ['Rabies', 'Mar 3, 2026', 'Mar 3, 2027']],
    tl: [['Nov 18, 2026', 'Consultation', 'ok', 'Follow-up: skin improving.'], ['Oct 20, 2026', 'Consultation', 'ok', 'Itching and skin redness; dermatitis diagnosed.']],
    rx: [['Cetirizine', '1 mg/kg', 'Once daily', '14 days']],
    labs: [],
  },
];

export const demoAppts = () => [
  ['2026-11-02', '9:45 AM', 'Biscuit', 'Dog', 'Consultation', 'Ear scratching and head shaking', 'Dr. JB Cruz', 'Completed'],
  ['2026-11-12', '10:30 AM', 'Biscuit', 'Dog', 'Follow-up', 'Ear recheck', 'Dr. Monique Sequito', 'Completed'],
  ['2026-11-18', '1:30 PM', 'Luna', 'Cat', 'Follow-up', 'Dermatitis follow-up', 'Dr. Daniel Villanueva', 'Completed'],
  ['2026-11-25', '10:30 AM', 'Luna', 'Cat', 'Laboratory', 'Skin scraping', 'Dr. Daniel Villanueva', 'Confirmed'],
  ['2026-12-03', '9:45 AM', 'Biscuit', 'Dog', 'Vaccination', 'DHPPL booster and rabies', 'Dr. Monique Sequito', 'Confirmed'],
  ['2026-12-09', '2:15 PM', 'Luna', 'Cat', 'Follow-up', 'Recheck', 'Dr. JB Cruz', 'Confirmed'],
  ['2026-12-15', '11:15 AM', 'Luna', 'Cat', 'Vaccination', 'FVRCP booster', 'Dr. Daniel Villanueva', 'Pending Confirmation'],
  ['2026-12-29', '9:00 AM', 'Biscuit', 'Dog', 'Annual Check-up', 'Annual wellness exam', 'Dr. Monique Sequito', 'Pending Confirmation'],
].map(([date, time, pet, sp, svc, why, vet, status], i) => ({
  id: `demo-${i + 1}`, ownerKey: pkey(DEMO_PHONE), ownerName: DEMO_NAME, phone: DEMO_PHONE,
  pet, sp, svc, why, date, time, vet, status, src: 'clinic',
}));

// ---------- sample content that is not connected to the clinic ----------
// Sample partner pharmacies for PawPharmacy (not real partners; replace with your own).
export const PHARMACIES = [
  { id: 'ph1', name: 'VetCare Pharmacy', short: ['VetCare', 'Pharmacy'], area: 'Taguig', km: 2.1, icon: 'paw', color: '#1B8A4B', hours: '8:00 AM – 9:00 PM', delivery: true, lat: 14.5176, lng: 121.0509 },
  { id: 'ph2', name: 'PawMed Vet Pharmacy', short: ['PawMed', 'Vet Pharmacy'], area: 'Pasig', km: 4.3, icon: 'medical-bag', color: '#1A9C8C', hours: '9:00 AM – 8:00 PM', delivery: true, lat: 14.5764, lng: 121.0851 },
  { id: 'ph3', name: 'AnimalPlus Pharmacy', short: ['AnimalPlus', 'Pharmacy'], area: 'Makati', km: 5.0, icon: 'leaf', color: '#3C9A3C', hours: 'Open 24 hours', delivery: false, lat: 14.5547, lng: 121.0244 },
];

export const CLINICS = [
  { id: 'c1', name: 'Happy Paws Veterinary Clinic', city: 'San Juan, Metro Manila', km: 2.8, rating: 4.9, reviews: 612, services: ['Consultation', 'Vaccination', 'Laboratory', 'Pharmacy'], open: true, h24: false, lab: true, connected: true, lat: 14.6019, lng: 121.0355 },
  { id: 'c2', name: 'PawCare Animal Hospital', city: 'Quezon City', km: 1.2, rating: 4.8, reviews: 1245, services: ['24/7', 'Emergency', 'Laboratory'], open: true, h24: true, lab: true, connected: false, lat: 14.6760, lng: 121.0437 },
  { id: 'c3', name: 'VetLink Animal Medical Center', city: 'Makati City', km: 6.1, rating: 4.8, reviews: 412, services: ['Consultation', 'Surgery', 'Laboratory', 'Referral'], open: true, h24: false, lab: true, connected: false, lat: 14.5547, lng: 121.0244 },
  { id: 'c4', name: 'Pasig Pet Dental Care', city: 'Pasig City', km: 4.8, rating: 4.7, reviews: 216, services: ['Dental', 'Imaging'], open: false, h24: false, lab: false, connected: false, lat: 14.5764, lng: 121.0851 },
];
export const SERVICES = ['Annual Check-up', 'Follow-up', 'Consultation', 'Laboratory', 'Vaccination', 'Dental Care'];
export const TIMES = ['9:00 AM', '9:45 AM', '10:30 AM', '11:15 AM', '1:30 PM', '2:15 PM', '3:00 PM', '3:45 PM', '4:30 PM'];
export const SPECIES = ['Dog', 'Cat', 'Rabbit', 'Other'];

export const expenses = {
  ytd: 18750,
  breakdown: [
    { label: 'Consultation', pct: 40, color: '#1B8A4B' },
    { label: 'Vaccination', pct: 20, color: '#4285F4' },
    { label: 'Laboratory', pct: 15, color: '#9B6DD6' },
    { label: 'Medication', pct: 15, color: '#F4B400' },
    { label: 'Others', pct: 10, color: '#B0B0B0' },
  ],
};

export const discounts = [
  { id: 'd1', partner: 'PawCare Vet Clinic', off: '10% OFF', applies: 'Consultation & vaccines' },
  { id: 'd2', partner: 'PetGroom Spa', off: '15% OFF', applies: 'Grooming services' },
  { id: 'd3', partner: 'PetHotel PH', off: '20% OFF', applies: 'Boarding & daycare' },
];

export const categories = [
  { id: 'hotel', label: 'Hotels & Boarding', icon: 'bed-outline' },
  { id: 'grooming', label: 'Grooming & Spa', icon: 'cut-outline' },
  { id: 'daycare', label: 'Daycare', icon: 'sunny-outline' },
  { id: 'training', label: 'Training', icon: 'school-outline' },
  { id: 'shops', label: 'Shops & Supplies', icon: 'bag-handle-outline' },
  { id: 'transport', label: 'Pet Transport', icon: 'car-outline' },
  { id: 'sitting', label: 'Pet Sitting', icon: 'home-outline' },
  { id: 'adoption', label: 'Adoption', icon: 'heart-outline' },
  { id: 'memorial', label: 'Memorial', icon: 'flower-outline' },
  { id: 'more', label: 'More', icon: 'apps-outline' },
];
export const businesses = [
  { id: 'b1', name: 'PawStay Pet Hotel', cat: 'hotel', kind: 'Pet Hotel', area: 'Quezon City', rating: 4.9, reviews: 328, lat: 14.6760, lng: 121.0437 },
  { id: 'b2', name: 'Paws & Co. Grooming', cat: 'grooming', kind: 'Grooming', area: 'Timog, QC', rating: 4.8, reviews: 512, lat: 14.6349, lng: 121.0343 },
  { id: 'b3', name: 'Happy Paws Daycare', cat: 'daycare', kind: 'Daycare', area: 'San Juan', rating: 4.9, reviews: 276, lat: 14.6019, lng: 121.0355 },
];
export const offers = [
  { id: 'o1', title: '10% OFF', detail: 'Grooming services' },
  { id: 'o2', title: '15% OFF', detail: 'Pet hotel stays (min. 2 nights)' },
  { id: 'o3', title: 'Free first assessment', detail: 'Dog training' },
];
