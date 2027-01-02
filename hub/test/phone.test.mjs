// The services that bring a message to the phone. Every token, chat and address here is made up.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'
import { Alerts, ALERTS, checkAlerts } from '../lib/alerts.mjs'
import { chatsOf, deliver, isReady, keyOf, lacks, PHONE, PHONE_SECRETS, roomOf } from '../lib/phone.mjs'
import { folder, hub } from './kit.mjs'

const BOT = '123456789:AAmadeup_made-up_madeup_made', HOOK = 'https://discord.com/api/webhooks/123456789012345678/madeup_made-up_madeup'
const SET = {
  ntfy: { ...PHONE, alertUrl: 'https://ntfy.example/secret-topic', alertToken: 'tk_secret' },
  telegram: { ...PHONE, alertBy: 'telegram', telegramToken: BOT, telegramChat: '4242' },
  discord: { ...PHONE, alertBy: 'discord', discordHook: HOOK },
  gotify: { ...PHONE, alertBy: 'gotify', gotifyUrl: 'http://192.168.1.20:8080/push/', gotifyToken: 'Gmadeup7' },
}
const YES = { ntfy: { event: 'message' }, telegram: { ok: true, result: {} }, discord: { id: '1' }, gotify: { id: 7 } }
const SECRET = /secret|madeup|4242|123456789/
/** The net, made up: it notes what was asked and gives that answer. */
const net = (answer, asked = []) => ({ asked, signal: undefined, fetch: async (at, o) => { asked.push({ at, ...o, body: JSON.parse(o.body) }); return typeof answer === 'function' ? answer() : Response.json(answer) } })
const MESSAGE = { title: 'Claude on Desk needs you', message: 'It has a question.', priority: 4, tags: ['bell'], click: 'https://jar.example' }

test('each service gets the message the way it wants it, and only its own token', async () => {
  const sent = {}
  for (const k of Object.keys(SET)) {
    const n = net(YES[k]); await deliver(SET[k], MESSAGE, n); assert.equal(n.asked.length, 1)
    const { at, method, redirect, headers, body } = n.asked[0]; assert.deepEqual([method, redirect, headers['content-type']], ['POST', 'manual', 'application/json']); sent[k] = { at, headers, body }
  }
  assert.deepEqual([sent.ntfy.at, sent.ntfy.headers.authorization, sent.ntfy.body], ['https://ntfy.example/', 'Bearer tk_secret', { topic: 'secret-topic', ...MESSAGE }])
  assert.deepEqual([sent.telegram.at, sent.telegram.body], [`https://api.telegram.org/bot${BOT}/sendMessage`, { chat_id: '4242', text: 'Claude on Desk needs you\nIt has a question.\nhttps://jar.example', link_preview_options: { is_disabled: true } }])
  assert.deepEqual([sent.discord.at, sent.discord.body], [`${HOOK}?wait=true`, { content: '**Claude on Desk needs you**\nIt has a question.\n<https://jar.example>', allowed_mentions: { parse: [] }, flags: 4 }])
  assert.deepEqual([sent.gotify.at, sent.gotify.headers['x-gotify-key'], sent.gotify.body], ['http://192.168.1.20:8080/push/message', 'Gmadeup7', { title: MESSAGE.title, message: MESSAGE.message, priority: 8, extras: { 'client::notification': { click: { url: 'https://jar.example' } } } }])
  for (const [k, s] of Object.entries(sent)) for (const [other, theirs] of Object.entries({ ntfy: 'tk_secret', telegram: BOT, discord: 'webhooks', gotify: 'Gmadeup7' })) if (other !== k) assert.ok(!JSON.stringify(s).includes(theirs), `${theirs} to ${k}`)
  const calm = net(YES.gotify); await deliver(SET.gotify, { title: 'Done', message: '', priority: 3 }, calm); assert.deepEqual(calm.asked[0].body, { title: 'Done', message: '', priority: 5 })
})
test('a title can call nobody and make no link in Discord, and long ones fit everywhere', async () => {
  const bad = { title: '@everyone **now** [x](https://bad.example)', message: `<@1> \`a\` ${'_'.repeat(3000)}`, priority: 3, click: `https://jar.example/${'a'.repeat(100)}` }, n = net(YES.discord)
  await deliver(SET.discord, bad, n)
  const { content, allowed_mentions: calls } = n.asked[0].body
  assert.ok(content.length <= 2000, String(content.length)); assert.deepEqual(calls, { parse: [] }); assert.ok(content.startsWith('**@everyone \\*\\*now\\*\\* \\[x\\]')); assert.ok(content.includes('\\<@1\\>'))
  const t = net(YES.telegram); await deliver(SET.telegram, { title: 'a', message: '\u{1F600}'.repeat(5000), priority: 3 }, t)
  assert.equal([...t.asked[0].body.text].length, 4000); assert.ok(roomOf(SET.discord) < roomOf(SET.telegram))
})
test('what is wrong is said in one sentence, without a token, topic or chat', async () => {
  const no = (k, status, body = {}) => deliver(SET[k], MESSAGE, net(() => Response.json(body, { status }))).then(() => assert.fail('taken'), e => { assert.doesNotMatch(e.message, SECRET); assert.match(e.message, /^[A-Z].+\.$/); return e })
  for (const [k, status, words] of [
    ['telegram', 401, /does not know this bot/], ['telegram', 404, /does not know this bot/], ['telegram', 403, /press Start/], ['telegram', 400, /does not know this chat/], ['telegram', 418, /Telegram did not take the message \(418\)/],
    ['discord', 404, /does not know this webhook/], ['discord', 401, /Make a new one/], ['discord', 400, /Discord did not take/],
    ['gotify', 401, /that of an app, not of a client/], ['gotify', 403, /refused the token/], ['gotify', 404, /no Gotify server/], ['gotify', 405, /no Gotify server/], ['gotify', 400, /The Gotify server did not take/],
  ]) assert.match((await no(k, status)).message, words, `${k} ${status}`)
  for (const k of Object.keys(SET)) {
    const e = await no(k, 429); assert.ok(e.isAsked); assert.match(e.message, /too often/); assert.match((await no(k, 302)).message, /leads on/)
    assert.match((await no(k, 503)).message, /a problem of its own \(503\)/); assert.equal((await no(k, 503)).isAsked, false)
    // It says yes, but not as the service does.
    for (const body of [{}, null, 'hello']) assert.match((await no(k, 200, body)).message, /does not answer as|makes no sense/, k)
  }
  const dead = (k, e) => deliver(SET[k], MESSAGE, { fetch: async () => { throw e } }).then(() => assert.fail('sent'), x => x.message), by = code => Object.assign(new TypeError('fetch failed'), { cause: { code } })
  assert.equal(await dead('telegram', Object.assign(new Error('x'), { name: 'TimeoutError' })), 'Telegram did not answer in time.'); assert.match(await dead('gotify', by('ENOTFOUND')), /No server of this name/)
  assert.equal(await dead('gotify', by('CERT_HAS_EXPIRED')), 'The certificate of the Gotify server can not be trusted.'); assert.equal(await dead('discord', by('ECONNRESET')), 'Discord can not be reached.')
})
test('what the settings of each service may be', () => {
  checkAlerts({}); for (const s of Object.values(SET)) checkAlerts(s)
  for (const ok of [{ alertBy: '' }, { telegramChat: '-1001234567890' }, { telegramChat: '@my_channel' }, { discordHook: HOOK.replace('discord.com/api', 'discordapp.com/api/v10') }, { discordHook: HOOK.replace('discord.', 'ptb.discord.') }, { gotifyUrl: 'https://push.example' }]) checkAlerts(ok)
  for (const [bad, why] of [
    [{ alertBy: 'pigeon' }, /can go through: ntfy, telegram, discord, gotify/], [{ alertBy: 'toString' }, /can go through/], [{ alertBy: 5 }, /can go through/],
    [{ telegramToken: 'abc' }, /no token of a Telegram bot/], [{ telegramToken: `${BOT}/../x` }, /no token/], [{ telegramToken: null }, /no token/], [{ telegramChat: 'me' }, /A chat of Telegram/], [{ telegramChat: 5 }, /A chat/],
    [{ discordHook: HOOK.replace('discord.com', 'evil.example') }, /no webhook/], [{ discordHook: `${HOOK}?x=1` }, /no webhook/], [{ discordHook: HOOK.replace('https', 'http') }, /no webhook/], [{ discordHook: 1 }, /no webhook/],
    [{ gotifyUrl: 'x' }, /Gotify server begins/], [{ gotifyUrl: 'ftp://a.example' }, /begins/], [{ gotifyUrl: 'https://me:pw@a.example' }, /password/], [{ gotifyUrl: 'https://a.example/?token=1' }, /question mark/], [{ gotifyUrl: 7 }, /must be text/], [{ gotifyToken: 'a\r\nb: c' }, /token has signs/],
  ]) assert.throws(() => checkAlerts(bad), why, JSON.stringify(bad))
})
test('a service is on once it has all it needs', () => {
  assert.equal(isReady(PHONE), false); for (const s of Object.values(SET)) assert.equal(isReady(s), true)
  for (const [k, without] of [['ntfy', 'alertUrl'], ['telegram', 'telegramToken'], ['telegram', 'telegramChat'], ['discord', 'discordHook'], ['gotify', 'gotifyUrl'], ['gotify', 'gotifyToken']]) { const s = { ...SET[k], [without]: '' }; assert.equal(isReady(s), false, without); assert.match(lacks(s), /first\.$/) }
  assert.equal(isReady({ ...SET.ntfy, alertToken: '' }), true); assert.equal(isReady({ ...SET.ntfy, alertBy: '' }), false); assert.match(lacks({ alertBy: '' }), /Choose a service/); assert.equal(keyOf({ alertBy: '' }), '[""]')
  // The token of a service that is not in use changes nothing.
  assert.equal(keyOf(SET.telegram), keyOf({ ...SET.telegram, alertToken: 'x' })); assert.notEqual(keyOf(SET.telegram), keyOf({ ...SET.telegram, telegramChat: '1' })); assert.ok(PHONE_SECRETS.every(k => k in PHONE))
})
test('the chats of a Telegram bot: who wrote last comes first, each once, and no word of what was written', async () => {
  const m = (id, more) => ({ message: { chat: { id, ...more }, text: 'private words' } })
  const n = net({ ok: true, result: [m(1, { first_name: 'Ada', last_name: 'L' }), m(2, { username: 'bob' }), { channel_post: { chat: { id: -3, title: 'My\n\u202echannel' } } }, m(1, { first_name: 'Ada', last_name: 'L' }), m(4), { edited_message: {} }, null, m('5', { first_name: 'x' })] })
  assert.deepEqual(await chatsOf(SET.telegram, n), [{ id: '4', name: 'A chat' }, { id: '1', name: 'Ada L' }, { id: '-3', name: 'My channel' }, { id: '2', name: 'bob' }]); assert.equal(n.asked[0].at, `https://api.telegram.org/bot${BOT}/getUpdates`)
  assert.deepEqual(await chatsOf(SET.telegram, net({ ok: true, result: [] })), []); assert.deepEqual(await chatsOf(SET.telegram, net({ ok: true })), [])
  assert.equal((await chatsOf(SET.telegram, net({ ok: true, result: Array.from({ length: 30 }, (_, i) => m(i + 1)) }))).length, 10)
  await assert.rejects(chatsOf(PHONE, n), /save it first/); await assert.rejects(chatsOf(SET.telegram, net(() => Response.json({}, { status: 409 }))), /Another program reads/); await assert.rejects(chatsOf(SET.telegram, net(() => Response.json({}, { status: 401 }))), /does not know this bot/)
})
test('another service is chosen: what waited goes there, and the trouble of the old one is forgotten', async t => {
  let set = { ...ALERTS, ...SET.telegram, alertOn: ['tasks'] }, answer = () => Response.json({}, { status: 401 })
  const asked = [], a = new Alerts({ settings: () => set, fetch: async at => { asked.push(at); return answer() }, path: join(folder(t), 'alerts.json') }), event = { kind: 'blocked', title: 'x', project: 'y' }
  await assert.rejects(a.test(), /does not know this bot/); assert.equal(a.view().state, 'failing'); assert.doesNotMatch(JSON.stringify(a.view()), SECRET)
  a.tell(event, set); set = { ...set, ...SET.discord }; answer = () => Response.json({ id: '1' }); a.look([]); await a.sending
  assert.deepEqual([a.view().state, asked.at(-1)], ['ready', `${HOOK}?wait=true`]); assert.ok(a.view().last)
  a.tell(event, set); set = { ...set, alertBy: '' }; a.look([]); assert.deepEqual([a.view().state, a.pending.length], ['off', 0]); await assert.rejects(a.test(), /Choose a service/); await a.close()
})
test('on the page: each service is saved, tried and finds its chat, and no secret comes back', async t => {
  const asked = [], h = await hub(t, { fetch: async (at, o) => {
    asked.push(String(at))
    if (String(at).endsWith('/getUpdates')) return Response.json({ ok: true, result: [{ message: { chat: { id: 4242, first_name: 'Ada' } } }] })
    return /telegram|discord/.test(at) ? Response.json({ ok: true, id: '1' }) : String(at).startsWith('http://127.0.0.1') ? fetch(at, o) : new Response('', { status: 404 })
  } })
  const none = await h.ask('POST', '/api/alerts/chats', {}); assert.equal(none.status, 400); assert.match(none.text, /save it first/)
  let s = await h.ask('PUT', '/api/settings', { alertBy: 'telegram', telegramToken: BOT }); assert.deepEqual([s.status, s.json.settings.telegramToken, s.json.alerts.state], [200, true, 'off'])
  assert.deepEqual((await h.ask('POST', '/api/alerts/chats', {})).json, { chats: [{ id: '4242', name: 'Ada' }] })
  s = await h.ask('PUT', '/api/settings', { telegramChat: '4242' }); assert.equal(s.json.alerts.state, 'ready'); assert.equal((await h.ask('POST', '/api/alerts/test', {})).status, 200)
  s = await h.ask('PUT', '/api/settings', { alertBy: 'discord', discordHook: HOOK }); assert.deepEqual([s.json.settings.discordHook, s.json.alerts.state], [true, 'ready']); assert.equal((await h.ask('POST', '/api/alerts/test', {})).status, 200)
  assert.deepEqual(asked.filter(a => /telegram|discord/.test(a)).map(a => a.split('/').at(-1).split('?')[0]), ['getUpdates', 'sendMessage', 'madeup_made-up_madeup'])
  assert.doesNotMatch((await h.ask('GET', '/api/state')).text, /madeup/); assert.equal((await h.ask('PUT', '/api/settings', { discordHook: 'https://evil.example/' })).status, 400); assert.equal((await h.ask('PUT', '/api/settings', { alertBy: 'pigeon' })).status, 400)
  assert.equal((await h.ask('PUT', '/api/settings', { alertBy: '' })).json.alerts.state, 'off')
})
