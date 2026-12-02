// End-to-end test against local emulators. See README "Testing locally".
// Needs: firebase emulators (firestore+auth), `wrangler pages dev dist-emu` on :8788.
// Run: node tests/e2e.mjs <dir with test photos p1.jpg..p12.jpg and bad.heic>
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || '/opt/node22/lib/node_modules/playwright');

const IMG = process.argv[2];
const URL = 'http://localhost:8788/';
const shots = process.env.SHOTS || IMG;
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(page, fn, arg, ms = 15000) {
  try { await page.waitForFunction(fn, arg, { timeout: ms }); return true; } catch { return false; }
}
const text = (page) => page.evaluate(() => document.body.innerText);

const browser = await chromium.launch();
const errs = [];
async function open(w, h, mobile) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: !!mobile, hasTouch: !!mobile });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errs.push(e.message));
  return [ctx, page];
}
// Add a person from the developer/owner screen and return their link key and code.
async function addPerson(page, name, role, phone = '') {
  if (!(await page.$('#pp-name'))) { await page.click('[data-act=menu]'); await page.click('[data-act=people]'); }
  await page.fill('#pp-name', name); await page.selectOption('#pp-role', role); await page.fill('#pp-phone', phone);
  await page.click('#pp-add');
  await page.waitForSelector('#cp-text[data-key]');
  const r = await page.evaluate(() => { const t = document.querySelector('#cp-text'); return { key: t.dataset.key, pin: t.dataset.pin, text: t.value }; });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#cp-text'));
  return r;
}
// A client opens the one shared link, types the phone number and (first time) chooses a code.
async function clientIn(page, phone, code, first) {
  await page.goto(URL + '#c'); await page.waitForSelector('#cl-phone');
  await page.fill('#cl-phone', phone); await page.click('[data-act=clientStep]');
  await page.waitForSelector('#cl-code');
  await page.fill('#cl-code', code); if (first) await page.fill('#cl-code2', code);
  await page.click('[data-act=clientStep]');
}
async function login(page, key, pin) {
  await page.goto(URL + '#k=' + key);
  await page.waitForSelector('#pin-in');
  await page.fill('#pin-in', pin); await page.click('[data-act=login]');
}

/* ---------- 1. setup: the developer ---------- */
const [A, a] = await open(1280, 900);
await a.goto(URL);
ok(await until(a, () => !!document.querySelector('#su-name')), 'setup screen shows on a fresh install');
ok(!/Tayyab|Who is using/.test(await text(a)), 'no list of people on the first screen');
await a.fill('#su-name', 'Zahid');
await a.fill('#su-code', 'dev-code-1'); await a.fill('#su-code2', 'dev-code-1'); await a.fill('#su-key', 'wrong');
await a.click('[data-act=setup]');
ok(await until(a, () => /setup phrase/i.test(document.querySelector('#login-err')?.textContent || '')), 'wrong setup phrase refused');
await a.fill('#su-key', 'test-setup-key'); await a.click('[data-act=setup]');
ok(await until(a, () => /Your private link/.test(document.body.innerText)), 'developer made; private link shown');
const devLink = await a.inputValue('#cp-text');
await a.keyboard.press('Escape');
ok(await until(a, () => /TEST/.test(document.querySelector('#hdr').innerText)), 'test site is marked TEST');

/* ---------- 2. people: owner, two dispatchers, a client ---------- */
const owner = await addPerson(a, 'Tayyab bhai', 'owner');
ok(/#k=/.test(owner.text) && /Code: \d{6}/.test(owner.text), 'invite has a private link and a 6-digit code');
const d1 = await addPerson(a, 'Bilal', 'dispatcher', '0333 5556667');
const d2 = await addPerson(a, 'Other City', 'dispatcher');
const pa = await addPerson(a, 'Hamza', 'passenger', '0301 9998887');
await a.keyboard.press('Escape'); await a.keyboard.press('Escape');

/* ---------- 3. owner logs in with link + code and prepares a flight ---------- */
const [O, o] = await open(1280, 900);
await o.goto(URL + '#k=' + owner.key);
ok(await until(o, () => /Welcome back/.test(document.body.innerText)) && !/Tayyab/.test(await text(o)), 'a link alone does not say whose it is');
await o.fill('#pin-in', '000000'); await o.click('[data-act=login]');
ok(await until(o, () => /not right/.test(document.querySelector('#login-err')?.textContent || '')), 'wrong code refused');
await o.fill('#pin-in', owner.pin); await o.click('[data-act=login]');
ok(await until(o, () => /No flight yet/.test(document.body.innerText)), 'owner logged in');
ok(await o.evaluate(() => location.hash.startsWith('#k=')), 'the link stays in the address bar, so a refresh stays on the same page');
await o.click('[data-act=flights]'); await o.fill('#nf-label', 'PK 853'); await o.click('[data-act=createFlight]');
ok(await until(o, () => /PK 853/.test(document.querySelector('#hdr').innerText)), 'flight created');
ok(await until(o, () => /No passengers yet/.test(document.body.innerText)), 'a new flight opens on the Flight tab');
await o.click('[data-act=tab][data-v=photos]');
await o.setInputFiles('input[data-up][multiple]', [1, 2, 3, 4].map((n) => `${IMG}/p${n}.jpg`));
ok(await until(o, () => [...document.querySelectorAll('.card .num')].map((x) => x.textContent).sort().join() === '#1,#2,#3,#4', null, 25000), '4 items numbered #1-#4');
await o.setInputFiles('input[data-up][multiple]', [`${IMG}/bad.heic`]);
ok(await until(o, () => /bad\.heic/.test(document.body.innerText)), 'HEIC failure names the file');
await o.click('.card:nth-child(1) .ph'); await o.click('.card:nth-child(2) .ph', { modifiers: ['Shift'] });
ok(await until(o, () => document.querySelectorAll('.card.sel').length === 2), 'shift-click range select');
await o.click('#selbar [data-act=selToGroup]'); await o.click('[data-pg=__new]');
await o.fill('#gs-raw', 'Qasim Imtiaz\n03161749964\nWasu Road Near Chungi Number 8 Mandi Bahauddin\nTCS / Leopards');
await o.click('#gs-read');
ok(await until(o, () => document.querySelector('#gs-phone')?.value === '03161749964' && document.querySelector('#gs-city')?.value === 'Mandi Bahauddin', null, 1500), 'address fills in instantly');
await o.click('#gs-save');
ok(await until(o, () => document.querySelector('.gpanel .pno')?.textContent === 'P1' && /Qasim Imtiaz/.test(document.querySelector('.gpanel').innerText)), 'parcel P1 made for Qasim');
ok(await until(o, () => /not shared with dispatcher/.test(document.querySelector('.gpanel').innerText)), 'new parcel: address not shared with the dispatcher');
// second parcel
await o.click('[data-act=tab][data-v=groups]'); await o.click('[data-act=newGroupSel]');
await o.fill('#gs-raw', 'Sana Bibi\n0345 1234567\nHouse 5 Gulberg III Lahore\nDaewoo'); await o.click('#gs-read'); await wait(300); await o.click('#gs-save');
ok(await until(o, () => document.querySelectorAll('#view .ptab .pno').length === 2 && ![...document.querySelectorAll('#view .ptab .pno')].some((x) => x.textContent.includes('~'))), 'second parcel numbered P2 (Parcels table)');
// put Bilal on the flight
await o.click('[data-act=flights]');
await o.click('[data-disp] >> text=Bilal');
ok(await until(o, () => /Bilal can now see/.test(document.querySelector('#toasts').innerText)), 'dispatcher Bilal added to the flight');
await o.keyboard.press('Escape');

/* ---------- 4. dispatcher: sees the work, not the receivers ---------- */
const [B, b] = await open(375, 760, true);
await b.goto(URL);
ok(await until(b, () => /Open your private link/.test(document.body.innerText)) && !/Tayyab|Bilal|Zahid|Abdullah/.test(await text(b)), 'without a link: no names, only "open your private link"');
await login(b, d1.key, d1.pin);
ok(await until(b, () => /To do/.test(document.body.innerText) && !!document.querySelector('.strip'), null, 20000), 'dispatcher opens on To do');
await b.click('[data-act=tab][data-v=photos]');
ok(await until(b, () => document.querySelectorAll('.card').length === 4, null, 20000), 'dispatcher sees the 4 items of his flight');
await b.click('[data-act=tab][data-v=service]');
ok(await until(b, () => document.querySelectorAll('.parcel').length === 2), 'dispatcher sees both parcels');
let bt = await text(b);
ok(/P1/.test(bt) && /TCS/.test(bt) && /Mandi Bahauddin/.test(bt), 'dispatcher sees parcel number, service and city');
ok(!/Qasim|0316|Wasu Road|Sana|0345|Gulberg/.test(bt), 'receiver name, phone and address are NOT on the dispatcher screen');
ok(/has not shared this address yet/.test(bt), 'dispatcher is told the address is not shared yet');
const ids = await b.evaluate(() => window.__t.ids());
const direct = await b.evaluate(async (g) => ({
  priv: await window.__t.get('groupsPrivate/' + g),
  privList: await window.__t.list('groupsPrivate'),
  people: await window.__t.list('people'),
  book: await window.__t.list('book'),
  delItem: await window.__t.del('items/' + window.__t.ids().items[0]),
  flight: await window.__t.upd('flights/' + window.__t.ids().fid, { label: 'hacked' }),
  svc: await window.__t.upd('groups/' + g, { dids: [] }),
  slip: await window.__t.upd('groupsPrivate/' + g, { slipOk: true }),
}), ids.groups[0]);
ok(direct.priv === 'permission-denied' && direct.privList === 'permission-denied', 'going around the app: receiver details are refused by the database (' + direct.priv + ')');
ok(direct.people === 'permission-denied' && direct.book === 'permission-denied', 'going around the app: people list and address book refused');
ok(direct.delItem === 'permission-denied', 'going around the app: dispatcher cannot delete items');
ok(direct.flight === 'permission-denied' && direct.svc === 'permission-denied' && direct.slip === 'permission-denied', 'going around the app: dispatcher cannot change the flight, who sees a parcel, or show slips to clients');
ok(await b.evaluate(() => !document.querySelector('.del') && document.documentElement.scrollWidth <= 375), 'no delete buttons; fits a 375px phone');

/* ---------- 5. a dispatcher who is not on the flight sees nothing ---------- */
const [X, x] = await open(375, 760, true);
await login(x, d2.key, d2.pin);
ok(await until(x, () => /not on any flight/.test(document.body.innerText)), 'other dispatcher: "not on any flight"');
const xd = await x.evaluate(async (i) => [await window.__t.get('flights/' + i.fid), await window.__t.get('items/' + i.items[0]), await window.__t.get('groups/' + i.groups[0])], ids);
ok(xd.every((r) => r === 'permission-denied'), 'other dispatcher: flight, items and parcels refused by the database');
await X.close();

/* ---------- 6. release one parcel ---------- */
await o.click('[data-act=tab][data-v=service]');
await o.click('[data-key="sec-TCS"] [data-act=release]');
ok(await until(b, () => /Qasim Imtiaz/.test(document.body.innerText) && /0316 1749964/.test(document.body.innerText), null, 15000), 'after release: dispatcher sees Qasim and his phone');
bt = await text(b);
ok(!/Sana|0345|Gulberg/.test(bt), 'the parcel that was not released stays hidden');
ok(await b.evaluate(() => !!document.querySelector('a[href^="https://wa.me/923161749964"]') && !!document.querySelector('a[href^="tel:03161749964"]')), 'call and WhatsApp buttons appear for the released receiver');
// dispatcher works: mark sent, with undo, and tracking
await b.click('.parcel .pk');
ok(await until(o, () => !!document.querySelector('[data-act=openSent]') || /1 sent/.test(document.body.innerText), null, 15000), 'dispatcher marks P1 sent; owner sees it');
await b.click('#toasts .undo');
ok(await until(o, () => document.querySelectorAll('.parcel:not(.done)').length === 2, null, 15000), 'undo mark sent syncs back');
// hide again
await o.click('[data-key="sec-TCS"] [data-act=release]');
ok(await until(b, () => !/Qasim/.test(document.body.innerText), null, 15000), 'owner hides it again: gone from the dispatcher screen');
await o.click('[data-act=releaseSvc][data-v=Daewoo]');
ok(await until(b, () => /Sana Bibi/.test(document.body.innerText), null, 15000), '"Show all Daewoo to dispatcher" releases that courier\'s parcels');

/* ---------- 6a. a dispatcher adds an address and sorts an item ---------- */
await b.click('[data-act=tab][data-v=photos]'); await b.click('[data-act=show][data-v=un]');
await b.click('.card:nth-child(1) .ph'); await b.click('#selbar [data-act=selToGroup]'); await b.click('[data-pg=__new]');
await b.fill('#gs-raw', 'Imran Shah\n0312 3456789\nKhyber Bazaar Shop 4 Peshawar\nDaewoo'); await b.click('#gs-read'); await wait(400); await b.click('#gs-save');
ok(await until(b, () => /Imran Shah/.test(document.body.innerText) && /Khyber Bazaar/.test(document.body.innerText) || (document.querySelector('[data-act=tab][data-v=groups]')?.click(), false), null, 15000), 'dispatcher makes a parcel himself and sees the address he typed');
ok(await until(o, () => (document.querySelector('[data-act=tab][data-v=groups]')?.click(), /Added by Bilal/.test(document.body.innerText) && /Imran Shah/.test(document.body.innerText)), null, 15000), 'owner sees it, marked as added by the dispatcher');
await o.click('[data-act=tab][data-v=service]'); await b.click('[data-act=tab][data-v=service]');

/* ---------- 6b. flight day: passenger, bags, timed release ---------- */
await o.evaluate(() => { window.__noTick = true; }); // so the server timer (the dispatcher's path) is what opens it
await o.click('[data-act=tab][data-v=flight]');
await o.selectOption('#fl-pass', { label: 'Hamza' }); await o.click('[data-act=addTrip]');
ok(await until(o, () => /Hamza/.test(document.querySelector('.trip')?.innerText || '')), 'owner adds passenger Hamza to the flight');
await o.fill('.trip [data-f=checked]', '2'); await o.press('.trip [data-f=checked]', 'Tab');
await o.fill('.trip [data-f=hand]', '1'); await o.press('.trip [data-f=hand]', 'Tab');
await b.click('[data-act=tab][data-v=flight]');
ok(await until(b, () => /Passenger 1/.test(document.body.innerText) && /2 checked bags, 1 hand carry/.test(document.body.innerText), null, 15000), 'dispatcher sees 1 passenger, 2 checked bags, 1 hand carry');
bt = await text(b);
ok(!/Hamza|0301/.test(bt) && /not released yet/i.test(bt), 'dispatcher does not see who the passenger is');
const tripId = await o.evaluate(() => document.querySelector('.trip [data-f=checked]').dataset.trip);
const td = await b.evaluate(async (t) => [await window.__t.get('tripsPrivate/' + t), await window.__t.list('tripsPrivate'), await window.__t.upd('trips/' + t, { checked: 9 })], tripId);
ok(td.every((r) => r === 'permission-denied'), 'going around the app: passenger identity refused, bag counts cannot be changed by the dispatcher');
// the passenger's own page
const [P, p] = await open(375, 760, true);
await login(p, pa.key, pa.pin);
ok(await until(p, () => /Hello Hamza/.test(document.body.innerText) && /PK 853/.test(document.body.innerText) && /checked bags/.test(document.body.innerText), null, 15000), 'passenger sees his flight and bag count');
let pt = await text(p);
ok(!/Bilal|0333|Qasim|Sana|Tayyab/.test(pt) && /when it is released|Pakistan time/.test(pt), 'passenger does not see the dispatcher, or any client');
const pd = await p.evaluate(async (i) => [await window.__t.get('flights/' + i.fid), await window.__t.list('items'), await window.__t.list('people'), await window.__t.list('trips')], ids);
ok(pd.every((r) => r === 'permission-denied'), 'a passenger login can read nothing from the database directly');
// timer: landing in 5 minutes, release 10 minutes before = already due
const pk = new Date(Date.now() + 5 * 60000 + 5 * 3600000).toISOString();
await o.fill('#fl-date', pk.slice(0, 10)); await o.fill('#fl-time', pk.slice(11, 16)); await o.click('[data-act=saveLanding]');
ok(await until(b, () => /Hamza/.test(document.body.innerText) && /0301 9998887/.test(document.body.innerText), null, 20000), 'timer: 10 minutes before landing the dispatcher sees the passenger (opened by the server)');
ok(await until(o, () => /can see each other/.test(document.querySelector('.trip')?.innerText || ''), null, 15000), 'owner sees that the contact is now open');
await p.click('[data-act=portalReload]');
ok(await until(p, () => /Bilal/.test(document.body.innerText) && /0333 5556667/.test(document.body.innerText) && !!document.querySelector('a[href^="https://wa.me/923335556667"]'), null, 15000), 'passenger now sees the dispatcher with call and WhatsApp buttons');
// collecting bags
await b.click('[data-act=gotBag][data-k=checked][data-d="1"]');
ok(await until(o, () => /collected 1 of 2/.test(document.querySelector('.trip')?.innerText || ''), null, 15000), 'dispatcher ticks a collected bag; owner sees 1 of 2');
// hide again
await o.click('[data-act=tripRelease][data-on="0"]');
ok(await until(b, () => !/Hamza/.test(document.body.innerText) && /Passenger 1/.test(document.body.innerText), null, 15000), 'owner hides it again: dispatcher loses the passenger contact');
await p.click('[data-act=portalReload]');
ok(await until(p, () => !/Bilal/.test(document.body.innerText) && /when it is released/.test(document.body.innerText), null, 15000), 'and the passenger loses the dispatcher contact');
await o.click('[data-act=tripRelease][data-on="1"]');
ok(await until(b, () => /Hamza/.test(document.body.innerText), null, 15000), '"Release now" by hand works too');
await o.screenshot({ path: `${shots}/o-flight.png` }); await b.screenshot({ path: `${shots}/b-flight.png` });
await P.close();
// receive check
await b.click('[data-act=tab][data-v=photos]'); await b.click('[data-act=show][data-v=all]');
await until(b, () => document.querySelectorAll('.card').length === 4);
await b.click('.card:nth-child(1) .ph'); await b.click('#selbar [data-act=selRecv][data-v=ok]');
await b.click('.card:nth-child(2) .ph'); await b.click('#selbar [data-act=selRecv][data-v=missing]');
await o.click('[data-act=tab][data-v=photos]'); await o.click('[data-act=show][data-v=all]');
ok(await until(o, () => /Received/.test(document.querySelector('.card:nth-child(1) .recv')?.textContent || '') && /Missing/.test(document.querySelector('.card:nth-child(2) .recv')?.textContent || '') && /2 of 4 checked, 1 missing/.test(document.body.innerText), null, 15000), 'receive check: dispatcher marks received and missing; owner sees it');
await o.click('[data-act=tab][data-v=service]'); await b.click('[data-act=tab][data-v=service]');

/* ---------- 6c. the client's page ---------- */
await o.click('[data-act=tab][data-v=photos]'); await o.click('[data-act=show][data-v=all]');
await o.fill('.card:nth-child(1) .nm', 'seed packet'); await o.fill('.card:nth-child(1) .qt', '3'); await wait(900);
await o.click('[data-act=tab][data-v=service]');
await o.click('[data-key="sec-TCS"] [data-act=editGroup]');
ok(await until(o, () => /Client: Qasim Imtiaz \(known from before\)/.test(document.querySelector('#gs-client')?.textContent || '')), 'the parcel made from a pasted address is a client already');
await o.fill('#gs-tracking', 'TRK123');
const [fc] = await Promise.all([o.waitForEvent('filechooser'), o.click('[data-rnew]')]);
await fc.setFiles(`${IMG}/p8.jpg`);
ok(await until(o, () => !!document.querySelector('.rthumb'), null, 15000), 'owner adds a booking slip photo');
await o.click('#gs-save');
ok(await until(o, () => /Client: Qasim Imtiaz/.test(document.body.innerText) && /Slip and tracking hidden from client/.test(document.body.innerText)), 'parcel shows its client; slip starts hidden from him');
// the one shared client link
await o.click('[data-act=menu]'); await o.click('[data-act=clients]');
ok(await until(o, () => /One link for all clients/.test(document.body.innerText) && /Qasim Imtiaz/.test(document.body.innerText) && /Sana Bibi/.test(document.body.innerText) && /Not opened yet/.test(document.body.innerText)), 'Clients page: made automatically from the parcels, nobody added by hand');
ok(await o.evaluate(() => /wa\.me\/\?text=.*%23c/.test(document.querySelector('.box a.wa')?.href || '')), 'one shared client link with a WhatsApp button');
await o.click('#rail [data-act=tab][data-v=service]');
const [K, k] = await open(375, 760, true);
await k.goto(URL + '#c'); await k.waitForSelector('#cl-phone');
await k.fill('#cl-phone', '0399 0000000'); await k.click('[data-act=clientStep]');
ok(await until(k, () => /not on our list/.test(document.querySelector('#login-err')?.textContent || '')), 'shared link: an unknown number is refused, nothing else is shown');
await clientIn(k, '0316-1749964', '4455', true);
ok(await until(k, () => /Hello Qasim Imtiaz/.test(document.body.innerText) && /PK 853/.test(document.body.innerText) && /Wasu Road/.test(document.body.innerText), null, 15000), 'shared link: client types his phone, chooses a code, sees his parcel');
let kt = await text(k);
ok(/seed packet ×3/.test(kt) && /Your items so far/.test(kt) && /My delivery details/.test(kt), 'client sees his items, the running total and his delivery details');
ok(!/Sana|Gulberg|Bilal|Hamza|0333|0301|Tayyab|TRK123|issing/.test(kt), 'client sees no other client, no dispatcher, no passenger, no "missing", and no slip yet');
ok(await k.evaluate(() => document.documentElement.scrollWidth <= 375), 'client page fits a 375px phone');
const kd = await k.evaluate(async (i) => ({
  db: [await window.__t.get('flights/' + i.fid), await window.__t.list('items'), await window.__t.get('groupsPrivate/' + i.groups[0]), await window.__t.list('people')],
  other: await window.__t.api('portal?slip=' + i.groups[1]).then(() => 'ok', (e) => e.message),
  slip: await window.__t.api('portal?slip=' + i.groups[0]).then(() => 'ok', (e) => e.message),
}), ids);
ok(kd.db.every((r) => r === 'permission-denied'), 'client login: database refuses everything directly, including the client list');
ok(/No slip/.test(kd.other) && /No slip/.test(kd.slip), 'client cannot fetch another client\'s slip, or his own before it is released');
// client corrects his details, AI-free paste fills the boxes
await k.click('[data-act=myDetails]'); await k.fill('#ce-address', 'New Street 9, Model Town'); await k.click('[data-svc=Daewoo]'); await k.click('#ce-save');
ok(await until(k, () => /New Street 9/.test(document.body.innerText) && /TCS \/ Leopards \/ Daewoo/.test(document.body.innerText), null, 15000), 'client changes address and service on his own page');
ok(await until(o, () => /New Street 9/.test(document.body.innerText) && /changed the delivery details/.test(document.body.innerText), null, 15000), 'owner sees the new address on the parcel, flagged as changed by the client');
await o.click('[data-act=cEditOk]');
// release the slip
await o.click('[data-act=clientShow][data-k=slipOk]');
await wait(1500); await k.click('[data-act=portalReload]');
ok(await until(k, () => /TRK123/.test(document.body.innerText) && !!document.querySelector('.slipb img'), null, 15000), 'after the owner approves: client sees tracking number and slip');
await k.click('[data-act=clientSlip]');
ok(await until(k, () => (document.querySelector('#ph-img')?.src || '').startsWith('data:image/jpeg'), null, 15000), 'client opens the full slip photo');
await k.goBack();
await o.click('[data-key="sec-TCS"] .parcel .pk');
await wait(1500); await k.click('[data-act=portalReload]');
ok(await until(k, () => /Sent/.test(document.querySelector('.cparcel .svc')?.textContent || ''), null, 15000), 'when sent: client sees "Sent"');
await o.click('#toasts .undo');
ok(await until(o, () => document.querySelectorAll('.parcel:not(.done)').length === 3, null, 15000), 'owner undoes the test "sent"');
await k.screenshot({ path: `${shots}/k-client.png`, fullPage: true });
await K.close();
// same phone on a new device: the code is asked; another client sees only her own
const [K2, k2] = await open(375, 760, true);
await clientIn(k2, '03161749964', '0000', false);
ok(await until(k2, () => /not right/.test(document.querySelector('#login-err')?.textContent || '')), 'second device: a wrong code is refused');
await k2.fill('#cl-code', '4455'); await k2.click('[data-act=clientStep]');
ok(await until(k2, () => /Hello Qasim Imtiaz/.test(document.body.innerText), null, 15000), 'second device: the right code opens it');
await K2.close();
const [K3, k3] = await open(375, 760, true);
await clientIn(k3, '0345 1234567', '7788', true);
ok(await until(k3, () => /Hello Sana Bibi/.test(document.body.innerText) && /Gulberg/.test(document.body.innerText), null, 15000) && !/Qasim|Wasu|New Street/.test(await text(k3)), 'another client sees only her own parcel');
await K3.close();
// personal link fallback, and the owner closing the shared link for one client
await o.click('[data-act=menu]'); await o.click('[data-act=clients]');
ok(await until(o, () => /Qasim Imtiaz[\s\S]*Opened the link/.test(document.body.innerText)), 'owner sees that Qasim has opened the link');
await o.click('[data-key^="cl-"]:has-text("Qasim") [data-cl]');
await o.click('#mc-link');
await o.waitForSelector('#cp-text[data-key]');
const ckey = await o.evaluate(() => document.querySelector('#cp-text').dataset.key);
ok(await o.evaluate(() => /#p=/.test(document.querySelector('#cp-text').value) && !!document.querySelector('#cp-btn') && /wa\.me\/923161749964\?text=/.test(document.querySelector('#sheets .sheet-wrap:last-child a.wa').href)), 'personal link: message with Copy and a WhatsApp button straight to the client');
await o.keyboard.press('Escape'); await o.keyboard.press('Escape'); await o.waitForFunction(() => !document.querySelector('#sheets .sheet-wrap'));
await o.click('[data-act=menu]'); await o.click('[data-act=clients]');
await o.click('[data-key^="cl-"]:has-text("Qasim") [data-cl]');
await o.uncheck('#mc-shared');
await o.click('#mc-reset'); await o.click('[data-ch="1"]');
ok(await until(o, () => /Code reset/.test(document.querySelector('#toasts').innerText)), 'owner resets the client\'s code');
await o.keyboard.press('Escape'); await o.keyboard.press('Escape');
const [K4, k4] = await open(375, 760, true);
await k4.goto(URL + '#c'); await k4.waitForSelector('#cl-phone'); await k4.fill('#cl-phone', '03161749964'); await k4.click('[data-act=clientStep]');
ok(await until(k4, () => /use the private link/.test(document.body.innerText)), 'shared link turned off for this client: he is told to use his private link');
await k4.goto(URL + '#p=' + ckey);
ok(await until(k4, () => /Hello Qasim Imtiaz/.test(document.body.innerText) && /New Street 9/.test(document.body.innerText), null, 15000), 'his personal link opens his page straight away');
await K4.close();
await o.click('[data-act=tab][data-v=service]');

/* ---------- 6d. many slips at once, and expenses ---------- */
const [fc2] = await Promise.all([b.waitForEvent('filechooser'), b.click('[data-act=slips]')]);
await fc2.setFiles([`${IMG}/p5.jpg`, `${IMG}/p6.jpg`]);
ok(await until(b, () => document.querySelectorAll('.bk.slip').length === 2 && /Choose the parcel|could not read/i.test(document.querySelector('#sl-st')?.textContent || ''), null, 30000), 'two slips load; without AI the dispatcher picks the parcel by hand');
ok(await b.evaluate(() => /receiver hidden/.test(document.querySelector('.bk.slip select').innerText) && !/Qasim/.test(document.querySelector('.bk.slip select').innerText)), 'the parcel list in the slip screen still hides unreleased receivers');
await b.selectOption('.bk.slip:nth-child(1) [data-f=gid]', ids.groups[1]);
await b.fill('.bk.slip:nth-child(1) [data-f=tracking]', 'DW777'); await b.fill('.bk.slip:nth-child(1) [data-f=charges]', '450');
await b.fill('.bk.slip:nth-child(1) [data-f=code]', 'BK-55');
await b.click('#sl-save'); await b.click('[data-ch="1"]');
ok(await until(o, () => /DW777/.test(document.body.innerText) && /Rs 450/.test(document.body.innerText) && /Booked/.test(document.querySelector('[data-key="sec-Daewoo"]')?.innerText || ''), null, 20000), 'slip saved on the chosen parcel: owner sees tracking, charges and "Booked"');
await b.click('[data-act=tab][data-v=flight]'); await b.click('[data-act=addExpense]');
await b.fill('#ex-amount', '1200'); await b.fill('#ex-note', 'Airport ride'); await b.click('#ex-save');
await o.click('[data-act=tab][data-v=flight]');
ok(await until(o, () => /Airport ride/.test(document.body.innerText) && /Bilal/.test(document.querySelector('[data-key="fl-exp"]').innerText) && /All together Rs 1,650/.test(document.body.innerText), null, 15000), 'dispatcher adds an expense; owner sees it with the total (1,200 + 450 courier)');
await o.click('[data-act=addExpense]'); await o.fill('#ex-amount', '300'); await o.fill('#ex-note', 'Tape and boxes'); await o.click('[data-cat=Packing]'); await o.click('#ex-save');
ok(await until(o, () => /Tape and boxes/.test(document.body.innerText) && /All together Rs 1,950/.test(document.body.innerText), null, 15000), 'owner adds his own expense');
await wait(1500);
ok(await b.evaluate(() => /My expenses · Rs 1,200/.test(document.body.innerText) && !/Tape and boxes/.test(document.body.innerText)), 'dispatcher sees only his own expenses');
const ed = await b.evaluate(async () => await window.__t.list('expenses'));
ok(ed === 'permission-denied', 'going around the app: the full expense list is refused to a dispatcher');
await o.click('[data-act=tab][data-v=service]'); await b.click('[data-act=tab][data-v=service]');

/* ---------- 6e. desk screens: needs action, booking code search, what the passenger carries ---------- */
await o.click('#rail [data-act=tab][data-v=needs]');
ok(await until(o, () => /Needs action/.test(document.querySelector('#view h1')?.textContent || '') && document.querySelectorAll('#view .strip .st').length >= 5 && !!document.querySelector('#view .ptab .pr')), 'Needs action: summary tiles and the parcel table with progress');
await o.click('#rail [data-act=gstage][data-v=booked]');
ok(await until(o, () => /DW777/.test(document.querySelector('#view .ptab')?.innerText || '') && document.querySelectorAll('#view .ptab tbody tr').length === 1), 'left panel: Booked lists only the booked parcel');
await o.click('[data-act=gstage][data-v=""]'); await o.fill('#q', 'BK-55');
ok(await until(o, () => document.querySelectorAll('#view .ptab tbody tr').length === 1 && /DW777/.test(document.querySelector('#view .ptab').innerText)), 'the booking code from the slip is saved and can be searched');
await o.fill('#q', '');
await o.click('[data-act=gview][data-v=board]');
ok(await until(o, () => document.querySelectorAll('#view .kcol').length >= 3), 'Parcels as a board, one column per stage');
await o.click('[data-act=gview][data-v=table]');
await o.click('#view .ptab tbody tr:has-text("DW777")');
ok(await until(o, () => !!document.querySelector('#sheets .sheet-wrap.side #gs-top .pr') && document.querySelector('#gs-code')?.value === 'BK-55'), 'a parcel opens in the side panel with its progress and booking code');
await o.keyboard.press('Escape');
await o.click('#rail [data-act=tab][data-v=photos]'); await o.click('[data-act=show][data-v=all]');
await o.click('.card:nth-child(1) .ph'); await o.click('#selbar [data-act=selCarry]');
await o.selectOption('#ca-trip', { label: 'Hamza' }); await o.click('#ca-how [data-c=person]');
await o.fill('#ca-np', 'Keep it in your pocket'); await o.fill('#ca-nd', 'Check it switches on'); await o.click('#ca-ok');
ok(await until(o, () => /On person/.test(document.querySelector('.card:nth-child(1) .cbadge')?.textContent || ''), null, 10000), 'owner gives an item to Hamza to carry on his person');
await o.click('#rail [data-act=tab][data-v=flight]');
ok(await until(o, () => /Carries 1 item/.test(document.querySelector('.trip')?.innerText || '') && /Keep it in your pocket/.test(document.querySelector('.trip').innerText)), 'Flight: what Hamza carries, with the notes');
await b.click('[data-act=tab][data-v=flight]');
ok(await until(b, () => /Check it switches on/.test(document.body.innerText) && !/Keep it in your pocket/.test(document.body.innerText), null, 15000), 'dispatcher sees the item on Hamza with the note meant for him');
await b.click('[data-act=gotItem]');
ok(await until(o, () => /1 on the person, 1 collected/.test(document.querySelector('.trip')?.innerText || ''), null, 15000), 'dispatcher ticks it as collected; owner sees it');
await o.click('#rail [data-act=tab][data-v=service]'); await b.click('[data-act=tab][data-v=service]');

/* ---------- 7. view as ---------- */
await a.reload();
ok(await until(a, () => /PK 853/.test(document.querySelector('#hdr').innerText), null, 15000), 'developer sees the flight the owner made');
await a.click('[data-act=tab][data-v=service]');
ok(await until(a, () => /Qasim Imtiaz/.test(document.body.innerText) && /Sana Bibi/.test(document.body.innerText)), 'developer sees every receiver');
await a.click('[data-act=menu]'); await a.click('[data-act=people]');
await a.click('.prow:has-text("Bilal") [data-pp]'); await a.click('#mp-view');
ok(await until(a, () => /Viewing as Bilal/.test(document.body.innerText), null, 15000), 'view-as banner shows');
await a.click('[data-act=tab][data-v=service]').catch(() => {});
ok(await until(a, () => /Sana Bibi/.test(document.body.innerText) && document.querySelectorAll('.parcel').length === 3, null, 15000), 'view-as shows what Bilal sees (released parcel)');
ok(!/Qasim|0316/.test(await text(a)), 'view-as hides what Bilal cannot see');
const vw = await a.evaluate(async (i) => [await window.__t.get('groupsPrivate/' + i.groups[0]), await window.__t.upd('groups/' + i.groups[0], { done: true })], ids);
ok(vw[0] === 'permission-denied' && vw[1] === 'permission-denied', 'view-as is read-only and bound by the same rules');
await a.click('[data-act=exitView]');
ok(await until(a, () => !/Viewing as/.test(document.body.innerText) && /Qasim Imtiaz/.test(document.body.innerText) || (document.querySelector('[data-act=tab][data-v=service]')?.click(), false), null, 15000), 'stop viewing: back to the full developer view');
// view as a client: placeholder page, nothing from the database
await a.click('[data-act=menu]'); await a.click('[data-act=clients]');
await a.click('[data-key^="cl-"]:has-text("Qasim") [data-cl]'); await a.click('#mc-view');
ok(await until(a, () => /Viewing as Qasim Imtiaz/.test(document.body.innerText) && /New Street 9/.test(document.body.innerText) && !/Sana/.test(document.body.innerText), null, 15000), 'view as the client shows his page');
const cv = await a.evaluate(async (i) => [await window.__t.get('flights/' + i.fid), await window.__t.list('items'), await window.__t.get('groupsPrivate/' + i.groups[0])], ids);
ok(cv.every((r) => r === 'permission-denied'), 'a client login can read nothing from the database');
await a.click('[data-act=exitView]');
await a.click('[data-act=menu]'); await a.click('[data-act=people]');
await a.click('.prow:has-text("Hamza") [data-pp]'); await a.click('#mp-view');
ok(await until(a, () => /Viewing as Hamza/.test(document.body.innerText) && /PK 853/.test(document.body.innerText) && /Bilal/.test(document.body.innerText), null, 15000), 'view as the passenger shows his page');
ok(await a.evaluate(() => /Things you carry for us/.test(document.body.innerText) && /Keep these on you/.test(document.body.innerText) && /Keep it in your pocket/.test(document.body.innerText) && !/Check it switches on|Qasim|Sana/.test(document.body.innerText)), 'passenger sees what he carries and his note, not the dispatcher note or receivers');
await a.click('[data-act=exitView]');

/* ---------- 8. offline (owner): nothing is lost ---------- */
await o.click('[data-act=tab][data-v=photos]'); await o.click('[data-act=show][data-v=all]');
await O.setOffline(true); await o.evaluate(() => window.dispatchEvent(new Event('offline')));
ok(await until(o, () => /Offline/.test(document.querySelector('#hdr').innerText)), 'pill shows Offline');
await o.setInputFiles('input[data-up][multiple]', [5, 6].map((n) => `${IMG}/p${n}.jpg`));
ok(await until(o, () => [...document.querySelectorAll('.card .num')].some((x) => x.textContent.startsWith('#~'))), 'offline items get temporary numbers');
await o.click('[data-act=tab][data-v=groups]'); await o.click('[data-act=newGroupSel]');
await o.fill('#gs-raw', 'Ali Khan 0300 1234567 House 12 Street 4 Lahore TCS'); await o.click('#gs-read'); await wait(300); await o.click('#gs-save');
ok(await until(o, () => /Ali Khan/.test(document.body.innerText) || (document.querySelector('[data-act=gf][data-v=all]')?.click(), false)), 'parcel made offline');
await o.reload();
ok(await until(o, () => /Ali Khan/.test(document.body.innerText), null, 20000), 'after an offline reload the offline parcel is still there');
await o.screenshot({ path: `${shots}/o-offline.png` });
await O.setOffline(false); await o.evaluate(() => window.dispatchEvent(new Event('online')));
ok(await until(o, () => /Online/.test(document.querySelector('#hdr').innerText), null, 40000), 'back online: synced');
ok(await until(o, () => { const p = [...document.querySelectorAll('#view .ptab .pno')].map((x) => x.textContent); return p.length === 4 && !p.some((t) => t.includes('~')) && new Set(p).size === 4; }, null, 25000), 'offline parcel got a real, unique number');
await b.click('[data-act=tab][data-v=photos]'); await b.click('[data-act=show][data-v=all]');
ok(await until(b, () => document.querySelectorAll('.card').length === 6, null, 25000), 'offline photos reach the dispatcher');
await until(b, () => ![...document.querySelectorAll('.card .num')].some((x) => x.textContent.includes('~')), null, 25000);
const nums = await b.evaluate(() => [...document.querySelectorAll('.card .num')].map((x) => x.textContent));
ok(new Set(nums).size === 6 && !nums.some((n) => n.includes('~')), 'no duplicate item numbers: ' + nums.join(' '));
// dispatcher adds a photo himself
await b.setInputFiles('input[data-up][multiple]', [`${IMG}/p7.jpg`]);
ok(await until(o, () => (document.querySelector('[data-act=tab][data-v=photos]')?.click(), document.querySelector('[data-act=show][data-v=all]')?.click(), document.querySelectorAll('.card').length === 7), null, 25000), 'a photo added by the dispatcher reaches the owner');

/* ---------- 9. counter + back gesture ---------- */
await b.click('[data-act=tab][data-v=service]'); await b.click('[data-act=counter]');
ok(await until(b, () => /^P\d+$/.test(document.querySelector('.counter .c-pno')?.textContent || '')), 'counter opens with big parcel number');
await b.goBack();
ok(await until(b, () => !document.querySelector('.counter')) && (await b.evaluate(() => location.href.startsWith('http://localhost:8788'))), 'back closes the counter and stays in the app');

/* ---------- 9b. demo data, parcels left from an earlier flight, saved clients, try as ---------- */
await o.click('[data-act=tab][data-v=flight]');
ok(await until(o, () => /Clients/.test(document.querySelector('#rail')?.innerText || '') && /Fill with demo data/.test(document.querySelector('#rail')?.innerText || '')), 'left panel: Clients and demo data on the test site');
await o.click('#rail [data-act=demo]'); await o.click('[data-ch="1"]');
ok(await until(o, () => /Demo ready/.test(document.querySelector('#toasts').innerText) && /DEMO PK 853/.test(document.querySelector('#hdr').innerText), null, 60000), 'demo data: two flights made in one tap');
await o.click('[data-act=tab][data-v=service]');
ok(await until(o, () => /Left from earlier flights/.test(document.body.innerText) && /From DEMO PK 851, not sent yet/.test(document.body.innerText), null, 20000), 'Send: Abdullah\'s unsent parcel from last week is listed at the top');
await o.click('[data-key="sec-left"] .parcel:has-text("DEMO PK 851") [data-act=join]');
ok(await until(o, () => /Also in this box: P1 from DEMO PK 851/.test(document.body.innerText) && !/DEMO PK 851/.test(document.querySelector('[data-key="sec-left"]')?.innerText || ''), null, 20000), '"Send together": the old parcel goes in the same box as the new one');
ok(await o.evaluate(() => /DEMO PK 851 · seeds ×6/.test(document.body.innerText)), 'the old items show inside the new parcel with their flight name');
await o.click('[data-act=tab][data-v=groups]');
await o.fill('#cq', 'Imran');
ok(await until(o, () => /Imran Shah/.test(document.querySelector('.hits')?.innerText || '')), 'Parcels: a saved client is found by name');
await o.click('[data-act=addClientParcel]');
if (await until(o, () => /Send together\?/.test(document.body.innerText), null, 3000)) { ok(true, 'asked first: this client still has an unsent parcel'); await o.click('[data-ch="0"]'); }
ok(await until(o, () => [...document.querySelectorAll('#view tr, .gcard')].some((c) => /Imran Shah/.test(c.innerText) && /Khyber Bazaar/.test(c.innerText)), null, 15000), 'adding a saved client makes his parcel on this flight with his saved address');
await o.click('[data-act=tab][data-v=photos]'); await o.click('[data-act=show][data-v=un]');
await until(o, () => document.querySelectorAll('.card').length === 2);
await o.click('.card:nth-child(1) .ph'); await o.click('#selbar [data-act=selToGroup]');
await o.fill('#pg-q', 'Hassan');
ok(await until(o, () => /already on this flight/.test(document.querySelector('#pg-hits')?.innerText || '')), 'Put in parcel: saved clients can be searched there too');
await o.click('#pg-hits [data-cl]');
ok(await until(o, () => document.querySelectorAll('.card').length === 1, null, 15000), 'the item goes into that client\'s parcel');
// the developer tries the app as the demo dispatcher, on the same device
await a.reload(); await until(a, () => !!document.querySelector('#hdr .face'), null, 20000);
await a.click('[data-act=menu]'); await a.click('[data-act=tryAs]');
await a.click('[data-ta]:has-text("Bilal (demo)")');
ok(await until(a, () => /trying the app as Bilal \(demo\)/.test(document.body.innerText), null, 20000), 'Try as: the developer becomes the demo dispatcher without his code');
await a.click('[data-act=tryAs]'); await a.click('[data-ta]:has-text("Abdullah Khan")');
ok(await until(a, () => /trying the app as Abdullah Khan/.test(document.body.innerText) && /Hello Abdullah Khan/.test(document.body.innerText), null, 20000), 'Try as: then the demo client, straight to his page');
await a.click('[data-act=exitView]');
ok(await until(a, () => !/trying the app as/.test(document.body.innerText) && !!document.querySelector('#rail:not([hidden]), #tabs:not([hidden])'), null, 20000), 'Back to me');
// phone-size look at the owner's screens
const [OP, op] = await open(375, 760, true);
await login(op, owner.key, owner.pin); await until(op, () => !!document.querySelector('#tabs:not([hidden])'), null, 20000);
for (const t of ['flight', 'groups', 'service']) { await op.click(`[data-act=tab][data-v=${t}]`); await wait(800); ok(await op.evaluate(() => document.documentElement.scrollWidth <= 375), `owner ${t} screen fits a 375px phone`); await op.screenshot({ path: `${shots}/op-${t}.png`, fullPage: true }); }
await OP.close();

/* ---------- 10. turning a person off ---------- */
await a.click('[data-act=menu]'); await a.click('[data-act=people]');
await a.click('.prow:has-text("Bilal") [data-pp]'); await a.click('#mp-off'); await a.click('[data-ch="1"]');
ok(await until(a, () => /Bilal is turned off/.test(document.querySelector('#toasts').innerText)), 'Bilal turned off');
const [Y, y] = await open(375, 760, true);
await y.goto(URL + '#k=' + d1.key);
ok(await until(y, () => /turned off/.test(document.body.innerText)), 'a turned-off link cannot log in');
await y.goto(URL + '#k=ThisKeyDoesNotExist12345');
ok(await until(y, () => /not valid/.test(document.body.innerText)), 'an unknown link is refused');
// lockout
await y.goto(URL + '#k=' + pa.key); await y.waitForSelector('#pin-in');
for (let k = 0; k < 5; k++) { await y.fill('#pin-in', '11111' + k); await y.click('[data-act=login]'); await wait(350); }
ok(await until(y, () => /Locked for 10 minutes|Too many wrong codes/.test(document.querySelector('#login-err')?.textContent || '')), '5 wrong codes lock the link for 10 minutes');
await y.fill('#pin-in', pa.pin); await y.click('[data-act=login]');
ok(await until(y, () => /Too many wrong codes/.test(document.querySelector('#login-err')?.textContent || '')), 'even the right code is refused while locked');
// developer forgot the code: the setup phrase sets a new one
await y.goto(URL + '#k=' + devLink.split('#k=')[1]); await y.waitForSelector('#pin-in');
ok(!/Zahid/.test(await text(y)), 'the developer link does not name him either');
await y.click('[data-act=recover]');
await y.fill('#rc-key', 'wrong'); await y.fill('#rc-code', 'new-dev-code'); await y.fill('#rc-code2', 'new-dev-code'); await y.click('[data-act=doRecover]');
ok(await until(y, () => /setup phrase is not right/.test(document.querySelector('#login-err')?.textContent || '')), 'forgot code: a wrong setup phrase is refused');
await y.fill('#rc-key', 'test-setup-key'); await y.click('[data-act=doRecover]');
ok(await until(y, () => /Your private link/.test(document.body.innerText), null, 20000), 'forgot code: the setup phrase sets a new code and gives a new private link');
const newDev = await y.inputValue('#cp-text');
await y.keyboard.press('Escape');
ok(await until(y, () => !!document.querySelector('#rail:not([hidden]), #tabs:not([hidden]), .empty'), null, 20000) && /#k=/.test(newDev), 'after the reset the developer is logged in');
const [Y2, y2] = await open(375, 760, true);
await login(y2, newDev.split('#k=')[1], 'new-dev-code');
ok(await until(y2, () => !!document.querySelector('#rail:not([hidden]), #tabs:not([hidden]), .empty') && !document.querySelector('#pin-in'), null, 20000), 'the new code works on another device');
await Y2.close();

await o.screenshot({ path: `${shots}/o-desktop.png` });
await b.screenshot({ path: `${shots}/b-mobile.png` });
console.log(errs.length ? 'Page errors:\n' + [...new Set(errs)].join('\n') : 'No page errors');
console.log('developer link looked like: ' + devLink.replace(/k=.*/, 'k=…'));
await browser.close();
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);
