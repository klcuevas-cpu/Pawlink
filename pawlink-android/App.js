import React, { useState, useEffect, useCallback, useMemo, useContext, createContext, useRef } from 'react';
import { ScrollView, View, Text, TextInput, Pressable, Alert, Linking, Modal, AppState, KeyboardAvoidingView, Platform, ActivityIndicator, StyleSheet, Image, Share } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { NavigationContainer } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import Constants from 'expo-constants';
import { Ionicons, MaterialCommunityIcons, FontAwesome5 } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import MapView, { Marker, Circle } from 'react-native-maps';
import {
  CONFIG, LAYOUT, APP_VERSION, DEMO_PHONE, DEMO_NAME, DEMO_PASSWORD, getToday, fmt, daysUntil, toIso, pkey, uid, normUrl, dbReq,
  normalizeRecords, buildReminders, demoRecords, demoAppts, makeAccount, checkPw, CLINICS, SERVICES, TIMES, SPECIES,
  expenses, categories, businesses, offers, PHARMACIES, buildPrescriptions, rxOnDay, addDays,
} from './data';

// Optional: the QR code on the pet profile needs `npx expo install react-native-svg` and `npm install react-native-qrcode-svg`.
let QRCode = null;
try { QRCode = require('react-native-qrcode-svg').default; } catch (e) { QRCode = null; }

// Optional extras for PawPharmacy and PawAlert. Each feature still works without its package and explains what is missing.
//   npx expo install expo-notifications expo-image-picker expo-document-picker expo-location expo-clipboard
let Notifications = null, ImagePicker = null, DocumentPicker = null, Location = null, Clipboard = null;
try { Notifications = require('expo-notifications'); } catch (e) { Notifications = null; }
try { ImagePicker = require('expo-image-picker'); } catch (e) { ImagePicker = null; }
try { DocumentPicker = require('expo-document-picker'); } catch (e) { DocumentPicker = null; }
try { Location = require('expo-location'); } catch (e) { Location = null; }
try { Clipboard = require('expo-clipboard'); } catch (e) { Clipboard = null; }
try {
  if (Notifications) Notifications.setNotificationHandler({ handleNotification: async () => ({ shouldShowAlert: true, shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }) });
} catch (e) {}

const A = {
  logo: require('./assets/logo.png'), logoHdr: require('./assets/logo-header.png'), icon: require('./assets/icon.png'),
  dog: require('./assets/pet-dog.jpg'), cat: require('./assets/pet-cat.jpg'), hero: require('./assets/hero-pets.jpg'),
};
const RATIO = { logo: 956 / 678, logoHdr: 896 / 606 };

// Android draws maps with Google Maps, which needs an API key baked into the build (see README). Expo Go has its own key.
// Without one the native map view crashes, so a card with a Google Maps link is shown instead.
const MAPS_OK = Platform.OS !== 'android' || Constants.appOwnership === 'expo'
  || !!(Constants.expoConfig && Constants.expoConfig.extra && Constants.expoConfig.extra.hasMapsKey);

const GREEN = '#1B8A4B', DARK = '#14622F', MINT = '#E6F4EA', RED = '#D93025', ROSE = '#FDE8E7', INK = '#1F2A24', CREAM = '#F6F2E6';
const peso = (n) => '₱' + String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const soon = () => Alert.alert('Coming soon', 'This part is not in the test build yet.');
const emoji = (sp) => ({ Dog: '🐶', Cat: '🐱', Rabbit: '🐰' }[sp] || '🐾');
const petImg = (sp) => (sp === 'Dog' ? A.dog : sp === 'Cat' ? A.cat : null);
const pad = (n) => String(n).padStart(2, '0');
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const minutes = (t) => { const [a, p] = t.split(' '); let [h, m] = a.split(':').map(Number); if (p === 'PM' && h < 12) h += 12; if (p === 'AM' && h === 12) h = 0; return h * 60 + m; };
const byWhen = (a, b) => (a.date || '').localeCompare(b.date || '') || minutes(a.time || '12:00 AM') - minutes(b.time || '12:00 AM');
const nowTime = () => { const d = new Date(); const h = d.getHours(); return `${h % 12 || 12}:${pad(d.getMinutes())} ${h >= 12 ? 'PM' : 'AM'}`; };
const dateAt = (iso, t) => { const d = new Date(iso + 'T00:00:00'); const m = minutes(t); d.setHours(Math.floor(m / 60), m % 60, 0, 0); return d; };
const mergeById = (local, cloud) => {
  const m = new Map((local || []).map((x) => [x.id, x]));
  (cloud || []).forEach((x) => { if (x && x.id) m.set(x.id, { ...(m.get(x.id) || {}), ...x }); });
  return [...m.values()];
};
const vals = (o) => Object.values(o || {}).filter((x) => x && x.id);

// Dose helpers (PawPharmacy). `over` holds the owner's own dose times per prescription.
const timesOf = (rx, over) => (over && over[rx.id]) || rx.times;
const dosesOn = (rxs, iso, over) =>
  rxs.filter((rx) => rxOnDay(rx, iso))
    .flatMap((rx) => timesOf(rx, over).map((t) => ({ key: `${rx.id}@${t}`, rx, time: t, iso })))
    .sort((a, b) => minutes(a.time) - minutes(b.time));
const nextDose = (rx, over, log) => {
  const today = isoOf(getToday());
  for (let d = 0; d < 8; d++) {
    const iso = addDays(today, d);
    const hit = dosesOn([rx], iso, over).find((x) => !(log[iso] || {})[x.key]);
    if (hit) return { ...hit, label: d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : fmt(iso), late: d === 0 && dateAt(iso, hit.time) < new Date() };
  }
  return null;
};
// Phone notifications for the next 14 days of doses (stays under the phone's limit of pending notifications).
async function ensureDoseChannel() {
  if (Platform.OS !== 'android' || !Notifications) return;
  await Notifications.setNotificationChannelAsync('doses', {
    name: 'Dose reminders', description: 'Reminds you when a pet medicine is due',
    importance: Notifications.AndroidImportance.HIGH, vibrationPattern: [0, 250, 250, 250], lightColor: '#1B8A4B',
  });
}
async function scheduleDoses(rxs, over, log) {
  if (!Notifications) return;
  await ensureDoseChannel();
  const all = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(all.filter((n) => String(n.identifier).startsWith('pawdose-')).map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)));
  const now = new Date(), today = isoOf(getToday()), out = [];
  for (let d = 0; d < 14 && out.length < 50; d++) {
    const iso = addDays(today, d);
    dosesOn(rxs, iso, over).forEach((x) => { const when = dateAt(iso, x.time); if (when > now && !(log[iso] || {})[x.key]) out.push({ ...x, when }); });
  }
  const T = Notifications.SchedulableTriggerInputTypes;
  for (const [i, x] of out.slice(0, 50).entries()) {
    await Notifications.scheduleNotificationAsync({
      identifier: `pawdose-${i}`,
      content: { title: `💊 ${x.rx.pet}: ${x.rx.drug}`, body: `Time for ${x.rx.dose || 'the dose'}${x.rx.freq ? ` (${x.rx.freq.toLowerCase()})` : ''}. Tick it off in PawPharmacy.` },
      trigger: T ? { type: T.DATE, date: x.when, channelId: 'doses' } : { date: x.when, channelId: 'doses' },
    });
  }
}

const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; };

/* =========================================================
   Cloud connection + accounts
   ========================================================= */
const Ctx = createContext(null);
const useCloud = () => useContext(Ctx);
const STORE = '@pawlink-owner-v1', ACC = '@pawlink-accounts-v1', EXTRA = '@pawlink-extras-v1:';
const EMPTY_EX = { orders: [], alerts: [], uploads: [], log: {}, times: {}, notify: false };

function CloudProvider({ children }) {
  const [loaded, setLoaded] = useState(false);
  const [dbUrl, setDbUrlState] = useState(CONFIG.DB_URL);
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [records, setRecords] = useState([]);
  const [appts, setAppts] = useState([]);
  const [sos, setSos] = useState([]);
  const [status, setStatus] = useState({ state: 'off', msg: 'Offline demo', at: null });
  const key = pkey(phone);
  const sentMeta = useRef(false);

  // PawPharmacy + PawAlert data, kept on the phone per owner (and synced to the clinic database when connected).
  const [ex, setEx] = useState(EMPTY_EX);
  const exKey = useRef('');
  useEffect(() => {
    exKey.current = '';
    setEx(EMPTY_EX);
    if (!key) return undefined;
    let live = true;
    AsyncStorage.getItem(EXTRA + key)
      .then((raw) => {
        if (!live) return;
        if (raw) {
          const v = JSON.parse(raw);
          setEx((e) => ({ ...EMPTY_EX, ...v, orders: mergeById(v.orders, e.orders), alerts: mergeById(v.alerts, e.alerts), uploads: mergeById(v.uploads, e.uploads) }));
        }
        exKey.current = key;
      })
      .catch(() => { exKey.current = key; });
    return () => { live = false; };
  }, [key]);
  useEffect(() => {
    if (exKey.current && exKey.current === key) AsyncStorage.setItem(EXTRA + key, JSON.stringify(ex)).catch(() => {});
  }, [ex, key]);
  const listSetter = (field) => (fn) => setEx((e) => ({ ...e, [field]: fn(e[field]) }));
  const setOrders = listSetter('orders'), setAlerts = listSetter('alerts'), setUploads = listSetter('uploads');

  useEffect(() => {
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(STORE);
        if (raw) {
          const v = JSON.parse(raw);
          if (v.dbUrl) setDbUrlState(v.dbUrl);
          setPhone(v.phone || ''); setName(v.name || ''); setEmail(v.email || '');
        }
      } catch (e) {}
      setLoaded(true);
    })();
  }, []);

  const save = (patch) =>
    AsyncStorage.getItem(STORE)
      .then((raw) => AsyncStorage.setItem(STORE, JSON.stringify({ ...(raw ? JSON.parse(raw) : {}), ...patch })))
      .catch(() => {});

  const pull = useCallback(async () => {
    if (!key) return;
    if (!dbUrl) {
      const demo = key === pkey(DEMO_PHONE);
      setRecords(demo ? demoRecords() : []);
      setAppts((a) => [...(demo ? demoAppts() : []), ...a.filter((x) => x.src === 'owner')]);
      setStatus({ state: 'off', msg: 'Offline demo: not connected to a clinic', at: null });
      return;
    }
    try {
      const [r, a, e, m] = await Promise.all([dbReq(dbUrl, `/records/${key}`), dbReq(dbUrl, `/appointments/${key}`), dbReq(dbUrl, `/sos/${key}`), dbReq(dbUrl, '/meta/portal')]);
      const [o, al, up] = await Promise.all(['orders', 'alerts', 'rxuploads'].map((c) => dbReq(dbUrl, `/${c}/${key}`).catch(() => null)));
      setEx((x) => ({ ...x, orders: mergeById(x.orders, vals(o)), alerts: mergeById(x.alerts, vals(al)), uploads: mergeById(x.uploads, vals(up)) }));
      setRecords(normalizeRecords(r));
      setAppts(Object.values(a || {}).filter((x) => x && x.id));
      setSos(Object.values(e || {}).filter((x) => x && x.id));
      setStatus({ state: 'ok', msg: 'Connected to the clinic', at: new Date(), portal: !!(m && m.layout === LAYOUT) });
      if (!sentMeta.current) {
        sentMeta.current = true;
        dbReq(dbUrl, '/meta/app', 'PUT', { layout: LAYOUT, v: APP_VERSION, platform: Platform.OS, at: new Date().toISOString() }).catch(() => { sentMeta.current = false; });
      }
    } catch (err) {
      setStatus((s0) => ({ ...s0, state: 'error', msg: String(err.message || err) }));
    }
  }, [dbUrl, key]);

  useEffect(() => {
    if (!key) return undefined;
    pull();
    const t = setInterval(() => { if (AppState.currentState === 'active') pull(); }, 6000);
    return () => clearInterval(t);
  }, [pull, key]);

  const send = async (collection, obj, setList) => {
    setList((l) => [...l, obj]);
    if (!dbUrl) return;
    try {
      await dbReq(dbUrl, `/${collection}/${key}/${obj.id}`, 'PUT', obj);      // the owner's own copy (status updates land here)
      await dbReq(dbUrl, `/inbox/${collection}/${obj.id}`, 'PUT', obj);       // the request the clinic portal picks up
    } catch (err) {
      setList((l) => l.filter((x) => x.id !== obj.id));
      throw err;
    }
  };
  const base = () => ({ ownerKey: key, ownerName: name, phone, created: new Date().toISOString() });
  // Replace an item the owner already sent (e.g. a lost-pet alert marked as found).
  const resend = async (collection, setList, obj, patch) => {
    const full = { ...obj, ...patch, updated: new Date().toISOString() };
    setList((l) => l.map((x) => (x.id === obj.id ? full : x)));
    if (!dbUrl) return;
    try {
      await dbReq(dbUrl, `/${collection}/${key}/${obj.id}`, 'PUT', full);
      await dbReq(dbUrl, `/inbox/${collection}/${obj.id}`, 'PUT', full);
    } catch (err) {
      setList((l) => l.map((x) => (x.id === obj.id ? obj : x)));
      throw err;
    }
  };

  // Keep phone reminders in step with the active prescriptions, the owner's dose times and what is ticked off.
  const rxActive = useMemo(() => buildPrescriptions(records).filter((x) => x.status === 'Active'), [records]);
  const doseSig = JSON.stringify([ex.notify, key, rxActive.map((r) => [r.id, r.start, r.end, r.every]), ex.times, ex.log[isoOf(getToday())] || {}]);
  useEffect(() => {
    if (!loaded || !Notifications) return;
    scheduleDoses(ex.notify && key ? rxActive : [], ex.times, ex.log).catch(() => {});
  }, [doseSig, loaded]);

  // ----- accounts: a salted password hash is stored in the test database (or on the phone when offline) -----
  const getAcc = async (k) => {
    if (dbUrl) return dbReq(dbUrl, `/accounts/${k}`);
    const raw = await AsyncStorage.getItem(ACC);
    return (raw ? JSON.parse(raw) : {})[k] || null;
  };
  const putAcc = async (acc) => {
    if (dbUrl) return dbReq(dbUrl, `/accounts/${acc.key}`, 'PUT', acc);
    const raw = await AsyncStorage.getItem(ACC);
    const m = raw ? JSON.parse(raw) : {};
    m[acc.key] = acc;
    await AsyncStorage.setItem(ACC, JSON.stringify(m));
    return acc;
  };
  const enter = (acc) => {
    setPhone(acc.phone); setName(acc.name); setEmail(acc.email || '');
    setRecords([]); setAppts([]); setSos([]); sentMeta.current = false;
    save({ phone: acc.phone, name: acc.name, email: acc.email || '' });
  };

  const value = {
    loaded, dbUrl, phone, name, email, records, appts, sos, status, key,
    register: async ({ name: n, phone: p, email: em, pw }) => {
      if (!pkey(p)) throw new Error('Enter a valid mobile number, for example 0917 123 4567.');
      if (!n.trim()) throw new Error('Enter your name.');
      if (pw.length < 6) throw new Error('Use at least 6 characters for the password.');
      let exists;
      try { exists = await getAcc(pkey(p)); } catch (e) { throw new Error('Could not reach the database. Check the clinic connection.'); }
      if (exists) throw new Error('An account with this number already exists. Log in instead.');
      const acc = makeAccount({ name: n.trim(), phone: p.trim(), email: em.trim(), pw });
      try { await putAcc(acc); } catch (e) { throw new Error('Could not save the account: ' + String(e.message || e)); }
      enter(acc);
    },
    login: async (p, pw) => {
      const k = pkey(p);
      if (!k) throw new Error('Enter the mobile number you registered with.');
      if (k === pkey(DEMO_PHONE) && pw === DEMO_PASSWORD) { enter({ name: DEMO_NAME, phone: DEMO_PHONE, email: 'marie@pawlink.test' }); return; }
      let acc;
      try { acc = await getAcc(k); } catch (e) { throw new Error('Could not reach the database. Check the clinic connection.'); }
      if (!checkPw(acc, pw)) throw new Error('Mobile number or password is incorrect.');
      enter(acc);
    },
    signInDemo: () => enter({ name: DEMO_NAME, phone: DEMO_PHONE, email: 'marie@pawlink.test' }),
    signOut: () => { setPhone(''); setName(''); setEmail(''); setRecords([]); setAppts([]); setSos([]); save({ phone: '', name: '', email: '' }); },
    setDbUrl: (u) => { const v = normUrl(u); setDbUrlState(v); save({ dbUrl: v }); },
    refresh: pull,
    bookAppointment: (f) => send('appointments', { id: uid('o-'), vet: 'Unassigned', status: 'Pending Confirmation', src: 'owner', ...base(), ...f }, setAppts),
    sendSOS: (f) => send('sos', { id: uid('s-'), state: 'open', ...base(), ...f }, setSos),
    // ----- PawPharmacy -----
    ex,
    orders: ex.orders, alerts: ex.alerts, uploads: ex.uploads,
    orderMeds: (f) => send('orders', { id: uid('m-'), status: 'Pending Confirmation', ...base(), ...f }, setOrders),
    uploadRx: async ({ b64, uri, ...f }) => {
      const obj = { id: uid('u-'), status: dbUrl ? 'Sent to clinic' : 'Saved on this phone', ...base(), ...f, hasImage: !!b64 };
      setUploads((l) => [...l, { ...obj, uri }]);
      if (!dbUrl) return obj;
      try {
        await dbReq(dbUrl, `/rxuploads/${key}/${obj.id}`, 'PUT', obj);                       // the owner's copy (no image)
        await dbReq(dbUrl, `/inbox/rxuploads/${obj.id}`, 'PUT', b64 ? { ...obj, img: b64 } : obj); // what the clinic picks up
      } catch (err) {
        setUploads((l) => l.filter((x) => x.id !== obj.id));
        throw err;
      }
      return obj;
    },
    toggleDose: (iso, k) => setEx((e) => {
      const day = { ...(e.log[iso] || {}) };
      if (day[k]) delete day[k]; else day[k] = new Date().toISOString();
      const keep = addDays(isoOf(getToday()), -45);
      const log = Object.fromEntries(Object.entries({ ...e.log, [iso]: day }).filter(([d]) => d >= keep));
      return { ...e, log };
    }),
    setDoseTimes: (rxId, times) => setEx((e) => ({ ...e, times: { ...e.times, [rxId]: times } })),
    enableReminders: async () => {
      if (!Notifications) throw new Error('Phone reminders need one extra package. In the project folder run:\n\nnpx expo install expo-notifications');
      await ensureDoseChannel();
      const cur = await Notifications.getPermissionsAsync();
      let ok = cur.granted || cur.status === 'granted';
      if (!ok) { const r = await Notifications.requestPermissionsAsync(); ok = r.granted || r.status === 'granted'; }
      if (!ok) throw new Error('Notifications are turned off for PawLink. Turn them on in your phone settings.');
      setEx((e) => ({ ...e, notify: true }));
    },
    disableReminders: () => setEx((e) => ({ ...e, notify: false })),
    // ----- PawAlert -----
    reportLost: (f) => send('alerts', { id: uid('a-'), state: 'lost', ...base(), ...f }, setAlerts),
    updateAlert: (obj, patch) => resend('alerts', setAlerts, obj, patch),
    addPet: async (f) => {
      if (!dbUrl) throw new Error('Not connected to a clinic. Set the clinic connection in Profile first.');
      const id = uid('p-');
      await dbReq(dbUrl, `/inbox/pets/${id}`, 'PUT', { id, ...base(), ...f });
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/* =========================================================
   Shared building blocks
   ========================================================= */
const TONE = { ok: [MINT, GREEN], warn: ['#FFF1CC', '#8A5A00'], bad: [ROSE, RED], info: ['#E1ECFD', '#1A56B0'], mute: ['#ECEFF0', '#5F6B64'] };
const STATUS_TONE = {
  Confirmed: 'ok', 'Pending Confirmation': 'warn', Waiting: 'info', 'In Progress': 'warn', Completed: 'mute', Cancelled: 'bad',
  Active: 'ok', Upcoming: 'info', 'Ready for Pickup': 'ok', 'Out for Delivery': 'info', Delivered: 'mute', 'Sent to clinic': 'info',
  'Saved on this phone': 'mute', Verified: 'ok', Rejected: 'bad',
};
const Pill = ({ text, tone }) => {
  const [bg, fg] = TONE[tone || STATUS_TONE[text] || 'mute'];
  return <View style={[s.pill, { backgroundColor: bg }]}><Text style={{ color: fg, fontWeight: '600', fontSize: 12 }}>{text}</Text></View>;
};
const PetPhoto = ({ sp, size = 52, radius }) => {
  const r = radius === undefined ? size / 2 : radius;
  return petImg(sp)
    ? <Image source={petImg(sp)} style={{ width: size, height: size, borderRadius: r }} />
    : <View style={{ width: size, height: size, borderRadius: r, backgroundColor: MINT, alignItems: 'center', justifyContent: 'center' }}><Text style={{ fontSize: size * 0.5 }}>{emoji(sp)}</Text></View>;
};
const Banner = () => {
  const { status, refresh } = useCloud();
  const c = { ok: [MINT, GREEN], off: ['#ECEFF0', '#5F6B64'], error: [ROSE, RED] }[status.state];
  const when = status.at ? ` · synced ${pad(status.at.getHours())}:${pad(status.at.getMinutes())}:${pad(status.at.getSeconds())}` : '';
  return (
    <Pressable onPress={refresh} style={[s.banner, { backgroundColor: c[0] }]}>
      <Text style={{ color: c[1], fontWeight: '600', fontSize: 12 }}>● {status.msg}{when}{status.state === 'ok' && status.portal === false ? '\nClinic portal not detected yet: open it and connect it to the same database.' : ''}</Text>
    </Pressable>
  );
};
const Screen = ({ children, title, back, right }) => {
  const { records } = useCloud();
  const bell = () => {
    const r = buildReminders(records).filter((x) => daysUntil(x.due) >= 0).slice(0, 4);
    Alert.alert('Notifications', r.length ? r.map((x) => `${x.pet}: ${x.title} (${fmt(x.due)})`).join('\n') : 'No upcoming reminders.');
  };
  return (
    <SafeAreaView style={s.screen} edges={['top']}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding" enabled={Platform.OS === 'android'}>
      <ScrollView contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled">
        <View style={[s.row, { marginBottom: 8 }]}>
          {back ? <Pressable onPress={back} hitSlop={10}><Ionicons name="chevron-back" size={26} color={INK} /></Pressable> : <Image source={A.logoHdr} style={{ height: 30, width: 30 * RATIO.logoHdr }} resizeMode="contain" />}
          {title ? <Text style={s.navTitle}>{title}</Text> : <View />}
          {right || <Pressable onPress={bell} hitSlop={10}><Ionicons name="notifications-outline" size={24} color={INK} /></Pressable>}
        </View>
        <Banner />
        {children}
      </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};
const Card = ({ title, action, onAction, children }) => (
  <View style={s.card}>
    {title ? (
      <View style={s.row}>
        <Text style={s.h2}>{title}</Text>
        {action ? <Pressable onPress={onAction}><Text style={s.link}>{action}</Text></Pressable> : null}
      </View>
    ) : null}
    {children}
  </View>
);
const SafeMap = ({ children, style, ...p }) => (MAPS_OK
  ? <MapView style={style} toolbarEnabled={false} {...p}>{children}</MapView>
  : (
    <View style={[style, { backgroundColor: MINT, alignItems: 'center', justifyContent: 'center', padding: 12 }]}>
      <Ionicons name="map-outline" size={32} color={GREEN} />
      <Text style={[s.muted, { textAlign: 'center' }]}>The in-app map needs a Google Maps key in this build.</Text>
      <Pressable onPress={() => Linking.openURL('https://www.google.com/maps/search/?api=1&query=veterinary+clinic+near+me').catch(() => {})}><Text style={s.link}>Open Google Maps ›</Text></Pressable>
    </View>
  ));
const Btn = ({ label, onPress, kind, busy, style }) => (
  <Pressable onPress={busy ? undefined : onPress} style={[s.btn, kind === 'ghost' && s.btnGhost, kind === 'red' && { backgroundColor: RED }, style]}>
    {busy ? <ActivityIndicator color={kind === 'ghost' ? GREEN : '#fff'} /> : <Text style={[s.btnText, kind === 'ghost' && { color: GREEN }]}>{label}</Text>}
  </Pressable>
);
const Field = ({ label, ...p }) => (
  <View style={{ marginTop: 12 }}>
    <Text style={s.label}>{label}</Text>
    <TextInput style={[s.input, p.multiline && Platform.OS === 'android' && { minHeight: 84, textAlignVertical: 'top' }]} placeholderTextColor="#9AA8A0" autoCapitalize="none" autoCorrect={false} {...p} />
  </View>
);
const Chips = ({ label, options, value, onChange }) => (
  <View style={{ marginTop: 12 }}>
    {label ? <Text style={s.label}>{label}</Text> : null}
    <View style={s.chipRow}>
      {options.map((o) => {
        const v = typeof o === 'string' ? o : o.value, l = typeof o === 'string' ? o : o.label;
        return (
          <Pressable key={v} onPress={() => onChange(v)} style={[s.chip, value === v && s.chipOn]}>
            <Text style={{ color: value === v ? '#fff' : GREEN, fontWeight: '600' }}>{l}</Text>
          </Pressable>
        );
      })}
    </View>
  </View>
);
const Sheet = ({ visible, title, onClose, children }) => (
  <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
    <SafeAreaProvider>
    <SafeAreaView style={s.screen}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <View style={[s.row, { padding: 16 }]}>
          <Text style={s.h1}>{title}</Text>
          <Pressable onPress={onClose}><Text style={s.link}>Close</Text></Pressable>
        </View>
        <ScrollView contentContainerStyle={{ padding: 16, paddingTop: 0 }} keyboardShouldPersistTaps="handled">{children}</ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
    </SafeAreaProvider>
  </Modal>
);
const DuePill = ({ days }) => {
  const [bg, fg] = days <= 7 ? TONE.bad : days <= 30 ? TONE.warn : TONE.ok;
  return <View style={[s.pill, { backgroundColor: bg }]}><Text style={{ color: fg, fontWeight: '600', fontSize: 12 }}>{days < 0 ? `Overdue ${-days}d` : `Due in ${days}d`}</Text></View>;
};
const ReminderRow = ({ r }) => (
  <View style={[s.row, s.rowItem]}>
    <Ionicons name={r.icon} size={26} color={GREEN} style={{ marginRight: 12 }} />
    <View style={{ flex: 1 }}>
      <Text style={s.bold}>{r.title}</Text>
      <Text style={s.muted}>{r.pet} · {fmt(r.due)}</Text>
    </View>
    <DuePill days={daysUntil(r.due)} />
  </View>
);

/* =========================================================
   Welcome, log in, create account (the owner's way in)
   ========================================================= */
function ConnectionSheet({ visible, onClose }) {
  const { dbUrl, setDbUrl } = useCloud();
  const [url, setUrl] = useState(dbUrl);
  return (
    <Sheet visible={visible} title="Clinic connection" onClose={onClose}>
      <Text style={s.muted}>Paste the database URL the clinic portal uses. Leave it empty for the offline demo.</Text>
      <Field label="Database URL" value={url} onChangeText={setUrl} placeholder="https://your-project-default-rtdb.firebaseio.com" keyboardType="url" />
      <View style={{ height: 16 }} />
      <Btn label="Save" onPress={() => { setDbUrl(url); onClose(); }} />
    </Sheet>
  );
}

function AuthGate() {
  const { login, register, signInDemo } = useCloud();
  const [view, setView] = useState('welcome');
  const [conn, setConn] = useState(false);
  const [f, setF] = useState({ name: '', phone: '', email: '', pw: '', pw2: '' });
  const [busy, setBusy] = useState(false);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const run = async (fn) => {
    setBusy(true);
    try { await fn(); } catch (e) { Alert.alert('Could not continue', String(e.message || e)); }
    setBusy(false);
  };
  const Back = () => <Pressable onPress={() => setView('welcome')} hitSlop={10}><Ionicons name="chevron-back" size={26} color={INK} /></Pressable>;
  return (
    <SafeAreaView style={s.cream}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding" enabled={Platform.OS === 'android'}>
      <ScrollView contentContainerStyle={{ padding: 24, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
        {view === 'welcome' ? (
          <View style={{ alignItems: 'center' }}>
            <Image source={A.logo} style={{ width: 230, height: 230 / RATIO.logo }} resizeMode="contain" />
            <Image source={A.hero} style={s.welcomeHero} resizeMode="cover" />
            <Text style={s.welcomeH}>Your pet’s health,{'\n'}all in one place.</Text>
            <View style={s.featRow}>
              {[['clipboard-outline', 'Health\nRecords'], ['calendar-outline', 'Reminders\n& Bookings'], ['location-outline', 'Find\nVet Care']].map(([ic, t]) => (
                <View key={ic} style={s.feat}><Ionicons name={ic} size={30} color={DARK} /><Text style={s.featText}>{t}</Text></View>
              ))}
            </View>
            <Btn label="Create an Account" onPress={() => setView('register')} style={{ alignSelf: 'stretch' }} />
            <Btn kind="ghost" label="Log In" onPress={() => setView('login')} style={{ alignSelf: 'stretch', marginTop: 10 }} />
            <Pressable onPress={() => setConn(true)}><Text style={[s.link, { marginTop: 18 }]}>⚙ Clinic connection</Text></Pressable>
          </View>
        ) : view === 'login' ? (
          <View>
            <Back />
            <Image source={A.logo} style={{ width: 170, height: 170 / RATIO.logo, alignSelf: 'center' }} resizeMode="contain" />
            <Text style={s.h1}>Log in</Text>
            <Field label="Mobile number" value={f.phone} onChangeText={set('phone')} placeholder="0918 432 1199" keyboardType="phone-pad" />
            <Field label="Password" value={f.pw} onChangeText={set('pw')} secureTextEntry />
            <View style={{ height: 16 }} />
            <Btn label="Log In" busy={busy} onPress={() => run(() => login(f.phone, f.pw))} />
            <Btn kind="ghost" label={`Use demo owner (${DEMO_NAME})`} onPress={signInDemo} style={{ marginTop: 10 }} />
            <Text style={[s.muted, { marginTop: 10, textAlign: 'center' }]}>Demo password: {DEMO_PASSWORD}</Text>
            <Pressable onPress={() => setView('register')}><Text style={[s.link, { marginTop: 14, textAlign: 'center' }]}>New here? Create an account</Text></Pressable>
          </View>
        ) : (
          <View>
            <Back />
            <Text style={s.h1}>Create an account</Text>
            <Text style={s.muted}>Use the mobile number your clinic has on file, so your pets appear in the app.</Text>
            <Field label="Your name" value={f.name} onChangeText={set('name')} autoCapitalize="words" />
            <Field label="Mobile number" value={f.phone} onChangeText={set('phone')} keyboardType="phone-pad" placeholder="0917 123 4567" />
            <Field label="Email (optional)" value={f.email} onChangeText={set('email')} keyboardType="email-address" />
            <Field label="Password (6 or more characters)" value={f.pw} onChangeText={set('pw')} secureTextEntry />
            <Field label="Confirm password" value={f.pw2} onChangeText={set('pw2')} secureTextEntry />
            <View style={{ height: 16 }} />
            <Btn label="Create account" busy={busy} onPress={() => { if (f.pw !== f.pw2) return Alert.alert('Passwords do not match'); run(() => register(f)); }} />
            <Text style={[s.muted, { marginTop: 12, fontSize: 12 }]}>Test build: the password is stored as a salted hash in your test database. Don’t use a password you use elsewhere.</Text>
          </View>
        )}
      </ScrollView>
      </KeyboardAvoidingView>
      <ConnectionSheet visible={conn} onClose={() => setConn(false)} />
    </SafeAreaView>
  );
}

/* =========================================================
   Forms sent to the clinic portal
   ========================================================= */
function SosSheet({ visible, onClose }) {
  const { records, sendSOS } = useCloud();
  const [pet, setPet] = useState('');
  const [kind, setKind] = useState('Emergency Consultation');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const p = records.find((r) => r.name === (pet || (records[0] && records[0].name)));
    if (!p) return Alert.alert('Add a pet first');
    if (!note.trim()) return Alert.alert('Describe what is happening');
    setBusy(true);
    try {
      await sendSOS({ pet: p.name, sp: p.sp, breed: p.breed || '', kind, note: note.trim() });
      setNote(''); onClose();
      Alert.alert('PawSOS sent', 'The clinic has been alerted. If your pet is in immediate danger, also call the clinic now.');
    } catch (e) { Alert.alert('Could not send', String(e.message || e)); }
    setBusy(false);
  };
  return (
    <Sheet visible={visible} title="🚨 Request assistance" onClose={onClose}>
      <Chips label="Pet" options={records.map((r) => r.name)} value={pet || (records[0] && records[0].name)} onChange={setPet} />
      <Chips label="What do you need?" options={['Emergency Consultation', 'Blood Transfusion']} value={kind} onChange={setKind} />
      <Field label="What is happening?" value={note} onChangeText={setNote} placeholder="e.g. hit by a car, bleeding, not breathing well" autoCapitalize="sentences" multiline />
      <View style={{ height: 16 }} />
      <Btn kind="red" label="Send emergency request" onPress={submit} busy={busy} />
    </Sheet>
  );
}

function AddPetSheet({ visible, onClose }) {
  const { addPet } = useCloud();
  const [nm, setNm] = useState('');
  const [sp, setSp] = useState('Dog');
  const [br, setBr] = useState('');
  const [dob, setDob] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!nm.trim()) return Alert.alert('Add your pet’s name');
    if (dob && !/^\d{4}-\d{2}-\d{2}$/.test(dob)) return Alert.alert('Birthday format', 'Use YYYY-MM-DD, for example 2021-06-30.');
    setBusy(true);
    try {
      await addPet({ name: nm.trim(), sp, breed: br.trim(), dob });
      setNm(''); setBr(''); setDob(''); onClose();
      Alert.alert('Sent to the clinic', 'Your pet appears here after the clinic portal picks it up (usually within a few seconds while the portal is open).');
    } catch (e) { Alert.alert('Could not send', String(e.message || e)); }
    setBusy(false);
  };
  return (
    <Sheet visible={visible} title="Add my pet" onClose={onClose}>
      <Field label="Pet name" value={nm} onChangeText={setNm} autoCapitalize="words" />
      <Chips label="Species" options={SPECIES} value={sp} onChange={setSp} />
      <Field label="Breed (optional)" value={br} onChangeText={setBr} autoCapitalize="words" />
      <Field label="Birthday (optional, YYYY-MM-DD)" value={dob} onChangeText={setDob} placeholder="2021-06-30" />
      <View style={{ height: 16 }} />
      <Btn label="Send to clinic" onPress={submit} busy={busy} />
    </Sheet>
  );
}

const SOS_TEXT = { open: 'Sent · waiting for the clinic', accepted: 'Accepted by the clinic', declined: 'Clinic could not accept: please call them', handled: 'The clinic has responded' };
const SOS_TONE = { open: 'warn', accepted: 'ok', declined: 'bad', handled: 'info' };

/* =========================================================
   Screens (layout follows the PawLink owner-app design)
   ========================================================= */
function Home({ navigation }) {
  const { name, records, appts, sos, alerts, ex } = useCloud();
  const [pet, setPet] = useState(false);
  const lost = alerts.filter((x) => x.state === 'lost');
  const todayDoses = dosesOn(buildPrescriptions(records).filter((x) => x.status === 'Active'), isoOf(getToday()), ex.times);
  const given = todayDoses.filter((x) => (ex.log[isoOf(getToday())] || {})[x.key]).length;
  const todayIso = isoOf(getToday());
  const next = [...appts].filter((a) => a.date >= todayIso && !['Cancelled', 'Completed'].includes(a.status)).sort(byWhen)[0];
  const openSos = sos.filter((x) => x.state === 'open');
  const tiles = [
    { t: 'PawPass', sub: 'Pet Records', icon: 'document-text-outline', bg: '#D9F0EA', go: () => navigation.navigate('Pets', { tab: 'Records' }) },
    { t: 'PawSOS', sub: 'Emergency', icon: 'alert-circle-outline', bg: '#FCE4E4', go: () => navigation.navigate('PawSOS'), red: true },
    { t: 'Find a Clinic', sub: '', icon: 'location-outline', bg: '#E3E9FB', go: () => navigation.navigate('Clinics') },
    { t: 'PawMarket', sub: 'Pet Services', icon: 'storefront-outline', bg: '#ECE5FA', go: () => navigation.navigate('Community') },
    { t: 'PawPharmacy', sub: 'Prescriptions & Meds', icon: 'medical-outline', bg: '#E1F3E6', go: () => navigation.navigate('PawPharmacy') },
    { t: 'PawAlert', sub: 'Lost Pet Alerts', icon: 'megaphone-outline', bg: '#FFF1CC', go: () => navigation.navigate('PawAlert') },
  ];
  return (
    <Screen>
      <View style={s.homeHero}>
        <View style={{ flex: 1, padding: 16, justifyContent: 'center' }}>
          <Text style={s.greet}>{greeting()},{'\n'}{name.split(' ')[0]}!</Text>
        </View>
        <Image source={A.hero} style={s.homeHeroImg} resizeMode="cover" />
      </View>
      {openSos.length ? (
        <Card title="🚨 Emergency request">
          {openSos.map((x) => <Text key={x.id} style={s.muted}>{x.pet}: {SOS_TEXT[x.state]}</Text>)}
        </Card>
      ) : null}
      {lost.map((x) => (
        <Pressable key={x.id} onPress={() => navigation.navigate('PawAlert', { pet: x.pet })} style={[s.alertBanner, { marginTop: 12, paddingVertical: 12 }]}>
          <MaterialCommunityIcons name="bullhorn" size={30} color="#fff" />
          <View style={{ flex: 1, marginLeft: 12 }}>
            <Text style={{ color: '#fff', fontWeight: '800', fontSize: 16 }}>Lost pet alert: {x.pet}</Text>
            <Text style={{ color: '#FFE3E0' }}>Last seen {x.place} · tap to share again</Text>
          </View>
        </Pressable>
      ))}
      {todayDoses.length ? (
        <Card title="💊 Today's doses" action="Open ›" onAction={() => navigation.navigate('PawPharmacy')}>
          <Text style={s.muted}>{given} of {todayDoses.length} given{given < todayDoses.length ? ` · next: ${todayDoses.find((x) => !(ex.log[isoOf(getToday())] || {})[x.key]).rx.drug} at ${todayDoses.find((x) => !(ex.log[isoOf(getToday())] || {})[x.key]).time}` : ' · all done for today'}</Text>
        </Card>
      ) : null}
      {next ? (
        <Card title="Next appointment" action="View all" onAction={() => navigation.navigate('Bookings')}>
          <View style={[s.row, s.rowItem]}>
            <View style={{ flex: 1 }}>
              <Text style={s.bold}>{next.svc} · {next.pet}</Text>
              <Text style={s.muted}>{fmt(next.date)} · {next.time}</Text>
            </View>
            <Pill text={next.status} />
          </View>
        </Card>
      ) : null}
      <View style={[s.row, { marginTop: 14 }]}>
        <Text style={s.h2}>My Pets</Text>
        <Pressable onPress={() => navigation.navigate('Pets')}><Text style={s.link}>View All ›</Text></Pressable>
      </View>
      <View style={s.card}>
        {records.length ? records.map((p) => (
          <Pressable key={p.id || p.name} style={[s.row, s.rowItem]} onPress={() => navigation.navigate('Pets', { pet: p.name })}>
            <PetPhoto sp={p.sp} size={52} radius={12} />
            <View style={{ flex: 1, marginLeft: 12 }}>
              <Text style={s.h2}>{p.name}</Text>
              <Text style={s.muted}>{p.sp} · {p.age || 'age not recorded'}</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={INK} />
          </Pressable>
        )) : <Text style={s.muted}>No pets linked to your number yet.</Text>}
        <Pressable onPress={() => setPet(true)} style={{ paddingTop: 8 }}><Text style={s.link}>＋ Add my pet</Text></Pressable>
      </View>
      <View style={s.grid}>
        {tiles.map((t) => (
          <Pressable key={t.t} onPress={t.go} style={[s.tile, { backgroundColor: t.bg }]}>
            <Ionicons name={t.icon} size={28} color={t.red ? RED : DARK} />
            <View><Text style={s.tileTitle}>{t.t}</Text>{t.sub ? <Text style={s.tileSub}>{t.sub}</Text> : null}</View>
          </Pressable>
        ))}
      </View>
      <AddPetSheet visible={pet} onClose={() => setPet(false)} />
    </Screen>
  );
}

const InfoRow = ({ icon, label, value }) => (
  <View style={s.infoRow}>
    <View style={s.infoIcon}><Ionicons name={icon} size={20} color={GREEN} /></View>
    <View style={{ flex: 1 }}><Text style={s.bold}>{label}</Text><Text style={s.muted}>{value}</Text></View>
  </View>
);
const REC_ICON = { Consultation: ['document-text-outline', 'Consultation'], Treatment: ['bandage-outline', 'Treatment'], Vaccination: ['medkit-outline', 'Vaccination'], Lab: ['flask-outline', 'Laboratory Result'], Prescription: ['receipt-outline', 'Prescription'] };

function Pets({ navigation, route }) {
  const { records } = useCloud();
  const [sel, setSel] = useState(0);
  const [tab, setTab] = useState('Profile');
  const [filter, setFilter] = useState('All');
  const [sheet, setSheet] = useState(false);
  useEffect(() => {
    const p = route && route.params;
    if (!p) return;
    if (p.tab) setTab(p.tab);
    if (p.pet) { const i = records.findIndex((r) => r.name === p.pet); if (i >= 0) setSel(i); }
  }, [route && route.params, records.length]);
  const p = records[Math.min(sel, records.length - 1)];
  const items = useMemo(() => {
    if (!p) return [];
    return [
      ...p.tl.map((t) => ({ date: t[0], type: t[1] === 'Laboratory' ? 'Lab' : t[1], sub: t[3] })),
      ...p.vx.map((v) => ({ date: v[1], type: 'Vaccination', sub: `${v[0]} · given ${v[1]}` })),
      ...p.rx.map((r) => ({ date: p.last[0] || '', type: 'Prescription', sub: `${r[0]}, ${r[1]}` })),
      ...p.labs.map((l) => ({ date: l[2], type: 'Lab', sub: `${l[1]} · ${l[4] === 'Ready' ? 'result ready' : l[3]}` })),
    ].sort((a, b) => (toIso(b.date) || '').localeCompare(toIso(a.date) || ''));
  }, [p]);
  const shown = items.filter((x) => filter === 'All' || x.type === filter);
  const reminders = p ? buildReminders([p]) : [];
  const TABS = [['Profile', 'paw-outline'], ['Records', 'document-text-outline'], ['Reminders', 'calendar-outline'], ['Expenses', 'wallet-outline']];
  const edit = <Pressable onPress={() => setSheet(true)} hitSlop={10}><Ionicons name="add" size={28} color={INK} /></Pressable>;
  return (
    <Screen title="My Pets" right={edit}>
      {!p ? (
        <Card>
          <Text style={s.bold}>No pets found yet</Text>
          <Text style={s.muted}>Pets appear here when the clinic has your mobile number on their record.</Text>
          <View style={{ height: 12 }} />
          <Btn label="Add my pet" onPress={() => setSheet(true)} />
        </Card>
      ) : (
        <>
          {records.length > 1 ? (
            <View style={s.chipRow}>
              {records.map((r, i) => (
                <Pressable key={r.id || r.name} onPress={() => setSel(i)} style={[s.chip, i === sel && s.chipOn]}>
                  <Text style={{ color: i === sel ? '#fff' : GREEN, fontWeight: '600' }}>{emoji(r.sp)} {r.name}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          <View style={s.petBanner}>
            {petImg(p.sp) ? <Image source={petImg(p.sp)} style={s.petBannerImg} resizeMode="cover" /> : <Text style={{ fontSize: 64 }}>{emoji(p.sp)}</Text>}
          </View>
          <View style={[s.row, { marginTop: 12, alignItems: 'flex-start' }]}>
            <View style={{ flex: 1 }}>
              <Text style={s.h1}>{p.name} <Text style={{ color: p.sex === '♀' ? '#EC4899' : '#3B82F6' }}>{p.sex}</Text></Text>
              <Text style={s.muted}>{[p.breed, p.age].filter(Boolean).join(' • ')}</Text>
              {p.donor ? <View style={[s.pill, { backgroundColor: ROSE, alignSelf: 'flex-start', marginTop: 8 }]}><Text style={{ color: RED, fontWeight: '600', fontSize: 12 }}>◆ Blood Donor (Eligible)</Text></View> : null}
            </View>
            <View style={s.qr}>
              {QRCode ? <QRCode value={`pawlink:${p.id}`} size={72} /> : <Ionicons name="qr-code-outline" size={64} color={INK} />}
            </View>
          </View>
          <View style={s.tabRow}>
            {TABS.map(([t, ic]) => (
              <Pressable key={t} onPress={() => setTab(t)} style={[s.tabItem, tab === t && s.tabItemOn]}>
                <Ionicons name={ic} size={22} color={tab === t ? GREEN : '#5F6B64'} />
                <Text style={{ fontSize: 12, color: tab === t ? GREEN : '#5F6B64', fontWeight: '600' }}>{t}</Text>
              </Pressable>
            ))}
          </View>
          {tab === 'Profile' ? (
            <View style={s.card}>
              <InfoRow icon="scale-outline" label="Weight" value={p.wt || 'Not recorded'} />
              <InfoRow icon="water-outline" label="Blood Type" value={p.bt || 'Not recorded'} />
              <InfoRow icon="leaf-outline" label="Allergies" value={p.alg || 'None recorded'} />
              <InfoRow icon="hardware-chip-outline" label="Microchip ID" value={p.chip || 'Not recorded'} />
              <InfoRow icon="calendar-outline" label="Last visit" value={p.last[0] && p.last[0] !== '—' ? `${p.last[0]} · ${p.last[1] || ''}` : 'Not recorded'} />
              <InfoRow icon="time-outline" label="Next due" value={p.next[0] && p.next[0] !== '—' ? `${p.next[0]} · ${p.next[1] || ''}` : 'Nothing scheduled'} />
            </View>
          ) : null}
          {tab === 'Records' ? (
            <View>
              <Card title="Diagnosis & treatment">
                <Text style={s.bold}>{p.dx || 'No diagnosis recorded'}{p.sev && p.sev !== 'None' ? ` (${p.sev})` : ''}</Text>
                {p.dxd ? <Text style={s.muted}>Diagnosed {p.dxd}</Text> : null}
                {p.tx ? <Text style={[s.muted, { marginTop: 6 }]}>Treatment: {p.tx}{p.txd ? ` · ${p.txd}` : ''}</Text> : null}
              </Card>
              <View style={s.chipRow}>
                {['All', 'Consultation', 'Vaccination', 'Lab', 'Prescription'].map((f) => (
                  <Pressable key={f} onPress={() => setFilter(f)} style={[s.chip, filter === f && s.chipOn]}>
                    <Text style={{ color: filter === f ? '#fff' : GREEN, fontWeight: '600' }}>{f}</Text>
                  </Pressable>
                ))}
              </View>
              <View style={s.card}>
                {shown.length ? shown.map((x, i) => {
                  const [ic, title] = REC_ICON[x.type] || ['document-text-outline', x.type];
                  return (
                    <View key={i} style={[s.row, s.rowItem]}>
                      <View style={s.infoIcon}><Ionicons name={ic} size={20} color={GREEN} /></View>
                      <View style={{ flex: 1, marginLeft: 12 }}>
                        <Text style={s.bold}>{title}</Text>
                        <Text style={s.muted}>{x.sub}</Text>
                        <Text style={s.muted}>{x.date}</Text>
                      </View>
                      <Ionicons name="chevron-forward" size={18} color={INK} />
                    </View>
                  );
                }) : <Text style={s.muted}>No records of this type yet.</Text>}
              </View>
              <Pressable style={s.uploadBtn} onPress={() => Alert.alert('Upload record', 'Uploading files from the phone is not part of this test build.')}>
                <Text style={{ color: GREEN, fontWeight: '700', fontSize: 16 }}>＋ Upload Record</Text>
              </Pressable>
            </View>
          ) : null}
          {tab === 'Reminders' ? (
            <Card title={`Reminders for ${p.name}`}>
              {reminders.length ? reminders.map((r) => <ReminderRow key={r.id} r={r} />) : <Text style={s.muted}>No reminders yet.</Text>}
            </Card>
          ) : null}
          {tab === 'Expenses' ? (
            <Card title="Healthcare Expenses (sample data)">
              <Text style={[s.h1, { color: GREEN }]}>{peso(expenses.ytd)}</Text>
              {expenses.breakdown.map((b) => (
                <View key={b.label} style={{ marginTop: 8 }}>
                  <View style={s.row}><Text>{b.label}</Text><Text>{b.pct}%</Text></View>
                  <View style={s.track}><View style={{ width: `${b.pct}%`, height: 8, borderRadius: 4, backgroundColor: b.color }} /></View>
                </View>
              ))}
            </Card>
          ) : null}
        </>
      )}
      <AddPetSheet visible={sheet} onClose={() => setSheet(false)} />
    </Screen>
  );
}

function Bookings({ navigation }) {
  const { appts, sos } = useCloud();
  const todayIso = isoOf(getToday());
  const upcoming = appts.filter((a) => a.date >= todayIso && a.status !== 'Cancelled').sort(byWhen);
  const past = appts.filter((a) => !(a.date >= todayIso && a.status !== 'Cancelled')).sort((a, b) => byWhen(b, a));
  const Row = ({ a }) => (
    <View style={[s.row, s.rowItem]}>
      <View style={s.dateBox}>
        <Text style={s.link}>{fmt(a.date).split(' ')[0]}</Text>
        <Text style={s.h2}>{+a.date.slice(8)}</Text>
      </View>
      <View style={{ flex: 1, marginHorizontal: 12 }}>
        <Text style={s.bold}>{a.svc} · {a.pet}</Text>
        <Text style={s.muted}>{a.time}{a.vet && a.vet !== 'Unassigned' ? ` · ${a.vet}` : ''}</Text>
        {a.status === 'Pending Confirmation' ? <Text style={s.muted}>Waiting for the clinic to confirm</Text> : null}
      </View>
      <Pill text={a.status} />
    </View>
  );
  return (
    <Screen title="Bookings" right={<Pressable onPress={() => navigation.navigate('Book')} hitSlop={10}><Ionicons name="add" size={28} color={INK} /></Pressable>}>
      <Btn label="Book Appointment" onPress={() => navigation.navigate('Book')} />
      <Card title="Upcoming">
        {upcoming.length ? upcoming.map((a) => <Row key={a.id} a={a} />) : <Text style={s.muted}>No upcoming appointments.</Text>}
      </Card>
      {past.length ? <Card title="Past">{past.map((a) => <Row key={a.id} a={a} />)}</Card> : null}
      {sos.length ? (
        <Card title="Emergency requests">
          {sos.map((x) => (
            <View key={x.id} style={[s.row, s.rowItem]}>
              <View style={{ flex: 1 }}><Text style={s.bold}>{x.kind} · {x.pet}</Text><Text style={s.muted}>{x.note}</Text></View>
              <Pill text={SOS_TEXT[x.state] || x.state} tone={SOS_TONE[x.state]} />
            </View>
          ))}
        </Card>
      ) : null}
    </Screen>
  );
}

function Book({ navigation, route }) {
  const { records, bookAppointment } = useCloud();
  const clinic = (route && route.params && route.params.clinic) || CLINICS[0];
  const [pet, setPet] = useState('');
  const [svc, setSvc] = useState(SERVICES[0]);
  const [date, setDate] = useState('');
  const [time, setTime] = useState(TIMES[0]);
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState(false);
  const days = useMemo(() => Array.from({ length: 10 }, (_, i) => {
    const d = getToday(); d.setDate(d.getDate() + i + 1);
    const iso = isoOf(d);
    return { value: iso, label: `${WD[d.getDay()]} ${fmt(iso).slice(0, -6)}` };
  }), [route && route.params]);
  const submit = async () => {
    const p = records.find((r) => r.name === (pet || (records[0] && records[0].name)));
    if (!clinic.connected) return Alert.alert('Not connected yet', 'This clinic is not connected to PawLink in the test build. Choose Happy Paws Veterinary Clinic.');
    if (!p) return Alert.alert('Add a pet first', 'You need at least one pet registered with the clinic.');
    if (!date) return Alert.alert('Choose a date');
    setBusy(true);
    try {
      await bookAppointment({ pet: p.name, sp: p.sp, svc, why: why.trim(), date, time, clinic: clinic.name });
      setWhy(''); setDate('');
      Alert.alert('Request sent', `The clinic portal picks it up within a few seconds (look at ${fmt(date)} in its schedule). You will see the status under Bookings.`, [{ text: 'OK', onPress: () => navigation.navigate('Bookings') }]);
    } catch (e) { Alert.alert('Could not send', String(e.message || e)); }
    setBusy(false);
  };
  return (
    <Screen title="Book Appointment" back={() => navigation.goBack()} right={<View style={{ width: 26 }} />}>
      <View style={[s.card, s.row, { justifyContent: 'flex-start' }]}>
        <View style={s.clinicIcon}><Ionicons name="medkit-outline" size={30} color={GREEN} /></View>
        <View style={{ flex: 1, marginLeft: 12 }}>
          <Text style={s.h2}>{clinic.name}</Text>
          <Text style={s.muted}>{clinic.city}</Text>
          <Text style={s.bold}>⭐ {clinic.rating} <Text style={s.muted}>({clinic.reviews.toLocaleString('en-US')} reviews)</Text></Text>
        </View>
      </View>
      <Chips label="Select Service" options={SERVICES} value={svc} onChange={setSvc} />
      <View style={{ marginTop: 12 }}>
        <Text style={s.label}>Select Pet</Text>
        <View style={s.chipRow}>
          {records.map((r) => {
            const on = (pet || (records[0] && records[0].name)) === r.name;
            return (
              <Pressable key={r.id || r.name} onPress={() => setPet(r.name)} style={[s.petChip, on && s.chipOn]}>
                <PetPhoto sp={r.sp} size={28} />
                <Text style={{ marginLeft: 8, color: on ? '#fff' : GREEN, fontWeight: '600' }}>{r.name}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      <Chips label="Select Date" options={days} value={date} onChange={setDate} />
      <Chips label="Select Time" options={TIMES} value={time} onChange={setTime} />
      <Field label="Reason (optional)" value={why} onChangeText={setWhy} placeholder="What should the vet know?" autoCapitalize="sentences" />
      <View style={{ height: 16 }} />
      <Btn label="Book Appointment" onPress={submit} busy={busy} />
    </Screen>
  );
}

function Clinics({ navigation }) {
  const [q, setQ] = useState('');
  const [chip, setChip] = useState('Near Me');
  const list = CLINICS
    .filter((c) => (chip === 'Open Now' ? c.open : chip === '24/7' ? c.h24 : chip === 'Laboratory' ? c.lab : true))
    .filter((c) => `${c.name} ${c.city} ${c.services.join(' ')}`.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => a.km - b.km);
  return (
    <Screen title="Find a Veterinary Clinic" back={() => navigation.goBack()} right={<View style={{ width: 26 }} />}>
      <View style={s.searchBar}>
        <Ionicons name="search" size={20} color="#5F6B64" />
        <TextInput style={{ flex: 1, marginLeft: 8, fontSize: 16 }} placeholder="Search clinic, service, or location" placeholderTextColor="#9AA8A0" value={q} onChangeText={setQ} />
      </View>
      <View style={[s.chipRow, { marginTop: 10 }]}>
        {['Near Me', 'Open Now', '24/7', 'Laboratory'].map((c) => (
          <Pressable key={c} onPress={() => setChip(c)} style={[s.chip, chip === c && s.chipOn]}>
            <Text style={{ color: chip === c ? '#fff' : INK, fontWeight: '600' }}>{c}</Text>
          </Pressable>
        ))}
      </View>
      <SafeMap style={s.map} initialRegion={{ latitude: 14.62, longitude: 121.03, latitudeDelta: 0.16, longitudeDelta: 0.16 }}>
        {list.map((c) => <Marker key={c.id} coordinate={{ latitude: c.lat, longitude: c.lng }} title={c.name} description={c.city} pinColor={GREEN} />)}
      </SafeMap>
      {list.length ? list.map((c) => (
        <View key={c.id} style={[s.card, s.row, { justifyContent: 'flex-start', alignItems: 'flex-start' }]}>
          <View style={s.clinicIcon}><Ionicons name="medkit-outline" size={30} color={GREEN} /></View>
          <View style={{ flex: 1, marginLeft: 12 }}>
            <Text style={s.h2}>{c.name}</Text>
            <Text style={s.muted}>{c.km} km · {c.city}</Text>
            <Text style={s.muted}>{c.services.join(' • ')}</Text>
            <View style={[s.row, { marginTop: 8, justifyContent: 'flex-start' }]}>
              <Pressable style={s.outlineBtn} onPress={() => navigation.navigate('Book', { clinic: c })}><Text style={{ color: GREEN, fontWeight: '600' }}>Book</Text></Pressable>
              <Pressable style={[s.outlineBtn, { marginLeft: 8 }]} onPress={() => Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${c.lat},${c.lng}`)}><Text style={{ color: GREEN, fontWeight: '600' }}>Directions</Text></Pressable>
              {c.connected ? <Text style={[s.muted, { marginLeft: 8 }]}>✓ on PawLink</Text> : null}
            </View>
          </View>
        </View>
      )) : <Text style={s.muted}>No clinics match.</Text>}
    </Screen>
  );
}

function SOS({ navigation }) {
  const [sheet, setSheet] = useState(false);
  const rows = [
    { icon: 'paw-outline', t: 'Request Emergency Help', sub: 'Get immediate assistance from nearby vet clinics', go: () => setSheet(true) },
    { icon: 'medkit-outline', t: 'Find Nearest Emergency Clinic', sub: 'Open now • With ER services', go: () => Linking.openURL('https://www.google.com/maps/search/?api=1&query=24+hour+emergency+veterinary+clinic') },
    { icon: 'water-outline', t: 'Check Blood Donor', sub: 'Find potential compatible donors nearby', go: () => navigation.navigate('Community') },
  ];
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: '#FDECEC' }} edges={['top']}>
      <ScrollView contentContainerStyle={s.scroll}>
        <Pressable onPress={() => navigation.goBack()} hitSlop={10}><Ionicons name="chevron-back" size={26} color={INK} /></Pressable>
        <View style={{ alignItems: 'center', marginVertical: 8 }}>
          <Ionicons name="alert-circle" size={72} color={RED} />
          <Text style={{ fontSize: 40, fontWeight: '800', color: RED }}>PawSOS</Text>
          <Text style={{ fontSize: 18, fontWeight: '600', color: INK }}>Emergency Veterinary Help</Text>
        </View>
        {rows.map((r) => (
          <Pressable key={r.t} onPress={r.go} style={[s.card, s.row, { justifyContent: 'flex-start' }]}>
            <View style={[s.infoIcon, { backgroundColor: ROSE }]}><Ionicons name={r.icon} size={22} color={RED} /></View>
            <View style={{ flex: 1, marginLeft: 12 }}><Text style={s.bold}>{r.t}</Text><Text style={s.muted}>{r.sub}</Text></View>
            <Ionicons name="chevron-forward" size={18} color={INK} />
          </Pressable>
        ))}
        <View style={{ height: 12 }} />
        <Btn kind="red" label="Request Assistance" onPress={() => setSheet(true)} />
      </ScrollView>
      <SosSheet visible={sheet} onClose={() => setSheet(false)} />
    </SafeAreaView>
  );
}


const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const matches = (text, q) => text.toLowerCase().includes(q.trim().toLowerCase());
const Search = ({ value, onChange, hint }) => (
  <TextInput style={s.search} placeholder={hint} value={value} onChangeText={onChange} />
);
const Rating = ({ r, n }) => <Text style={s.bold}>⭐ {r} <Text style={s.muted}>({n})</Text></Text>;


/* ---------- PawMarket ---------- */
// Opens the real Google Maps (app if installed, otherwise the browser). No API key needed.
const openDirections = (b) =>
  Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${b.lat},${b.lng}`)
    .catch(() => Alert.alert('Could not open Google Maps'));
function MarketBody() {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState(null);
  const [sel, setSel] = useState(null);
  const list = businesses.filter((b) => (!cat || b.cat === cat) && matches(`${b.name} ${b.kind} ${b.area}`, q));
  return (
    <>
      <Text style={s.h1}>PawMarket</Text>
      <Text style={s.muted}>Discover, compare, and book trusted pet services near you.</Text>
      <View style={{ marginTop: 12 }}><Search value={q} onChange={setQ} hint="Search for services, businesses, or location" /></View>
      <View style={s.grid}>
        {categories.map((c) => (
          <Pressable key={c.id} onPress={() => setCat(cat === c.id ? null : c.id)}
            style={[s.catTile, cat === c.id && { backgroundColor: GREEN }]}>
            <Ionicons name={c.icon} size={24} color={cat === c.id ? '#fff' : GREEN} />
            <Text style={[s.catText, cat === c.id && { color: '#fff' }]}>{c.label}</Text>
          </Pressable>
        ))}
      </View>
      <Card title="Map">
        <SafeMap style={s.map} initialRegion={{ latitude: 14.64, longitude: 121.03, latitudeDelta: 0.14, longitudeDelta: 0.14 }}>
          {list.map((b) => (
            <Marker key={b.id} coordinate={{ latitude: b.lat, longitude: b.lng }} title={b.name} description={b.kind} onPress={() => setSel(b)} />
          ))}
        </SafeMap>
        {sel ? (
          <View style={{ marginTop: 10 }}>
            <Text style={s.bold}>{sel.name}</Text>
            <Text style={s.muted}>{sel.kind} · {sel.area}</Text>
            <Pressable style={[s.outlineBtn, { alignSelf: 'flex-start', marginTop: 8 }]} onPress={() => openDirections(sel)}>
              <Text style={{ color: GREEN, fontWeight: '600' }}>Get directions in Google Maps</Text>
            </Pressable>
          </View>
        ) : <Text style={s.muted}>Tap a pin to see details and directions.</Text>}
      </Card>
      <Card title="Featured Businesses">
        {list.length ? list.map((b) => (
          <View key={b.id} style={s.rowItem}>
            <Text style={s.bold}>{b.name}</Text>
            <Text style={s.muted}>{b.kind} · {b.area}</Text>
            <View style={[s.row, { marginTop: 6 }]}>
              <Rating r={b.rating} n={b.reviews} />
              <View style={s.row}>
                <Pressable style={[s.outlineBtn, { marginRight: 8 }]} onPress={() => openDirections(b)}><Text style={{ color: GREEN, fontWeight: '600' }}>Directions</Text></Pressable>
                <Pressable style={s.outlineBtn} onPress={soon}><Text style={{ color: GREEN, fontWeight: '600' }}>Book now</Text></Pressable>
              </View>
            </View>
          </View>
        )) : <Text style={s.muted}>No businesses in this category in the test data yet.</Text>}
      </Card>
      <Card title="Special Offers">
        {offers.map((o) => (
          <View key={o.id} style={[s.row, s.rowItem]}>
            <Text style={{ color: GREEN, fontWeight: '700', flex: 1 }}>{o.title}</Text>
            <Text style={[s.muted, { flex: 1.4, textAlign: 'right' }]}>{o.detail}</Text>
          </View>
        ))}
      </Card>
    </>
  );
}




/* ---------- Community (blood donors + PawMarket) ---------- */
function Community({ navigation }) {
  const { records } = useCloud();
  return (
    <Screen title="Community">
      <Card title="🩸 Blood Donor Network">
        {records.length ? records.map((p) => (
          <View key={p.id || p.name} style={[s.row, s.rowItem]}>
            <PetPhoto sp={p.sp} size={40} />
            <View style={{ flex: 1, marginLeft: 12 }}>
              <Text style={s.bold}>{p.name}</Text>
              <Text style={s.muted}>{p.bt ? `Blood type: ${p.bt}` : 'Blood type not recorded'}</Text>
            </View>
            <Pill text={p.donor ? 'Eligible donor' : 'Not registered'} tone={p.donor ? 'ok' : 'mute'} />
          </View>
        )) : <Text style={s.muted}>Add a pet to see donor status.</Text>}
        <View style={{ height: 8 }} />
        <Btn kind="ghost" label="Register a pet as donor" onPress={() => Alert.alert('Blood donor registration', 'Ask your clinic to register your pet in the Blood Donor Network. Online registration is not part of the test build.')} />
        <View style={{ height: 8 }} />
        <Btn kind="red" label="Emergency: request blood" onPress={() => navigation.navigate('PawSOS')} />
      </Card>
      <MarketBody />
    </Screen>
  );
}

/* ---------- Profile ---------- */
function Profile() {
  const { name, phone, email, records, dbUrl, setDbUrl, status, refresh, signOut } = useCloud();
  const [url, setUrl] = useState(dbUrl);
  const save = () => { setDbUrl(url); Alert.alert('Saved', url.trim() ? 'Connecting to the clinic…' : 'Offline demo mode.'); setTimeout(refresh, 300); };
  return (
    <Screen title="Profile">
      <Card>
        <View style={s.row}>
          <Image source={A.icon} style={{ width: 64, height: 64, borderRadius: 16 }} />
          <View style={{ flex: 1, marginLeft: 12 }}>
            <Text style={s.h2}>{name}</Text>
            <Text style={s.muted}>{phone}{email ? ` · ${email}` : ''}</Text>
            <Text style={s.muted}>{records.length} pet{records.length === 1 ? '' : 's'}</Text>
          </View>
        </View>
      </Card>
      <Card title="Clinic connection">
        <Text style={s.muted}>Status: {status.msg}</Text>
        <Text style={s.muted}>App v{APP_VERSION} · cloud layout {LAYOUT}</Text>
        <Field label="Database URL" value={url} onChangeText={setUrl} placeholder="https://your-project-default-rtdb.firebaseio.com" keyboardType="url" />
        <View style={{ height: 12 }} />
        <Btn label="Save and connect" onPress={save} />
        <View style={{ height: 8 }} />
        <Btn kind="ghost" label="Sync now" onPress={refresh} />
      </Card>
      <Card>
        <Btn kind="ghost" label="Log out" onPress={signOut} />
      </Card>
    </Screen>
  );
}

/* =========================================================
   PawPharmacy: prescriptions, medicine orders, pharmacies, dose reminders
   ========================================================= */
const MCI = MaterialCommunityIcons;
const DOSE_TIMES = ['6:00 AM', '7:00 AM', '8:00 AM', '9:00 AM', '10:00 AM', '12:00 PM', '1:00 PM', '2:00 PM', '3:00 PM', '6:00 PM', '7:00 PM', '8:00 PM', '9:00 PM', '10:00 PM', '11:00 PM'];
const rxLine = (rx) => [rx.dose, rx.freq].filter(Boolean).join(', ') || 'As directed by your vet';
const missing = (pkg, what) => Alert.alert(`${what} needs one extra package`, `In the project folder run:\n\nnpx expo install ${pkg}\n\nthen restart the app.`);

function RxListSheet({ visible, onClose, onRefill }) {
  const { records } = useCloud();
  const all = buildPrescriptions(records);
  return (
    <Sheet visible={visible} title="My Prescriptions" onClose={onClose}>
      {!all.length ? <Text style={s.muted}>No prescriptions from your clinic yet. They appear here when your vet adds one to your pet's record.</Text> : null}
      {['Active', 'Upcoming', 'Completed'].map((st) => {
        const list = all.filter((x) => x.status === st);
        if (!list.length) return null;
        return (
          <View key={st} style={{ marginBottom: 8 }}>
            <Text style={[s.h2, { marginTop: 8 }]}>{st}</Text>
            {list.map((rx) => (
              <View key={rx.id} style={s.card}>
                <View style={s.row}>
                  <PetPhoto sp={rx.sp} size={44} radius={10} />
                  <View style={{ flex: 1, marginLeft: 10 }}>
                    <Text style={s.bold}>{rx.drug}</Text>
                    <Text style={s.muted}>{rx.pet}{rx.condition ? ` · ${rx.condition}` : ''}</Text>
                  </View>
                  <Pill text={st} />
                </View>
                <Text style={[s.muted, { marginTop: 8 }]}>{rxLine(rx)}{rx.dur ? ` · ${rx.dur}` : ''}</Text>
                <Text style={s.muted}>From {fmt(rx.start)}{rx.end ? ` until ${fmt(rx.end)}` : ' · no end date'}{st === 'Active' && rx.daysLeft ? ` · ${rx.daysLeft} day${rx.daysLeft === 1 ? '' : 's'} left` : ''}</Text>
                {st !== 'Upcoming' ? (
                  <Pressable onPress={() => onRefill(rx)} style={[s.outlineBtn, { alignSelf: 'flex-start', marginTop: 8 }]}>
                    <Text style={{ color: GREEN, fontWeight: '600' }}>{st === 'Active' ? 'Refill' : 'Ask for a refill'}</Text>
                  </Pressable>
                ) : null}
              </View>
            ))}
          </View>
        );
      })}
    </Sheet>
  );
}

function OrderSheet({ visible, onClose, preset, onUpload }) {
  const { records, orderMeds, dbUrl } = useCloud();
  const all = buildPrescriptions(records);
  const [picks, setPicks] = useState([]);
  const [pharmacy, setPharmacy] = useState('My clinic');
  const [mode, setMode] = useState('Pickup');
  const [qty, setQty] = useState('');
  const [address, setAddress] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!visible) return;
    setPicks(preset && preset.rx ? [preset.rx.id] : []);
    setPharmacy((preset && preset.pharmacy) || 'My clinic');
    setMode('Pickup'); setQty(''); setNote('');
  }, [visible]);
  const ph = PHARMACIES.find((p) => p.name === pharmacy);
  const canDeliver = pharmacy === 'My clinic' || (ph && ph.delivery);
  const toggle = (id) => setPicks((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));
  const submit = async () => {
    const items = all.filter((x) => picks.includes(x.id));
    if (!items.length) return Alert.alert('Choose a medicine', 'Tick at least one prescribed medicine.');
    if (mode === 'Delivery' && !address.trim()) return Alert.alert('Delivery address', 'Enter where the medicine should be delivered.');
    setBusy(true);
    try {
      const refill = !!(preset && preset.rx);
      await orderMeds({
        kind: refill ? 'Refill' : 'Order',
        pet: [...new Set(items.map((x) => x.pet))].join(', '),
        items: items.map((x) => ({ rxId: x.id, pet: x.pet, drug: x.drug, dose: x.dose, freq: x.freq })),
        pharmacy, mode: canDeliver ? mode : 'Pickup', address: mode === 'Delivery' ? address.trim() : '', qty: qty.trim(), note: note.trim(),
      });
      onClose();
      Alert.alert(refill ? 'Refill requested' : 'Order sent', dbUrl
        ? 'Your clinic checks the prescription and confirms the order. The status updates here.'
        : 'Offline demo: the order is saved on this phone only. Connect to your clinic in Profile to send real orders.');
    } catch (e) { Alert.alert('Could not send', String(e.message || e)); }
    setBusy(false);
  };
  return (
    <Sheet visible={visible} title={preset && preset.rx ? 'Refill Prescription' : 'Order Medicines'} onClose={onClose}>
      {!all.length ? (
        <>
          <Text style={s.muted}>Prescription medicines can only be ordered with a vet's prescription. None are on your pets' records yet.</Text>
          <View style={{ height: 12 }} />
          <Btn label="Upload a prescription" onPress={() => { onClose(); onUpload(); }} />
        </>
      ) : (
        <>
          <Text style={s.label}>Prescribed medicines</Text>
          {all.map((rx) => (
            <Pressable key={rx.id} onPress={() => toggle(rx.id)} style={[s.row, s.rowItem, { justifyContent: 'flex-start' }]}>
              <Ionicons name={picks.includes(rx.id) ? 'checkbox' : 'square-outline'} size={24} color={GREEN} />
              <View style={{ flex: 1, marginLeft: 10 }}>
                <Text style={s.bold}>{rx.drug} <Text style={s.muted}>· {rx.pet}</Text></Text>
                <Text style={s.muted}>{rxLine(rx)}</Text>
              </View>
              <Pill text={rx.status} />
            </Pressable>
          ))}
          <Field label="Quantity (optional)" value={qty} onChangeText={setQty} placeholder="e.g. 14 tablets, or full course" autoCapitalize="sentences" />
          <Chips label="Get it from" options={['My clinic', ...PHARMACIES.map((p) => p.name)]} value={pharmacy} onChange={setPharmacy} />
          {canDeliver ? <Chips label="Pickup or delivery" options={['Pickup', 'Delivery']} value={mode} onChange={setMode} /> : <Text style={[s.muted, { marginTop: 8 }]}>{pharmacy} offers pickup only.</Text>}
          {canDeliver && mode === 'Delivery' ? <Field label="Delivery address" value={address} onChangeText={setAddress} placeholder="House no., street, barangay, city" autoCapitalize="sentences" multiline /> : null}
          <Field label="Note for the pharmacist (optional)" value={note} onChangeText={setNote} autoCapitalize="sentences" multiline />
          <View style={{ height: 16 }} />
          <Btn label={preset && preset.rx ? 'Request refill' : 'Send order'} onPress={submit} busy={busy} />
        </>
      )}
    </Sheet>
  );
}

function FindPharmacySheet({ visible, onClose, onOrder }) {
  const list = [...PHARMACIES].sort((a, b) => a.km - b.km);
  return (
    <Sheet visible={visible} title="Find a Pharmacy" onClose={onClose}>
      <SafeMap style={s.map} initialRegion={{ latitude: 14.55, longitude: 121.05, latitudeDelta: 0.12, longitudeDelta: 0.12 }}>
        {list.map((p) => <Marker key={p.id} coordinate={{ latitude: p.lat, longitude: p.lng }} title={p.name} description={p.area} pinColor={GREEN} />)}
      </SafeMap>
      {list.map((p) => (
        <View key={p.id} style={[s.card, s.row, { alignItems: 'flex-start', justifyContent: 'flex-start' }]}>
          <View style={[s.clinicIcon, { width: 48, height: 48 }]}><MCI name={p.icon} size={26} color={p.color} /></View>
          <View style={{ flex: 1, marginLeft: 12 }}>
            <Text style={s.h2}>{p.name}</Text>
            <Text style={s.muted}>{p.area} · {p.km} km · {p.hours}</Text>
            <Text style={s.muted}>{p.delivery ? 'Pickup and delivery' : 'Pickup only'}</Text>
            <View style={[s.row, { justifyContent: 'flex-start', marginTop: 8 }]}>
              <Pressable style={s.outlineBtn} onPress={() => onOrder(p)}><Text style={{ color: GREEN, fontWeight: '600' }}>Order here</Text></Pressable>
              <Pressable style={[s.outlineBtn, { marginLeft: 8 }]} onPress={() => openDirections(p)}><Text style={{ color: GREEN, fontWeight: '600' }}>Directions</Text></Pressable>
            </View>
          </View>
        </View>
      ))}
      <Text style={[s.muted, { marginTop: 12 }]}>These partner pharmacies are sample data in this test build.</Text>
      <Pressable onPress={() => Linking.openURL('https://www.google.com/maps/search/?api=1&query=veterinary+pharmacy+near+me')} style={{ marginTop: 8 }}>
        <Text style={s.link}>Search Google Maps for veterinary pharmacies near me ›</Text>
      </Pressable>
    </Sheet>
  );
}

function UploadRxSheet({ visible, onClose }) {
  const { records, uploadRx, dbUrl } = useCloud();
  const [pet, setPet] = useState('');
  const [file, setFile] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (visible) { setFile(null); setNote(''); } }, [visible]);
  const petName = pet || (records[0] && records[0].name) || '';
  const takeImage = async (camera) => {
    if (!ImagePicker) return missing('expo-image-picker', camera ? 'Taking a photo' : 'Choosing a photo');
    const perm = camera ? await ImagePicker.requestCameraPermissionsAsync()
      : Platform.OS === 'android' ? { granted: true } : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return Alert.alert('Permission needed', `Allow PawLink to use the ${camera ? 'camera' : 'photo library'} in your phone settings.`);
    const opts = { quality: 0.4, base64: true, allowsEditing: false };
    const res = camera ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
    if (res.canceled || res.cancelled) return;
    const a = (res.assets && res.assets[0]) || res;
    setFile({ uri: a.uri, name: a.fileName || `prescription-${Date.now()}.jpg`, mime: a.mimeType || 'image/jpeg', b64: a.base64 || null, image: true });
  };
  const pickPdf = async () => {
    if (!DocumentPicker) return missing('expo-document-picker', 'Choosing a file');
    const res = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/jpeg', 'image/png'], copyToCacheDirectory: true });
    if (res.canceled || res.type === 'cancel') return;
    const a = (res.assets && res.assets[0]) || res;
    setFile({ uri: a.uri, name: a.name || 'prescription', mime: a.mimeType || '', b64: null, image: /^image\//.test(a.mimeType || '') });
  };
  const submit = async () => {
    if (!file) return Alert.alert('Add the prescription', 'Take a photo or choose a file first.');
    const p = records.find((r) => r.name === petName);
    // Photos up to about 650 KB travel to the clinic with the request; bigger files and PDFs stay on this phone.
    const b64 = file.b64 && file.b64.length < 900000 ? file.b64 : null;
    setBusy(true);
    try {
      await uploadRx({ pet: petName, petId: p ? p.id : '', sp: p ? p.sp : '', fileName: file.name, mime: file.mime, note: note.trim(), uri: file.uri, b64 });
      onClose();
      Alert.alert('Prescription added', !dbUrl
        ? 'Offline demo: saved on this phone only.'
        : b64 ? 'Sent to your clinic for checking.' : 'Your clinic was told about it, but this file is too large or a PDF, so bring the paper prescription or show it on your phone.');
    } catch (e) { Alert.alert('Could not send', String(e.message || e)); }
    setBusy(false);
  };
  return (
    <Sheet visible={visible} title="Upload a Prescription" onClose={onClose}>
      {records.length ? <Chips label="For which pet?" options={records.map((r) => r.name)} value={petName} onChange={setPet} /> : null}
      <Text style={[s.label, { marginTop: 12 }]}>Prescription</Text>
      <View style={[s.row, { justifyContent: 'flex-start', flexWrap: 'wrap' }]}>
        <Pressable style={[s.outlineBtn, { marginRight: 8, marginBottom: 8 }]} onPress={() => takeImage(true)}><Text style={{ color: GREEN, fontWeight: '600' }}>📷 Take a photo</Text></Pressable>
        <Pressable style={[s.outlineBtn, { marginRight: 8, marginBottom: 8 }]} onPress={() => takeImage(false)}><Text style={{ color: GREEN, fontWeight: '600' }}>🖼 Choose photo</Text></Pressable>
        <Pressable style={[s.outlineBtn, { marginBottom: 8 }]} onPress={pickPdf}><Text style={{ color: GREEN, fontWeight: '600' }}>📄 PDF / file</Text></Pressable>
      </View>
      {file ? (
        <View style={[s.card, s.row, { justifyContent: 'flex-start' }]}>
          {file.image ? <Image source={{ uri: file.uri }} style={{ width: 64, height: 64, borderRadius: 8 }} /> : <MCI name="file-pdf-box" size={48} color={RED} />}
          <Text style={[s.bold, { flex: 1, marginLeft: 12 }]} numberOfLines={2}>{file.name}</Text>
        </View>
      ) : <Text style={s.muted}>PDF, JPG or PNG. Make sure the vet's name, signature and the medicine are readable.</Text>}
      <Field label="Note (optional)" value={note} onChangeText={setNote} placeholder="e.g. from Dr. Reyes, for skin allergy" autoCapitalize="sentences" multiline />
      <View style={{ height: 16 }} />
      <Btn label="Send to clinic" onPress={submit} busy={busy} />
    </Sheet>
  );
}

function ScheduleSheet({ visible, onClose }) {
  const { records, ex, toggleDose, setDoseTimes, enableReminders, disableReminders } = useCloud();
  const active = buildPrescriptions(records).filter((x) => x.status === 'Active');
  const today = isoOf(getToday());
  const [edit, setEdit] = useState(null);
  const days = [0, 1, 2, 3, 4, 5, 6].map((d) => addDays(today, d));
  const remind = async () => {
    try { await enableReminders(); Alert.alert('Reminders on', 'Your phone will remind you at each dose time.'); } catch (e) { Alert.alert('Phone reminders', String(e.message || e)); }
  };
  return (
    <Sheet visible={visible} title="Dose Schedule" onClose={onClose}>
      <View style={[s.card, s.row]}>
        <View style={{ flex: 1 }}>
          <Text style={s.bold}>Phone reminders</Text>
          <Text style={s.muted}>{ex.notify ? 'On: you get a notification at each dose time.' : 'Off: reminders show only inside the app.'}</Text>
        </View>
        <Pressable style={s.outlineBtn} onPress={ex.notify ? disableReminders : remind}><Text style={{ color: GREEN, fontWeight: '600' }}>{ex.notify ? 'Turn off' : 'Turn on'}</Text></Pressable>
      </View>
      {!active.length ? <Text style={[s.muted, { marginTop: 12 }]}>No active prescriptions right now.</Text> : null}
      {active.map((rx) => {
        const t = timesOf(rx, ex.times);
        return (
          <View key={rx.id} style={s.card}>
            <View style={s.row}>
              <View style={{ flex: 1 }}>
                <Text style={s.h2}>{rx.pet}: {rx.drug}</Text>
                <Text style={s.muted}>{rxLine(rx)}{rx.end ? ` · until ${fmt(rx.end)}` : ''}</Text>
              </View>
              <Pressable onPress={() => setEdit(edit === rx.id ? null : rx.id)}><Text style={s.link}>{edit === rx.id ? 'Done' : 'Change times'}</Text></Pressable>
            </View>
            <Text style={[s.muted, { marginTop: 6 }]}>{t.length ? `Every ${rx.every === 7 ? 'week' : rx.every === 2 ? 'other day' : 'day'} at ${t.join(', ')}` : 'Give only when needed (no fixed times)'}</Text>
            {edit === rx.id ? (
              <>
                <View style={[s.chipRow, { marginTop: 8 }]}>
                  {DOSE_TIMES.map((x) => {
                    const on = t.includes(x);
                    return (
                      <Pressable key={x} onPress={() => setDoseTimes(rx.id, (on ? t.filter((y) => y !== x) : [...t, x]).sort((a, b) => minutes(a) - minutes(b)))} style={[s.chip, on && s.chipOn]}>
                        <Text style={{ color: on ? '#fff' : GREEN, fontWeight: '600' }}>{x}</Text>
                      </Pressable>
                    );
                  })}
                </View>
                {t.length !== rx.times.length ? <Text style={{ color: '#8A5A00', marginTop: 4 }}>Your vet prescribed {rx.times.length} dose{rx.times.length === 1 ? '' : 's'} a day ({rx.freq || 'as directed'}). You picked {t.length}.</Text> : null}
                <Pressable onPress={() => setDoseTimes(rx.id, rx.times)}><Text style={[s.link, { marginTop: 6 }]}>Reset to default times</Text></Pressable>
              </>
            ) : null}
          </View>
        );
      })}
      {active.length ? <Text style={[s.h2, { marginTop: 16 }]}>Next 7 days</Text> : null}
      {days.map((iso, i) => {
        const doses = dosesOn(active, iso, ex.times);
        if (!doses.length) return null;
        return (
          <View key={iso} style={s.card}>
            <Text style={s.bold}>{i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : `${WD[new Date(iso + 'T00:00:00').getDay()]}, ${fmt(iso)}`}</Text>
            {doses.map((x) => {
              const done = (ex.log[iso] || {})[x.key];
              return (
                <Pressable key={x.key} disabled={i > 0} onPress={() => toggleDose(iso, x.key)} style={[s.row, { paddingVertical: 6 }]}>
                  <Text style={{ width: 76, color: INK, fontWeight: '600' }}>{x.time}</Text>
                  <Text style={[s.muted, { flex: 1 }]}>{x.rx.pet}: {x.rx.drug} {x.rx.dose}</Text>
                  {i === 0 ? <Ionicons name={done ? 'checkmark-circle' : 'ellipse-outline'} size={24} color={GREEN} /> : null}
                </Pressable>
              );
            })}
          </View>
        );
      })}
    </Sheet>
  );
}

function Pharmacy({ navigation }) {
  const { records, orders, uploads, ex, toggleDose } = useCloud();
  const [sheet, setSheet] = useState(null);
  const [preset, setPreset] = useState(null);
  const todayIso = isoOf(getToday());
  const all = useMemo(() => buildPrescriptions(records), [records]);
  const active = all.filter((x) => x.status === 'Active');
  const today = dosesOn(active, todayIso, ex.times);
  const log = ex.log[todayIso] || {};
  const openOrder = (p) => { setPreset(p || null); setSheet('order'); };
  const actions = [
    { k: 'rx', t: 'My\nPrescriptions', icon: 'prescription', go: () => setSheet('rx') },
    { k: 'order', t: 'Order\nMedicines', icon: 'pill', go: () => openOrder(null) },
    { k: 'find', t: 'Find\nPharmacy', icon: 'storefront-outline', go: () => setSheet('find') },
    { k: 'upload', t: 'Upload\nPrescription', icon: 'tray-arrow-up', go: () => setSheet('upload') },
  ];
  const recentOrders = [...orders].sort((a, b) => (b.created || '').localeCompare(a.created || '')).slice(0, 5);
  const recentUploads = [...uploads].sort((a, b) => (b.created || '').localeCompare(a.created || '')).slice(0, 3);
  return (
    <Screen back={() => navigation.goBack()}>
      <View style={s.pharmHero}>
        <View style={{ flex: 1, padding: 14, justifyContent: 'center' }}>
          <View style={[s.row, { justifyContent: 'flex-start' }]}>
            <MCI name="pill" size={30} color={GREEN} />
            <Text style={[s.heroTitle, { marginLeft: 8 }]}>PawPharmacy</Text>
          </View>
          <Text style={[s.muted, { marginTop: 6 }]}>Your pet's prescriptions, medicines, and trusted veterinary pharmacies in one place.</Text>
        </View>
        <Image source={A.hero} style={{ width: 120, height: '100%' }} resizeMode="cover" />
      </View>

      <View style={[s.row, { marginTop: 12 }]}>
        {actions.map((a, i) => (
          <Pressable key={a.k} onPress={a.go} style={[s.actionTile, i === 0 && s.actionTileOn]}>
            <MCI name={a.icon} size={28} color={GREEN} />
            <Text style={[s.actionText, i === 0 && { fontWeight: '700' }]}>{a.t}</Text>
          </Pressable>
        ))}
      </View>

      <View style={[s.row, { marginTop: 18 }]}>
        <Text style={s.h2}>Active Prescriptions</Text>
        <Pressable onPress={() => setSheet('rx')}><Text style={s.link}>View All ›</Text></Pressable>
      </View>
      {active.length ? active.map((rx) => {
        const nd = nextDose(rx, ex.times, ex.log);
        return (
          <View key={rx.id} style={s.card}>
            <View style={[s.row, { alignItems: 'flex-start' }]}>
              <PetPhoto sp={rx.sp} size={60} radius={12} />
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={s.h2}>{rx.pet}</Text>
                <Text style={s.muted}>{rx.condition ? `${rx.condition} treatment` : 'Treatment'}</Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Pill text="Active" />
                <Text style={[s.muted, { fontSize: 12, marginTop: 6 }]}>{rx.end ? `Until ${fmt(rx.end)}` : 'Ongoing'}</Text>
              </View>
            </View>
            <View style={[s.row, { marginTop: 12 }]}>
              <View style={[s.row, { flex: 1, justifyContent: 'flex-start' }]}>
                <View style={s.infoIcon}><MCI name="pill" size={22} color={GREEN} /></View>
                <View style={{ flex: 1, marginLeft: 8 }}>
                  <Text style={s.bold} numberOfLines={1}>{rx.drug}</Text>
                  <Text style={[s.muted, { fontSize: 12 }]} numberOfLines={2}>{rxLine(rx)}</Text>
                </View>
              </View>
              <Pressable onPress={() => setSheet('schedule')} style={s.nextBox}>
                <MCI name="calendar-clock" size={22} color={GREEN} />
                <View style={{ marginLeft: 6, flex: 1 }}>
                  <Text style={{ fontSize: 12, color: INK }}>Next Dose</Text>
                  <Text style={{ fontWeight: '700', color: nd && nd.late ? RED : GREEN, fontSize: 13 }} numberOfLines={1}>{nd ? `${nd.label}, ${nd.time}` : rx.times.length ? 'Course done' : 'As needed'}</Text>
                </View>
                <Ionicons name="chevron-forward" size={16} color={INK} />
              </Pressable>
            </View>
            <Pressable onPress={() => openOrder({ rx })} style={[s.btn, s.row, { justifyContent: 'center', marginTop: 12 }]}>
              <Ionicons name="cart-outline" size={20} color="#fff" />
              <Text style={[s.btnText, { marginLeft: 8 }]}>Refill Prescription</Text>
            </Pressable>
          </View>
        );
      }) : (
        <Card>
          <Text style={s.bold}>No active prescriptions</Text>
          <Text style={s.muted}>{all.length ? 'Past prescriptions are under My Prescriptions.' : 'When your vet prescribes a medicine, it shows up here with its dose schedule.'}</Text>
        </Card>
      )}

      <View style={[s.row, { marginTop: 18 }]}>
        <Text style={s.h2}>Dosage Reminders</Text>
        <Pressable onPress={() => setSheet('schedule')}><Text style={s.link}>See Schedule ›</Text></Pressable>
      </View>
      {today.length ? today.map((x) => {
        const done = !!log[x.key];
        const late = !done && dateAt(todayIso, x.time) < new Date();
        return (
          <Pressable key={x.key} onPress={() => toggleDose(todayIso, x.key)} style={[s.doseRow, done && { opacity: 0.6 }]}>
            <View style={[s.infoIcon, { backgroundColor: '#fff' }]}><MCI name="alarm" size={24} color={GREEN} /></View>
            <View style={{ flex: 1, marginLeft: 12 }}>
              <Text style={[s.bold, done && { textDecorationLine: 'line-through' }]}>{x.rx.pet} – {x.rx.drug}</Text>
              <Text style={{ color: late ? RED : '#5F6B64', marginTop: 2 }}>{done ? 'Given ✓' : `${x.rx.dose ? `Give ${x.rx.dose}` : 'Give dose'} today at ${x.time}${late ? ' (late)' : ''}`}</Text>
            </View>
            <Ionicons name={done ? 'checkmark-circle' : 'ellipse-outline'} size={30} color={GREEN} />
          </Pressable>
        );
      }) : <Card><Text style={s.muted}>No doses due today.</Text></Card>}
      {!ex.notify && today.length ? (
        <Pressable onPress={() => setSheet('schedule')}><Text style={[s.link, { marginTop: 6 }]}>🔔 Get phone reminders at dose times ›</Text></Pressable>
      ) : null}

      <Text style={[s.h2, { marginTop: 18 }]}>Participating Veterinary Pharmacies</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -16 }} contentContainerStyle={{ paddingHorizontal: 16 }}>
        {PHARMACIES.map((p) => (
          <Pressable key={p.id} onPress={() => setSheet('find')} style={s.pharmCard}>
            <View style={[s.row, { justifyContent: 'flex-start' }]}>
              <MCI name={p.icon} size={30} color={p.color} />
              <View style={{ marginLeft: 8 }}>
                <Text style={s.bold}>{p.short[0]}</Text>
                <Text style={[s.muted, { marginTop: 0 }]}>{p.short[1]}</Text>
              </View>
            </View>
            <View style={[s.row, { justifyContent: 'flex-start', marginTop: 10 }]}>
              <Ionicons name="location" size={16} color="#1A9C8C" />
              <Text style={{ marginLeft: 4, color: INK }}>{p.area} ({p.km} km)</Text>
            </View>
          </Pressable>
        ))}
      </ScrollView>

      {recentOrders.length ? (
        <Card title="My Orders">
          {recentOrders.map((o) => (
            <View key={o.id} style={[s.row, s.rowItem]}>
              <View style={{ flex: 1, marginRight: 8 }}>
                <Text style={s.bold}>{o.kind}: {(o.items || []).map((i) => i.drug).join(', ')}</Text>
                <Text style={s.muted}>{o.pet} · {o.pharmacy} · {o.mode}{o.created ? ` · ${fmt(o.created.slice(0, 10))}` : ''}</Text>
              </View>
              <Pill text={o.status} />
            </View>
          ))}
        </Card>
      ) : null}
      {recentUploads.length ? (
        <Card title="Uploaded Prescriptions">
          {recentUploads.map((u) => (
            <View key={u.id} style={[s.row, s.rowItem]}>
              {u.uri && /^image\//.test(u.mime || '') ? <Image source={{ uri: u.uri }} style={{ width: 40, height: 40, borderRadius: 6 }} /> : <MCI name="file-document-outline" size={36} color={GREEN} />}
              <View style={{ flex: 1, marginHorizontal: 10 }}>
                <Text style={s.bold} numberOfLines={1}>{u.pet || 'Prescription'}</Text>
                <Text style={s.muted} numberOfLines={1}>{u.fileName}{u.created ? ` · ${fmt(u.created.slice(0, 10))}` : ''}</Text>
              </View>
              <Pill text={u.status} />
            </View>
          ))}
        </Card>
      ) : null}

      <Pressable onPress={() => setSheet('upload')} style={s.dashed}>
        <MCI name="cloud-upload-outline" size={36} color={GREEN} />
        <View style={{ flex: 1, marginLeft: 12 }}>
          <Text style={{ color: GREEN, fontWeight: '700', fontSize: 16 }}>Upload a Prescription</Text>
          <Text style={s.muted}>Take a photo or upload a file (PDF/JPG/PNG)</Text>
        </View>
        <Ionicons name="chevron-forward" size={22} color={INK} />
      </Pressable>

      <RxListSheet visible={sheet === 'rx'} onClose={() => setSheet(null)} onRefill={(rx) => { setSheet(null); setTimeout(() => openOrder({ rx }), 350); }} />
      <OrderSheet visible={sheet === 'order'} preset={preset} onClose={() => setSheet(null)} onUpload={() => setTimeout(() => setSheet('upload'), 350)} />
      <FindPharmacySheet visible={sheet === 'find'} onClose={() => setSheet(null)} onOrder={(p) => { setSheet(null); setTimeout(() => openOrder({ pharmacy: p.name }), 350); }} />
      <UploadRxSheet visible={sheet === 'upload'} onClose={() => setSheet(null)} />
      <ScheduleSheet visible={sheet === 'schedule'} onClose={() => setSheet(null)} />
    </Screen>
  );
}

/* =========================================================
   PawAlert: lost-pet alerts shared with the pet's QR ID
   ========================================================= */
const mapLink = (a) => (a && a.lat ? `https://maps.google.com/?q=${a.lat},${a.lng}` : '');
const petQrText = (p, contact, owner) =>
  `PawLink pet ID ${p.id}\n${p.name} (${[p.sp, p.breed].filter(Boolean).join(', ')})${p.chip ? `\nMicrochip ${p.chip}` : ''}\nIf found, please contact ${owner ? `${owner}: ` : ''}${contact}`;
const alertText = (a, p) => [
  `🚨 LOST PET: ${a.pet}`,
  [a.sp, a.breed, a.sex === '♀' ? 'female' : a.sex === '♂' ? 'male' : '', a.age, a.wt].filter(Boolean).join(' · '),
  `Last seen: ${a.place} · ${fmt(a.date)}, ${a.time}`,
  a.notes ? `Details: ${a.notes}` : '',
  a.reward ? `Reward: ${a.reward}` : '',
  `PawLink ID: ${p ? p.id : a.petId}${a.chip ? ` · Microchip: ${a.chip}` : ''}`,
  `If you see ${a.pet}, please call or text ${a.contactName || 'the owner'}: ${a.contact}`,
  mapLink(a) ? `Map: ${mapLink(a)}` : '',
  'Please share. 🙏',
].filter(Boolean).join('\n');

function LostSheet({ visible, onClose, pet, current }) {
  const { reportLost, updateAlert, phone, name, dbUrl } = useCloud();
  const [place, setPlace] = useState('');
  const [coords, setCoords] = useState(null);
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [notes, setNotes] = useState('');
  const [reward, setReward] = useState('');
  const [contact, setContact] = useState('');
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);
  useEffect(() => {
    if (!visible) return;
    const c = current || {};
    setPlace(c.place || ''); setCoords(c.lat ? { lat: c.lat, lng: c.lng } : null);
    setDate(c.date || isoOf(getToday())); setTime(c.time || nowTime());
    setNotes(c.notes || ''); setReward(c.reward || ''); setContact(c.contact || phone);
  }, [visible]);
  const locate = async () => {
    if (!Location) return missing('expo-location', 'Using your location');
    setLocating(true);
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== 'granted') throw new Error('Allow PawLink to use your location in your phone settings.');
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy ? Location.Accuracy.Balanced : 3 });
      const { latitude: lat, longitude: lng } = pos.coords;
      setCoords({ lat, lng });
      try {
        const [g] = await Location.reverseGeocodeAsync({ latitude: lat, longitude: lng });
        if (g) setPlace([g.street || g.name, g.district || g.subregion, g.city].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(', '));
      } catch (e) { if (!place) setPlace(`${lat.toFixed(5)}, ${lng.toFixed(5)}`); }
    } catch (e) { Alert.alert('Location', String(e.message || e)); }
    setLocating(false);
  };
  const submit = async () => {
    if (!place.trim()) return Alert.alert('Where was your pet last seen?', 'Enter a street, barangay or landmark, or use your current location.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return Alert.alert('Date format', 'Use YYYY-MM-DD, for example 2026-11-26.');
    if (!/^\d{1,2}:\d{2}\s?(AM|PM)$/i.test(time.trim())) return Alert.alert('Time format', 'Use a time like 5:30 PM.');
    if (!pkey(contact)) return Alert.alert('Contact number', 'Enter a mobile number people can call or text.');
    const f = {
      petId: pet.id, pet: pet.name, sp: pet.sp, breed: pet.breed || '', sex: pet.sex || '', age: pet.age || '', wt: pet.wt || '', chip: pet.chip || '',
      place: place.trim(), lat: coords ? coords.lat : null, lng: coords ? coords.lng : null, date, time: time.trim().toUpperCase(),
      notes: notes.trim(), reward: reward.trim(), contact: contact.trim(), contactName: name.split(' ')[0],
    };
    setBusy(true);
    try {
      if (current) await updateAlert(current, f); else await reportLost(f);
      onClose();
      if (!current) Alert.alert('Alert is ready', `Now share it so people near ${f.place} can watch out for ${pet.name}.${dbUrl ? ' Your clinic has also been told.' : ''}`);
    } catch (e) { Alert.alert('Could not save', String(e.message || e)); }
    setBusy(false);
  };
  if (!pet) return null;
  return (
    <Sheet visible={visible} title={current ? 'Edit lost-pet alert' : `Report ${pet.name} as lost`} onClose={onClose}>
      <Field label="Last seen where?" value={place} onChangeText={(v) => { setPlace(v); }} placeholder="e.g. Ayala Alabang, Muntinlupa" autoCapitalize="words" />
      <Pressable onPress={locate} style={{ marginTop: 8 }}>
        {locating ? <ActivityIndicator color={GREEN} style={{ alignSelf: 'flex-start' }} /> : <Text style={s.link}>📍 Use my current location{coords ? ' ✓ pinned on map' : ''}</Text>}
      </Pressable>
      <View style={s.row}>
        <View style={{ flex: 1, marginRight: 8 }}><Field label="Date (YYYY-MM-DD)" value={date} onChangeText={setDate} /></View>
        <View style={{ flex: 1 }}><Field label="Time" value={time} onChangeText={setTime} placeholder="5:30 PM" autoCapitalize="characters" /></View>
      </View>
      <Field label="Description (optional)" value={notes} onChangeText={setNotes} placeholder="Collar colour, markings, shy or friendly…" autoCapitalize="sentences" multiline />
      <Field label="Reward (optional)" value={reward} onChangeText={setReward} placeholder="e.g. ₱5,000" />
      <Field label="Contact number on the alert" value={contact} onChangeText={setContact} keyboardType="phone-pad" />
      <View style={{ height: 16 }} />
      <Btn kind="red" label={current ? 'Save changes' : 'Create Lost Pet Alert'} onPress={submit} busy={busy} />
    </Sheet>
  );
}

function PawAlert({ navigation, route }) {
  const { records, alerts, phone, name, updateAlert } = useCloud();
  const [sel, setSel] = useState(0);
  const [form, setForm] = useState(false);
  const [qr, setQr] = useState(false);
  useEffect(() => {
    const p = route && route.params;
    if (p && p.pet) { const i = records.findIndex((r) => r.name === p.pet); if (i >= 0) setSel(i); }
  }, [route && route.params, records.length]);
  const p = records[Math.min(sel, records.length - 1)];
  const mine = p ? alerts.filter((a) => a.petId === p.id).sort((a, b) => (b.created || '').localeCompare(a.created || '')) : [];
  const alert = mine.find((a) => a.state === 'lost');
  const contact = (alert && alert.contact) || phone;
  const text = alert ? alertText(alert, p) : '';

  const shareSheet = () => Share.share({ message: text, title: `Lost pet: ${alert.pet}` }).catch(() => {});
  const copyThen = async (app, url, fallback) => {
    if (!Clipboard) return shareSheet();
    await Clipboard.setStringAsync(text);
    Alert.alert('Alert text copied', `Paste it into your ${app} post, and add a clear photo of ${alert.pet}.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: `Open ${app}`, onPress: () => Linking.openURL(url).catch(() => (fallback ? Linking.openURL(fallback).catch(shareSheet) : shareSheet())) },
    ]);
  };
  const socials = [
    { k: 'Facebook', icon: 'facebook', color: '#1877F2', go: () => copyThen('Facebook', 'https://www.facebook.com/') },
    { k: 'Messenger', icon: 'facebook-messenger', color: '#A334FA', go: () => (mapLink(alert) ? Linking.openURL(`fb-messenger://share?link=${encodeURIComponent(mapLink(alert))}`).catch(() => copyThen('Messenger', 'https://www.messenger.com/')) : copyThen('Messenger', 'fb-messenger://', 'https://www.messenger.com/')) },
    { k: 'Instagram', icon: 'instagram', color: '#E1306C', go: () => copyThen('Instagram', 'instagram://app', 'https://www.instagram.com/') },
    { k: 'Viber', icon: 'viber', color: '#7360F2', go: () => Linking.openURL(`viber://forward?text=${encodeURIComponent(text)}`).catch(shareSheet) },
    { k: 'More', icon: null, go: shareSheet },
  ];
  const contactInfo = (how) => Alert.alert(`${how} ${contact}`, `This number is on every alert you share, so finders can ${how === 'Call' ? 'call' : 'text'} you.`, [
    { text: 'Change number', onPress: () => setForm(true) },
    { text: 'OK', style: 'cancel' },
  ]);
  const found = () => Alert.alert(`Is ${alert.pet} back home?`, 'This closes the alert. Remember to delete the posts you shared.', [
    { text: 'Not yet', style: 'cancel' },
    { text: 'Yes, found!', onPress: async () => {
      try { await updateAlert(alert, { state: 'found', foundAt: new Date().toISOString() }); Alert.alert('Welcome home! 🎉', `So glad ${alert.pet} is safe.`); } catch (e) { Alert.alert('Could not update', String(e.message || e)); }
    } },
  ]);

  return (
    <Screen back={() => navigation.goBack()}>
      <View style={s.alertHero}>
        <Ionicons name="notifications-outline" size={44} color={GREEN} />
        <View style={{ flex: 1, marginLeft: 12 }}>
          <Text style={[s.heroTitle, { color: DARK }]}>PawAlert</Text>
          <Text style={s.muted}>Share lost-pet alerts using your pet's QR ID.</Text>
        </View>
      </View>
      {!p ? (
        <Card><Text style={s.bold}>No pets yet</Text><Text style={s.muted}>PawAlert uses your pet's record and QR ID. Add a pet first from Home.</Text></Card>
      ) : (
        <>
          {records.length > 1 ? (
            <View style={[s.chipRow, { marginTop: 10 }]}>
              {records.map((r, i) => (
                <Pressable key={r.id || r.name} onPress={() => setSel(i)} style={[s.chip, i === sel && s.chipOn]}>
                  <Text style={{ color: i === sel ? '#fff' : GREEN, fontWeight: '600' }}>{emoji(r.sp)} {r.name}{alerts.some((a) => a.petId === r.id && a.state === 'lost') ? ' 🚨' : ''}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}

          <Pressable onPress={alert ? shareSheet : () => setForm(true)} style={[s.alertBanner, { marginTop: 10 }]}>
            <MCI name="bullhorn" size={44} color="#fff" />
            <View style={{ flex: 1, marginLeft: 14 }}>
              <Text style={{ color: '#fff', fontSize: 24, fontWeight: '800' }}>{alert ? 'Lost Pet Alert' : 'Report Lost Pet'}</Text>
              <Text style={{ color: '#fff', fontSize: 16, marginTop: 2 }}>{alert ? `Help us find ${p.name}!` : `Is ${p.name} missing? Create an alert.`}</Text>
            </View>
          </Pressable>

          <View style={[s.card, s.row, { alignItems: 'stretch' }]}>
            {petImg(p.sp) ? <Image source={petImg(p.sp)} style={s.alertPhoto} resizeMode="cover" /> : <View style={[s.alertPhoto, { backgroundColor: MINT, alignItems: 'center', justifyContent: 'center' }]}><Text style={{ fontSize: 48 }}>{emoji(p.sp)}</Text></View>}
            <View style={{ flex: 1, marginLeft: 10, justifyContent: 'center' }}>
              <Text style={s.h1}>{p.name} <Text style={{ color: p.sex === '♀' ? '#EC4899' : '#3B82F6' }}>{p.sex}</Text></Text>
              <Text style={s.muted}>{p.breed || p.sp}</Text>
              <Text style={s.muted}>{[p.age, p.wt].filter(Boolean).join(' • ')}</Text>
              <View style={[s.idPill, { marginTop: 8 }]}><MCI name="qrcode" size={14} color={DARK} /><Text style={s.idText}>QR ID: {p.id}</Text></View>
              <View style={[s.idPill, { backgroundColor: p.chip ? '#F1F7F3' : '#F4F4F4' }]}>
                <MCI name="paw" size={14} color={p.chip ? DARK : '#8A948E'} />
                <Text style={[s.idText, !p.chip && { color: '#8A948E' }]}>{p.chip ? 'Microchipped' : 'No microchip'}</Text>
                {p.chip ? <Ionicons name="checkmark-circle" size={16} color={GREEN} style={{ marginLeft: 4 }} /> : null}
              </View>
            </View>
            <Pressable onPress={() => setQr(true)} style={s.qrBox}>
              {QRCode ? <QRCode value={petQrText(p, contact, name.split(' ')[0])} size={64} /> : <Ionicons name="qr-code-outline" size={60} color={INK} />}
              <Text style={[s.bold, { fontSize: 12, marginTop: 4 }]}>My Pet QR</Text>
            </Pressable>
          </View>

          {alert ? (
            <>
              <Pressable onPress={() => (mapLink(alert) ? Linking.openURL(mapLink(alert)) : setForm(true))} style={[s.card, s.row, { padding: 0, overflow: 'hidden', alignItems: 'stretch' }]}>
                <View style={{ flex: 1, padding: 14 }}>
                  <View style={[s.row, { justifyContent: 'flex-start', alignItems: 'flex-start' }]}>
                    <Ionicons name="location" size={22} color={GREEN} />
                    <View style={{ marginLeft: 8, flex: 1 }}><Text style={s.bold}>Last Seen</Text><Text style={s.muted}>{alert.place}</Text></View>
                  </View>
                  <View style={[s.row, { justifyContent: 'flex-start', marginTop: 10 }]}>
                    <Ionicons name="calendar-outline" size={20} color={GREEN} />
                    <Text style={{ marginLeft: 8, color: INK }}>{fmt(alert.date)} • {alert.time}</Text>
                  </View>
                </View>
                {alert.lat ? (
                  <SafeMap pointerEvents="none" scrollEnabled={false} zoomEnabled={false} style={{ width: 130, minHeight: 110 }}
                    region={{ latitude: alert.lat, longitude: alert.lng, latitudeDelta: 0.01, longitudeDelta: 0.01 }}>
                    <Circle center={{ latitude: alert.lat, longitude: alert.lng }} radius={300} fillColor="rgba(217,48,37,0.18)" strokeColor="rgba(217,48,37,0.5)" />
                    <Marker coordinate={{ latitude: alert.lat, longitude: alert.lng }} />
                  </SafeMap>
                ) : null}
              </Pressable>

              <Pressable onPress={shareSheet} style={[s.btn, s.row, { justifyContent: 'center', marginTop: 12, backgroundColor: '#11715A' }]}>
                <Ionicons name="share-social" size={22} color="#fff" />
                <Text style={[s.btnText, { marginLeft: 10, fontSize: 18 }]}>Share Lost Pet Alert</Text>
              </Pressable>

              <View style={[s.row, { marginTop: 12 }]}>
                <Pressable onPress={() => contactInfo('Call')} style={s.miniTile}>
                  <Ionicons name="call" size={24} color={GREEN} />
                  <Text style={s.bold}>Call Me</Text><Text style={[s.muted, { fontSize: 11 }]}>{contact}</Text>
                </Pressable>
                <Pressable onPress={() => contactInfo('Text')} style={s.miniTile}>
                  <Ionicons name="chatbox-ellipses-outline" size={24} color={GREEN} />
                  <Text style={s.bold}>Text Me</Text><Text style={[s.muted, { fontSize: 11 }]}>{contact}</Text>
                </Pressable>
                <Pressable onPress={found} style={s.miniTile}>
                  <Ionicons name="alert-circle-outline" size={26} color={GREEN} />
                  <Text style={[s.bold, { color: GREEN }]}>Mark as Found</Text>
                </Pressable>
              </View>

              <Text style={[s.h2, { marginTop: 18 }]}>Share to Community</Text>
              <View style={[s.row, { marginTop: 10 }]}>
                {socials.map((x) => (
                  <Pressable key={x.k} onPress={x.go} style={s.socialBtn}>
                    {x.icon ? <FontAwesome5 name={x.icon} brand size={26} color={x.color} /> : <Ionicons name="ellipsis-horizontal" size={26} color={INK} />}
                    <Text style={{ fontSize: 11, marginTop: 4, color: INK }}>{x.k}</Text>
                  </Pressable>
                ))}
              </View>
              <Pressable onPress={() => setForm(true)} style={{ marginTop: 10 }}><Text style={s.link}>Edit alert details ›</Text></Pressable>
            </>
          ) : (
            <Card title="Keep your pet findable">
              <Text style={s.muted}>Put the My Pet QR on your pet's collar tag. Anyone who scans it with a phone camera sees {p.name}'s PawLink ID and your number.</Text>
              <View style={{ height: 12 }} />
              <Btn kind="red" label={`Report ${p.name} as lost`} onPress={() => setForm(true)} />
            </Card>
          )}

          {mine.filter((a) => a.state === 'found').length ? (
            <Card title="Past alerts">
              {mine.filter((a) => a.state === 'found').map((a) => (
                <View key={a.id} style={[s.row, s.rowItem]}>
                  <Text style={[s.muted, { flex: 1 }]}>Lost {fmt(a.date)} near {a.place}</Text>
                  <Pill text="Found" tone="ok" />
                </View>
              ))}
            </Card>
          ) : null}

          <LostSheet visible={form} onClose={() => setForm(false)} pet={p} current={alert} />
          <Sheet visible={qr} title={`${p.name}'s Pet QR`} onClose={() => setQr(false)}>
            <View style={{ alignItems: 'center', marginTop: 12 }}>
              {QRCode ? <QRCode value={petQrText(p, contact, name.split(' ')[0])} size={240} /> : <Text style={s.muted}>Showing the QR code needs: npx expo install react-native-svg, then npm install react-native-qrcode-svg</Text>}
              <Text style={[s.h2, { marginTop: 16 }]}>QR ID: {p.id}</Text>
              <Text style={[s.muted, { textAlign: 'center', marginTop: 8 }]}>Any phone camera can read this code. It shows {p.name}'s PawLink ID{p.chip ? ', microchip number' : ''} and your contact number ({contact}). Screenshot it to print on a collar tag.</Text>
            </View>
          </Sheet>
        </>
      )}
    </Screen>
  );
}

/* ---------- navigation ---------- */
const Tab = createBottomTabNavigator();
const tabs = [
  ['Home', Home, 'home-outline'],
  ['Pets', Pets, 'paw-outline'],
  ['Bookings', Bookings, 'calendar-outline'],
  ['Community', Community, 'people-outline'],
  ['Profile', Profile, 'person-outline'],
];
const hidden = { tabBarButton: () => null, tabBarItemStyle: { display: 'none' } };

function Root() {
  const { loaded, phone } = useCloud();
  if (!loaded) {
    return (
      <View style={[s.cream, { alignItems: 'center', justifyContent: 'center' }]}>
        <Image source={A.icon} style={{ width: 140, height: 140, borderRadius: 32 }} />
      </View>
    );
  }
  if (!pkey(phone)) return <AuthGate />;
  return (
    <NavigationContainer>
      <Tab.Navigator backBehavior={Platform.OS === 'android' ? 'history' : 'firstRoute'}
        screenOptions={{ headerShown: false, tabBarActiveTintColor: GREEN, tabBarLabelStyle: { fontSize: 10 }, tabBarHideOnKeyboard: true }}>
        {tabs.map(([name, comp, icon]) => (
          <Tab.Screen key={name} name={name} component={comp}
            options={{ tabBarIcon: ({ color, size }) => <Ionicons name={icon} size={size} color={color} /> }} />
        ))}
        <Tab.Screen name="PawSOS" component={SOS} options={hidden} />
        <Tab.Screen name="Clinics" component={Clinics} options={hidden} />
        <Tab.Screen name="Book" component={Book} options={hidden} />
        <Tab.Screen name="PawPharmacy" component={Pharmacy} options={hidden} />
        <Tab.Screen name="PawAlert" component={PawAlert} options={hidden} />
      </Tab.Navigator>
    </NavigationContainer>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <CloudProvider>
        <StatusBar style="dark" />
        <Root />
      </CloudProvider>
    </SafeAreaProvider>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F6FBF7' },
  scroll: { padding: 16, paddingBottom: 32 },
  brand: { fontSize: 18, fontWeight: '700', color: GREEN, marginBottom: 8 },
  h1: { fontSize: 24, fontWeight: '700', color: INK, marginBottom: 4 },
  h2: { fontSize: 17, fontWeight: '700', color: INK },
  bold: { fontWeight: '600', color: INK },
  muted: { color: '#5F6B64', marginTop: 2 },
  link: { color: GREEN, fontWeight: '600' },
  card: { backgroundColor: '#fff', borderRadius: 16, padding: 14, marginTop: 12, shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 8, elevation: 2 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  rowItem: { paddingVertical: 10 },
  pill: { borderRadius: 14, paddingHorizontal: 10, paddingVertical: 5 },
  outlineBtn: { borderWidth: 1, borderColor: GREEN, borderRadius: 18, paddingHorizontal: 12, paddingVertical: 6 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', marginTop: 12 },
  tile: { width: '48%', borderRadius: 16, padding: 16, marginBottom: 12, minHeight: 96, justifyContent: 'space-between' },
  tileText: { fontWeight: '600', color: INK },
  chip: { borderWidth: 1, borderColor: GREEN, borderRadius: 18, paddingHorizontal: 14, paddingVertical: 6, marginRight: 8, marginBottom: 8 },
  chipOn: { backgroundColor: GREEN },
  search: { borderWidth: 1, borderColor: '#CFE3D5', borderRadius: 20, paddingHorizontal: 14, paddingVertical: 8, backgroundColor: '#fff', marginVertical: 8 },
  dateBox: { width: 56, alignItems: 'center', backgroundColor: MINT, borderRadius: 12, paddingVertical: 6 },
  catTile: { width: '18.5%', minWidth: 62, alignItems: 'center', backgroundColor: MINT, borderRadius: 12, paddingVertical: 10, paddingHorizontal: 2, marginBottom: 8 },
  catText: { fontSize: 10, textAlign: 'center', marginTop: 4, color: INK },
  map: { height: 220, borderRadius: 12 },
  avatar: { width: 48, height: 48, borderRadius: 24, backgroundColor: GREEN, alignItems: 'center', justifyContent: 'center' },
  track: { height: 8, borderRadius: 4, backgroundColor: '#EEF1EF', marginTop: 4 },
  banner: { borderRadius: 10, paddingHorizontal: 12, paddingVertical: 6, marginBottom: 8 },
  btn: { backgroundColor: GREEN, borderRadius: 14, paddingVertical: 13, alignItems: 'center' },
  btnGhost: { backgroundColor: '#fff', borderWidth: 1, borderColor: GREEN },
  btnText: { color: '#fff', fontWeight: '700', fontSize: 16 },
  label: { fontWeight: '600', color: INK, marginBottom: 4 },
  input: { borderWidth: 1, borderColor: '#CFE3D5', borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: '#fff', fontSize: 16, color: INK },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap' },
  cream: { flex: 1, backgroundColor: CREAM },
  navTitle: { fontSize: 18, fontWeight: '700', color: INK },
  welcomeHero: { width: '100%', height: 200, borderRadius: 24, marginTop: 8 },
  welcomeH: { fontSize: 28, fontWeight: '800', color: DARK, textAlign: 'center', marginTop: 18 },
  featRow: { flexDirection: 'row', justifyContent: 'space-around', alignSelf: 'stretch', marginVertical: 20 },
  feat: { alignItems: 'center', width: 100 },
  featText: { fontSize: 12, textAlign: 'center', color: INK, marginTop: 4 },
  homeHero: { flexDirection: 'row', backgroundColor: '#DDF1E3', borderRadius: 20, overflow: 'hidden', height: 150 },
  homeHeroImg: { width: 190, height: 150 },
  greet: { fontSize: 26, fontWeight: '800', color: INK },
  tileTitle: { fontWeight: '700', color: INK, fontSize: 15 },
  tileSub: { color: '#5F6B64', fontSize: 12 },
  petBanner: { height: 150, borderRadius: 20, overflow: 'hidden', backgroundColor: '#DDF1E3', alignItems: 'center', justifyContent: 'center' },
  petBannerImg: { width: '100%', height: 150 },
  qr: { backgroundColor: '#fff', padding: 6, borderRadius: 10, marginLeft: 12 },
  tabRow: { flexDirection: 'row', justifyContent: 'space-around', marginTop: 14, borderBottomWidth: 1, borderBottomColor: '#DFE8E2' },
  tabItem: { alignItems: 'center', paddingVertical: 8, paddingHorizontal: 8, borderBottomWidth: 3, borderBottomColor: 'transparent' },
  tabItemOn: { borderBottomColor: GREEN },
  infoRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10 },
  infoIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: MINT, alignItems: 'center', justifyContent: 'center' },
  uploadBtn: { borderWidth: 1, borderColor: GREEN, borderRadius: 14, paddingVertical: 12, alignItems: 'center', backgroundColor: '#fff', marginTop: 4 },
  petChip: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: GREEN, borderRadius: 20, paddingHorizontal: 10, paddingVertical: 6, marginRight: 8, marginBottom: 8 },
  clinicIcon: { width: 56, height: 56, borderRadius: 14, backgroundColor: MINT, alignItems: 'center', justifyContent: 'center' },
  searchBar: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: '#DFE8E2', paddingHorizontal: 12, paddingVertical: 10 },
  map: { height: 200, borderRadius: 16, marginVertical: 12 },
  // PawPharmacy
  heroTitle: { fontSize: 28, fontWeight: '800', color: INK },
  pharmHero: { flexDirection: 'row', backgroundColor: '#E8F5EC', borderRadius: 20, overflow: 'hidden', minHeight: 140 },
  actionTile: { width: '23.5%', backgroundColor: '#fff', borderRadius: 16, paddingVertical: 12, paddingHorizontal: 2, alignItems: 'center', shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 6, elevation: 2 },
  actionTileOn: { backgroundColor: '#D4EFDC' },
  actionText: { fontSize: 12, textAlign: 'center', color: INK, marginTop: 6, fontWeight: '500' },
  nextBox: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#F1F7F3', borderRadius: 12, padding: 8, width: '48%', marginLeft: 8 },
  doseRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#E6F4EA', borderRadius: 16, padding: 12, marginTop: 10 },
  pharmCard: { width: 170, backgroundColor: '#fff', borderRadius: 16, padding: 12, marginRight: 10, marginTop: 10, marginBottom: 4, shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 6, elevation: 2 },
  dashed: { flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, borderStyle: 'dashed', borderColor: '#7FB894', borderRadius: 16, padding: 16, marginTop: 18, backgroundColor: '#F8FCF9' },
  // PawAlert
  alertHero: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#EAF6EE', borderRadius: 20, padding: 14 },
  alertBanner: { flexDirection: 'row', alignItems: 'center', backgroundColor: RED, borderRadius: 20, paddingHorizontal: 18, paddingVertical: 18 },
  alertPhoto: { width: 110, borderRadius: 14, minHeight: 130 },
  idPill: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#E1F3E6', borderRadius: 10, paddingHorizontal: 8, paddingVertical: 4, alignSelf: 'flex-start', marginTop: 4 },
  idText: { fontSize: 12, color: DARK, fontWeight: '600', marginLeft: 4 },
  qrBox: { alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff', borderRadius: 12, borderWidth: 1, borderColor: '#E3EBE6', padding: 6, marginLeft: 6 },
  miniTile: { width: '31.5%', backgroundColor: '#fff', borderRadius: 16, paddingVertical: 12, alignItems: 'center', shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 6, elevation: 2 },
  socialBtn: { width: '18.5%', backgroundColor: '#fff', borderRadius: 14, paddingVertical: 10, alignItems: 'center', shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 6, elevation: 2 },
});
