// Run with: node test/pricing.test.js
const assert = require('node:assert/strict');
const P = require('../pricing.js');

let passed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log('  ✓ ' + name); }
    catch (e) { console.error('  ✗ ' + name + '\n    ' + e.message); process.exitCode = 1; }
}
const item = (m, id) => m.items.find(i => i.id === id);
const base = { hosts: [], audience: 0, duration: 60, sessions: 1 };

console.log('pricing.js');

test('tier thresholds', () => {
    assert.equal(P.tierFor(0).key, 'audio');
    assert.equal(P.tierFor(921600).key, 'hd');          // exactly 720p is HD
    assert.equal(P.tierFor(921601).key, 'fullhd');
    assert.equal(P.tierFor(2073600).key, 'fullhd');
    assert.equal(P.tierFor(3686400).key, '2k');         // exactly 1440p is 2K
    assert.equal(P.tierFor(3686401).key, '2kplus');
});

test('single host with nobody else is billed audio', () => {
    const m = P.compute({ ...base, hosts: ['1080p'] });
    assert.equal(item(m, 'host-0').tierKey, 'audio');
    assert.equal(m.totals.session.net, 0.06); // 60/1000*0.99 = 0.0594
});

test('2 hosts 720p + 100 interactive audience', () => {
    const m = P.compute({ ...base, hosts: ['720p', '720p'], audience: 100 });
    assert.equal(item(m, 'host-0').tierKey, 'hd');
    assert.equal(item(m, 'audience').aggPx, 1843200);
    assert.equal(item(m, 'audience').tierKey, 'fullhd');
    assert.equal(item(m, 'audience').r.session.net, 53.94);
    assert.equal(m.totals.session.net, 54.42);
});

test('broadcast streaming audience uses BS rates', () => {
    const m = P.compute({ ...base, hosts: ['720p', '720p'], audience: 100, audienceMode: 'bs' });
    assert.equal(item(m, 'audience').rate, 4.59);
    assert.equal(item(m, 'audience').r.session.net, 27.54);
});

test('docs example: 720p + 1080p subscribed = 2K', () => {
    const m = P.compute({ ...base, hosts: ['720p', '1080p'], audience: 1 });
    assert.equal(item(m, 'audience').aggPx, 2995200);
    assert.equal(item(m, 'audience').tierKey, '2k');
});

test('screen share: host 1 shares, others + audience subscribe, SS user billed audio', () => {
    const m = P.compute({ ...base, hosts: ['720p', '720p', '720p'], audience: 10, screenshare: true, screenshareRes: '1080p' });
    assert.equal(item(m, 'host-0').aggPx, 1843200);            // 2 × 720p, not its own share
    assert.equal(item(m, 'host-1').aggPx, 921600 * 2 + 2073600); // 2 × 720p + 1080p share
    assert.equal(item(m, 'host-1').tierKey, '2kplus');    // 3,916,800 px
    assert.equal(item(m, 'screenshare').rate, 0.99);
    assert.equal(item(m, 'audience').aggPx, 921600 * 3 + 2073600);
});

test('low stream lowers subscriber tiers', () => {
    const m = P.compute({ ...base, hosts: Array(6).fill('720p'), lowStream: 'all', lowStreamRes: '180p', audience: 10 });
    assert.equal(item(m, 'host-0').aggPx, 5 * 57600);
    assert.equal(item(m, 'host-0').tierKey, 'hd');
    assert.equal(item(m, 'audience').aggPx, 6 * 57600);
    const m2 = P.compute({ ...base, hosts: Array(6).fill('720p'), lowStream: 'audience', lowStreamRes: '180p', audience: 10 });
    assert.equal(item(m2, 'host-0').tierKey, '2kplus');  // hosts still receive high stream
    assert.equal(item(m2, 'audience').tierKey, 'hd');
});

test('low stream never upgrades a smaller host stream', () => {
    const m = P.compute({ ...base, hosts: ['120p', '120p'], lowStream: 'all', lowStreamRes: '360p' });
    assert.equal(item(m, 'host-0').aggPx, 19200);
});

test('cloud recording is billed at aggregate of recorded streams (audio tier when no video)', () => {
    const m = P.compute({ ...base, hosts: ['720p', '1080p'], cloudRecording: true });
    assert.equal(item(m, 'cloud').tierKey, '2k');
    assert.equal(item(m, 'cloud').rate, 23.99);
    // Audio-only rate is non-zero (previously billed $0)
    assert.equal(P.PRICING.cloudRecording.audio, 1.49);
});

test('web page recording', () => {
    const m = P.compute({ ...base, webRecording: true, webRes: '1080p', duration: 1000 });
    assert.equal(item(m, 'web').r.session.net, 28);
});

test('STT, LID and translation', () => {
    const m = P.compute({ ...base, hosts: ['720p', '720p'], duration: 1000, stt: true, sttLanguages: 2, translation: true, translationLanguages: 3, sttUnmutedPct: 50 });
    assert.equal(item(m, 'stt').minutes, 1000);              // 2 hosts × 1000 × 50%
    assert.equal(item(m, 'stt').r.session.net, 16.99);
    assert.equal(item(m, 'lid').r.session.net, 5);
    assert.equal(item(m, 'translation').r.session.net, 26.97); // 3 languages
});

test('simple discounts: RTC, recording, services', () => {
    const m = P.compute({ ...base, hosts: ['720p', '720p'], audience: 100, ains: true, cloudRecording: true, stt: true,
        discounts: { rtc: 50, recording: 10, services: 20 } });
    assert.equal(item(m, 'audience').r.session.net, 26.97);
    assert.equal(Math.round(item(m, 'ains').discountPct), 50);
    assert.equal(Math.round(item(m, 'cloud').discountPct), 10);
    assert.equal(Math.round(item(m, 'stt').discountPct), 20);
});

test('advanced flat discounts per tier and BS', () => {
    const adv = { enabled: true, rtc: { audio: 0, hd: 10, fullhd: 20, '2k': 0, '2kplus': 0 }, bs: { audio: 0, hd: 0, fullhd: 30, '2k': 0, '2kplus': 0 } };
    const m = P.compute({ ...base, hosts: ['720p', '720p'], audience: 100, audienceMode: 'bs', adv });
    assert.equal(Math.round(item(m, 'host-0').discountPct), 10);
    assert.equal(Math.round(item(m, 'audience').discountPct), 30);
});

test('month and year totals are consistent with per-session (no tiering)', () => {
    const m = P.compute({ ...base, hosts: ['720p', '720p'], audience: 100, sessions: 20 });
    // Month is rounded from unrounded session values, so allow a cent per row
    assert.ok(Math.abs(m.totals.month.net - m.totals.session.net * 20) <= 0.01 * 20 * m.items.length);
    assert.equal(m.totals.year.net, P.round2(m.totals.month.net * 12));
});

test('tiered volume discounts pool monthly minutes across users', () => {
    // 20k-minute tier 1 at 0%, tier 2 at 50%. Audience 100 × 60 min × 10 sessions = 60,000 Full HD minutes.
    const cfg = { tiers: [{ from: 0, to: 20 }, { from: 20, to: '' }], discounts: { audio: [0, 50], hd: [0, 50], fullhd: [0, 50], '2k': [0, 50], '2kplus': [0, 50] } };
    const m = P.compute({ ...base, hosts: ['720p', '720p'], audience: 100, sessions: 10, adv: { enabled: true, rtcTiered: true, rtcTierCfg: cfg } });
    const aud = item(m, 'audience');
    // 20,000 min @ 8.99 + 40,000 min @ 4.495 = 179.80 + 179.80
    assert.equal(aud.r.month.net, 359.6);
    assert.ok(aud.tiered);
    // Per-session figure is the monthly average, so it's consistent with the monthly total
    assert.equal(aud.r.session.net, 35.96);
    assert.equal(m.pools.length, 1);
});

test('rows sum exactly to totals', () => {
    const m = P.compute({ ...base, hosts: ['540p', '720p', '1080p'], audience: 333, duration: 47, screenshare: true, ains: true, cloudRecording: true, discounts: { rtc: 13, recording: 7, services: 0 } });
    const s = P.round2(m.items.reduce((a, i) => a + i.r.session.net, 0));
    assert.equal(s, m.totals.session.net);
});

test('package analysis picks cheapest option', () => {
    const m = P.compute({ ...base, hosts: ['720p', '720p'], audience: 100, sessions: 20 });
    const pk = P.packageAnalysis(m);
    // audience 120,000 min × 9 + hosts 2,400 × 4 = 1,089,600 std min
    assert.equal(pk.standardMinutes, 1089600);
    // Business Advanced $659.99 + 289,600 overage × $0.99/1k = $946.69 < Business Plus $1,217.99
    assert.equal(pk.best.name, 'Business Advanced');
    assert.equal(pk.best.cost, 946.69);
});

test('Media Gateway without transcoding replaces hosts; audience billed at stream resolution', () => {
    const m = P.compute({ ...base, hosts: ['720p', '720p', '720p'], audience: 100, duration: 1000, mediaGateway: 'plain', mgRes: '1080p', screenshare: true, ains: true });
    assert.equal(m.items.filter(i => i.kind === 'host').length, 0);
    assert.equal(item(m, 'screenshare'), undefined);
    assert.equal(item(m, 'ains'), undefined);                 // SDK extension, no SDK host
    assert.equal(item(m, 'mg').r.session.net, 2.99);
    assert.equal(item(m, 'audience').aggPx, 2073600);         // one 1080p stream
    assert.equal(item(m, 'audience').tierKey, 'fullhd');
});

test('Media Gateway with transcoding and audio-only', () => {
    const t = P.compute({ ...base, duration: 1000, mediaGateway: 'transcode', mgRes: '720p', audience: 10 });
    assert.equal(item(t, 'mg').rate, 5.99);
    assert.equal(item(t, 'audience').tierKey, 'hd');
    const a = P.compute({ ...base, duration: 1000, mediaGateway: 'transcode', mgRes: 'audio', audience: 10 });
    assert.equal(item(a, 'mg').rate, 0.99);
    assert.equal(item(a, 'audience').tierKey, 'audio');
});

test('Media Gateway feeds recording and STT; low stream does not apply to it', () => {
    const m = P.compute({ ...base, duration: 1000, mediaGateway: 'plain', mgRes: '4k', audience: 5, lowStream: 'all', cloudRecording: true, stt: true });
    assert.equal(item(m, 'audience').aggPx, 3840 * 2160);
    assert.equal(item(m, 'cloud').tierKey, '2kplus');
    assert.equal(item(m, 'stt').minutes, 1000);                // one audio stream
});

test('Media Gateway has its own discount (simple and advanced), separate from RTC', () => {
    const m = P.compute({ ...base, audience: 10, duration: 1000, mediaGateway: 'plain', discounts: { rtc: 10, recording: 0, services: 0, mg: 20 } });
    assert.equal(item(m, 'mg').r.session.net, 2.39);
    assert.equal(item(m, 'audience').discountPct.toFixed(0), '10');
    const none = P.compute({ ...base, duration: 1000, mediaGateway: 'plain', discounts: { rtc: 10, recording: 0, services: 0 } });
    assert.equal(item(none, 'mg').r.session.net, 2.99);
    const a = P.compute({ ...base, duration: 1000, mediaGateway: 'plain', adv: { enabled: true, mediaGateway: 50 } });
    assert.equal(item(a, 'mg').r.session.net, 1.5);
});

test('invalid input is clamped, not NaN', () => {
    const m = P.compute({ hosts: ['720p', 'bogus'], audience: -5, duration: 'abc', sessions: 0, discounts: { rtc: 150 } });
    assert.ok(Number.isFinite(m.totals.session.net));
    assert.equal(m.sessions, 1);
});

console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
